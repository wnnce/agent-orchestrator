import type {
  AgentMessageCompletedPayload,
  AgentMessageDeltaPayload,
  EventRecord,
  TurnCompletedPayload,
} from "../../../domain/events.ts";
import type { Logger } from "../../../platform/observability/logger.ts";
import type { SessionStream, Unsubscribe } from "../../../core/session/stream.ts";
import { apiErrorFields } from "./client.ts";
import type { TelegramAddress, TelegramOutbound } from "./outbound.ts";

interface ReplyDeps {
  outbound: TelegramOutbound;
  logger: Logger;
  stream: Pick<SessionStream, "subscribeSession">;
  refreshMs: number;
}

interface ReplyOptions {
  sessionId: string;
  turnId: string;
  draftId: number;
  address: TelegramAddress;
  deliverySignal: AbortSignal;
  onDone: () => void;
}

const PREVIEW_TIMEOUT_MS = 8_000;
const TYPING_REFRESH_MS = 4_000;
const DRAFT_KEEPALIVE_MS = 20_000;

export class TelegramReply {
  private readonly items = new Map<string | undefined, string>();
  private readonly completedItems = new Set<string | undefined>();
  private readonly previewController = new AbortController();
  private readonly unsubscribe: Unsubscribe;
  private timer: ReturnType<typeof setInterval> | undefined;
  private preview: Promise<void> | undefined;
  private finishing: Promise<void> | undefined;
  private attemptedDraft: string | undefined;
  private nextTypingAt = 0;
  private nextDraftAt = 0;

  constructor(
    private readonly deps: ReplyDeps,
    private readonly options: ReplyOptions,
  ) {
    this.unsubscribe = deps.stream.subscribeSession(options.sessionId, (event) =>
      this.onEvent(event),
    );
  }

  get canStop(): boolean {
    return (
      this.attemptedDraft !== undefined &&
      this.deps.outbound.supportsDraft &&
      this.timer !== undefined
    );
  }

  stopPreview(): void {
    this.clearTimer();
    this.previewController.abort();
  }

  close(): Promise<void> {
    this.stopPreview();
    return this.finishing ?? this.finish();
  }

  private onEvent(event: EventRecord): void {
    if (event.turnId !== this.options.turnId) return;
    switch (event.type) {
      case "turn.started":
        if (this.timer) return;
        this.timer = setInterval(() => this.refresh(), this.deps.refreshMs);
        this.refresh();
        break;
      case "agent.message.delta": {
        const { itemId, delta, text } = event.payload as AgentMessageDeltaPayload;
        if (!this.completedItems.has(itemId)) {
          this.items.set(itemId, (this.items.get(itemId) ?? "") + (delta ?? text ?? ""));
        }
        break;
      }
      case "agent.message.completed": {
        const { itemId, text } = event.payload as AgentMessageCompletedPayload;
        if (text) {
          this.completedItems.add(itemId);
          this.items.set(itemId, text);
        }
        break;
      }
      case "turn.completed":
      case "turn.failed":
      case "turn.interrupted": {
        const { finalText } = event.payload as TurnCompletedPayload;
        const text = finalText?.trim() ? finalText : this.visibleText();
        const status =
          event.type === "turn.failed"
            ? "The turn failed."
            : event.type === "turn.interrupted"
              ? "The turn was interrupted."
              : "";
        const reply = [status, text].filter((part) => part.trim()).join("\n\n");
        // Keep event delivery synchronous while the final send waits for the in-flight draft.
        void this.finish(reply || "The turn completed without a text reply.");
        break;
      }
    }
  }

  private visibleText(): string {
    return [...this.items.values()].filter((text) => text.length > 0).join("\n\n");
  }

  private refresh(): void {
    if (this.preview || this.previewController.signal.aborted) return;
    this.preview = this.sendPreview()
      .catch((error) => {
        if (!this.previewController.signal.aborted) {
          this.deps.logger.warn("telegram preview failed", apiErrorFields(error));
        }
      })
      .finally(() => {
        this.preview = undefined;
      });
  }

  private async sendPreview(): Promise<void> {
    const { outbound } = this.deps;
    const { address, draftId } = this.options;
    const signal = AbortSignal.any([
      this.previewController.signal,
      AbortSignal.timeout(PREVIEW_TIMEOUT_MS),
    ]);
    const now = performance.now();
    const text = outbound.supportsDraft ? this.visibleText() : "";
    if (text.trim()) {
      if (text === this.attemptedDraft && now < this.nextDraftAt) return;
      // Throttle even when the downstream call fails.
      this.nextDraftAt = now + DRAFT_KEEPALIVE_MS;
      this.attemptedDraft = text;
      await outbound.draft(address, draftId, text, signal);
    } else if (now >= this.nextTypingAt) {
      this.nextTypingAt = now + TYPING_REFRESH_MS;
      await outbound.typing(address, signal);
    }
  }

  private clearTimer(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private finish(text?: string): Promise<void> {
    if (this.finishing) return this.finishing;
    this.clearTimer();
    this.unsubscribe();
    const { outbound, logger } = this.deps;
    const { address, deliverySignal, turnId, onDone } = this.options;
    // The per-chat queue puts the final reply behind any preview already in flight.
    const delivery = text === undefined ? undefined : outbound.send(address, text, deliverySignal);
    this.finishing = Promise.all([this.preview, delivery])
      .then(() => {})
      .catch((error) =>
        logger.warn("telegram final reply failed", { turnId, ...apiErrorFields(error) }),
      )
      .finally(onDone);
    return this.finishing;
  }
}
