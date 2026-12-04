import { markdownToTelegramHtml } from "../../../platform/format/telegram.ts";
import type { Logger } from "../../../platform/observability/logger.ts";
import { apiErrorFields, TelegramApiError, type TelegramClient, type Wait } from "./client.ts";

const MAX_TEXT_LENGTH = 4096;
const DELIVERY_TIMEOUT_MS = 60_000;
const DEFAULT_RETRY_AFTER_MS = 1_000;

export interface TelegramAddress {
  chat_id: number;
  message_thread_id?: number;
}

interface ChatQueue {
  tail: Promise<void>;
  nextRequestAt: number;
}

interface OutboundDeps {
  client: TelegramClient;
  logger: Logger;
  wait: Wait;
  requestIntervalMs: number;
}

export class TelegramOutbound {
  private readonly chats = new Map<number, ChatQueue>();
  private draftSupported = true;

  constructor(private readonly deps: OutboundDeps) {}

  get supportsDraft(): boolean {
    return this.draftSupported;
  }

  async draft(
    address: TelegramAddress,
    draftId: number,
    text: string,
    signal: AbortSignal,
  ): Promise<void> {
    return this.enqueue(address.chat_id, async (queue) => {
      if (!this.supportsDraft) return;
      try {
        await this.request(
          queue,
          "sendMessageDraft",
          {
            ...address,
            draft_id: draftId,
            text: draftPreview(text),
            can_stop: true,
            keep_on_stop: true,
          },
          signal,
        );
      } catch (error) {
        if (!(error instanceof TelegramApiError) || error.kind !== "unsupported") throw error;
        this.draftSupported = false;
        this.deps.logger.warn(
          "telegram drafts unavailable; using typing and final messages",
          apiErrorFields(error),
        );
      }
    });
  }

  typing(address: TelegramAddress, signal: AbortSignal): Promise<void> {
    return this.enqueue(address.chat_id, (queue) =>
      this.request(queue, "sendChatAction", { ...address, action: "typing" }, signal),
    );
  }

  send(address: TelegramAddress, text: string, signal: AbortSignal): Promise<void> {
    const delivery = AbortSignal.any([signal, AbortSignal.timeout(DELIVERY_TIMEOUT_MS)]);
    return this.enqueue(address.chat_id, async (queue) => {
      for (const part of splitMessage(text)) {
        const body = {
          ...address,
          text: part.text,
          link_preview_options: { is_disabled: true },
        };
        if (!part.plain) {
          const html = markdownToTelegramHtml(part.text);
          const textLength = html
            .replace(/<[^>]*>/g, "")
            .replace(/&(amp|lt|gt|quot);/g, "x").length;
          if (textLength > 0 && textLength <= MAX_TEXT_LENGTH) {
            try {
              await this.request(
                queue,
                "sendMessage",
                { ...body, text: html, parse_mode: "HTML" },
                delivery,
              );
              continue;
            } catch (error) {
              if (!(error instanceof TelegramApiError) || error.kind !== "html") throw error;
            }
          }
        }
        await this.request(queue, "sendMessage", body, delivery);
      }
    });
  }

  private enqueue(chatId: number, action: (queue: ChatQueue) => Promise<void>): Promise<void> {
    const queue = this.chats.get(chatId) ?? { tail: Promise.resolve(), nextRequestAt: 0 };
    const task = queue.tail.then(() => action(queue));
    queue.tail = task.catch(() => {});
    this.chats.set(chatId, queue);
    return task;
  }

  private async request(
    queue: ChatQueue,
    method: string,
    body: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<void> {
    while (true) {
      signal.throwIfAborted();
      const delayMs = queue.nextRequestAt - performance.now();
      if (delayMs > 0) await this.deps.wait(Math.ceil(delayMs), signal);
      signal.throwIfAborted();
      queue.nextRequestAt = performance.now() + this.deps.requestIntervalMs;
      try {
        await this.deps.client.call(method, body, signal);
        return;
      } catch (error) {
        if (!(error instanceof TelegramApiError) || error.status !== 429) throw error;
        const retryMs = error.retryAfterSeconds
          ? error.retryAfterSeconds * 1_000
          : DEFAULT_RETRY_AFTER_MS;
        queue.nextRequestAt = Math.max(queue.nextRequestAt, performance.now() + retryMs);
      }
    }
  }
}

function draftPreview(text: string): string {
  const start = Math.max(0, text.length - MAX_TEXT_LENGTH);
  return text.slice(start && isLowSurrogate(text.charCodeAt(start)) ? start + 1 : start);
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function splitMessage(text: string): Array<{ text: string; plain: boolean }> {
  const parts: Array<{ text: string; plain: boolean }> = [];
  const fences = Array.from(text.matchAll(/```[\s\S]*?(?:```|$)/g), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + MAX_TEXT_LENGTH);
    if (end < text.length) {
      if (isLowSurrogate(text.charCodeAt(end))) end--;
      const paragraph = text.lastIndexOf("\n\n", end - 2) + 2;
      const line = text.lastIndexOf("\n", end - 1) + 1;
      const halfway = start + MAX_TEXT_LENGTH / 2;
      if (paragraph > halfway) end = paragraph;
      else if (line > halfway) end = line;
    }
    const part = text.slice(start, end);
    const plain = fences.some(
      (fence) =>
        (fence.start < start && start < fence.end) || (fence.start < end && end < fence.end),
    );
    if (part.trim()) parts.push({ text: part, plain });
    start = end;
  }
  return parts;
}
