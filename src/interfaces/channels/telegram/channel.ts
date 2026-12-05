import { randomInt } from "node:crypto";
import { z } from "zod";
import type { TelegramConfig } from "../../../platform/config/config.ts";
import type { SessionRoute } from "../../../domain/types.ts";
import type { Logger } from "../../../platform/observability/logger.ts";
import type { SessionManager } from "../../../core/session/manager.ts";
import type { SessionStream } from "../../../core/session/stream.ts";
import type {
  Channel,
  InboundCommand,
  InboundCommandReply,
  InboundEnvelope,
  InboundSink,
} from "../../../application/services/channels.ts";
import type { HttpClient } from "../../../platform/http/client.ts";
import { apiErrorFields, TelegramClient, type Wait, wait } from "./client.ts";
import { type TelegramAddress, TelegramOutbound } from "./outbound.ts";
import { pollTelegram, type TelegramBot, type TelegramUpdate } from "./poller.ts";
import { TelegramReply } from "./streamer.ts";

const peerId = z.int().positive();
const privateChat = z.object({ id: peerId, type: z.literal("private") });
const threadId = z.int().positive().optional();
const message = z.object({
  chat: privateChat,
  from: z.object({ id: peerId, is_bot: z.literal(false) }),
  message_thread_id: threadId,
  text: z.string().trim().min(1),
});
const stopped = z.object({
  chat: privateChat,
  message_thread_id: threadId,
  draft_id: z.int().positive(),
});
const draftIdLimit = 2 ** 31 - 1;
const SHUTDOWN_GRACE_MS = 5_000;

interface TelegramChannelDeps {
  logger: Logger;
  sessionManager: Pick<SessionManager, "observe">;
  sessionStream: Pick<SessionStream, "subscribeSession">;
  http?: HttpClient;
  wait?: Wait;
  requestIntervalMs?: number;
  refreshMs?: number;
}

interface TelegramTarget {
  address: TelegramAddress;
  senderId: number;
}

interface ActiveReply {
  target: TelegramTarget;
  sessionId: string;
  turnId: string;
  reply: TelegramReply;
}

interface ChannelRun {
  polling: AbortController;
  delivery: AbortController;
  unsubscribe: () => void;
  poll: Promise<void>;
  stop?: Promise<void>;
  bot?: TelegramBot;
}

export class TelegramChannel implements Channel {
  readonly id = "telegram" as const;
  private readonly client: TelegramClient;
  private readonly outbound: TelegramOutbound;
  private readonly allowedUsers: ReadonlySet<string>;
  private readonly allowedChats: ReadonlySet<string>;
  private readonly replies = new Map<number, ActiveReply>();
  private readonly deliveries = new Set<Promise<void>>();
  private nextDraftId = randomInt(1, draftIdLimit);
  private run: ChannelRun | undefined;

  constructor(
    config: TelegramConfig & { botToken: string },
    private readonly deps: TelegramChannelDeps,
  ) {
    this.client = new TelegramClient(config, deps.http);
    this.outbound = new TelegramOutbound({
      client: this.client,
      logger: deps.logger,
      wait: deps.wait ?? wait,
      requestIntervalMs: deps.requestIntervalMs ?? 1_000,
    });
    this.allowedUsers = new Set(config.allowedUserIds);
    this.allowedChats = new Set(config.allowedChatIds);
  }

  async start(onMessage: InboundSink): Promise<void> {
    if (this.run) return;
    const polling = new AbortController();
    const delivery = new AbortController();
    const run: ChannelRun = {
      polling,
      delivery,
      unsubscribe: this.deps.sessionManager.observe((event) => {
        if (event.type === "destroyed") this.sessionDestroyed(run, event.session.toRoute());
      }),
      poll: Promise.resolve(),
    };
    this.run = run;
    run.poll = pollTelegram(
      {
        client: this.client,
        logger: this.deps.logger,
        wait: this.deps.wait ?? wait,
        onBot: (bot) => {
          run.bot = bot;
        },
        onUpdate: (update, bot) => this.receive(update, bot, onMessage),
      },
      polling.signal,
    ).catch((error) => {
      this.deps.logger.error("telegram polling failed", apiErrorFields(error));
    });
  }

  async stop(): Promise<void> {
    const run = this.run;
    if (!run) return;
    run.stop ??= this.stopRun(run);
    await run.stop;
  }

  private async stopRun(run: ChannelRun): Promise<void> {
    run.polling.abort();
    run.unsubscribe();
    const deadline = setTimeout(() => run.delivery.abort(), SHUTDOWN_GRACE_MS);
    try {
      await Promise.all([
        run.poll,
        ...this.deliveries,
        ...Array.from(this.replies.values(), ({ reply }) => reply.close()),
      ]);
    } finally {
      clearTimeout(deadline);
      run.delivery.abort();
      this.run = undefined;
    }
  }

  beforeTurn(envelope: InboundEnvelope, session: SessionRoute, turnId: string): () => void {
    const run = this.run;
    const target = this.resolveTarget(
      run?.bot,
      envelope.conversation.conversationId,
      envelope.conversation.threadId,
    );
    if (!run || run.polling.signal.aborted || !target) return () => {};
    const draftId = this.nextDraftId;
    this.nextDraftId = (draftId % draftIdLimit) + 1;
    const reply = new TelegramReply(
      {
        stream: this.deps.sessionStream,
        outbound: this.outbound,
        logger: this.deps.logger,
        refreshMs: this.deps.refreshMs ?? 1_000,
      },
      {
        sessionId: session.sessionId,
        turnId,
        draftId,
        address: target.address,
        deliverySignal: run.delivery.signal,
        onDone: () => {
          this.replies.delete(draftId);
        },
      },
    );
    this.replies.set(draftId, { target, sessionId: session.sessionId, turnId, reply });
    return () => {
      void reply.close();
    };
  }

  prepareCommand(
    envelope: InboundEnvelope,
    command: InboundCommand,
    session: SessionRoute | undefined,
  ): InboundCommandReply | undefined {
    // The session watcher confirms a successful close.
    if (session && command === "close") return;
    const run = this.run;
    const target = this.resolveTarget(
      run?.bot,
      envelope.conversation.conversationId,
      envelope.conversation.threadId,
    );
    if (!run || run.polling.signal.aborted || !target) return;
    // A tracked reply can finish and disappear while the interrupt is being handled.
    const tracked = Array.from(this.replies.values()).filter(
      ({ sessionId }) => sessionId === session?.sessionId,
    );
    return (interruptedTurnId) => {
      if (run.polling.signal.aborted) return;
      if (!session) {
        this.queueStatus(run, target.address, "There is no open session.");
      } else if (interruptedTurnId && !tracked.some(({ turnId }) => turnId === interruptedTurnId)) {
        this.queueStatus(run, target.address, "The turn was interrupted.");
      }
    };
  }

  private sessionDestroyed(run: ChannelRun, route: SessionRoute): void {
    const closing = Array.from(this.replies.values())
      .filter(({ sessionId }) => sessionId === route.sessionId)
      .map(({ reply }) => reply.close());
    if (route.externalChannel !== this.id || !route.externalConversationId) return;
    const target = this.resolveTarget(
      run.bot,
      route.externalConversationId,
      route.externalThreadId,
    );
    if (target) this.queueStatus(run, target.address, "Session closed.", closing);
  }

  private queueStatus(
    run: ChannelRun,
    address: TelegramAddress,
    text: string,
    after: Promise<void>[] = [],
  ): void {
    const task = Promise.all(after)
      .then(() => this.outbound.send(address, text, run.delivery.signal))
      .catch((error) =>
        this.deps.logger.warn("telegram status delivery failed", apiErrorFields(error)),
      )
      .finally(() => {
        this.deliveries.delete(task);
      });
    this.deliveries.add(task);
  }

  private async receive(
    update: TelegramUpdate,
    bot: TelegramBot,
    sink: InboundSink,
  ): Promise<void> {
    const incoming = message.safeParse(update.message).data;
    if (incoming) {
      const target = makeTarget(incoming.chat.id, incoming.from.id, incoming.message_thread_id);
      if (!this.allows(target)) return;
      const text = normalizeCommand(incoming.text, bot);
      if (text !== undefined) await sink(this.envelope(bot, update, target, text));
      return;
    }
    const event = stopped.safeParse(update.stopped_message_generation).data;
    if (!event) return;
    const active = this.replies.get(event.draft_id);
    if (!active?.reply.canStop || !this.allows(active.target)) return;
    const { address } = active.target;
    if (address.chat_id !== event.chat.id || address.message_thread_id !== event.message_thread_id)
      return;
    await sink(this.envelope(bot, update, active.target, `/cancel ${active.turnId}`));
    active.reply.stopPreview();
  }

  private envelope(
    bot: TelegramBot,
    update: TelegramUpdate,
    { address, senderId }: TelegramTarget,
    text: string,
  ): InboundEnvelope {
    return {
      messageId: `telegram:${bot.id}:${update.update_id}`,
      conversation: {
        channel: this.id,
        conversationId: `${bot.id}:${address.chat_id}:${senderId}`,
        ...(address.message_thread_id === undefined
          ? {}
          : { threadId: String(address.message_thread_id) }),
      },
      senderId: String(senderId),
      text,
      receivedAt: new Date().toISOString(),
    };
  }

  private allows({ address, senderId }: TelegramTarget): boolean {
    const { allowedChats, allowedUsers } = this;
    if (!allowedChats.size && !allowedUsers.size) return false;
    return (
      (!allowedChats.size || allowedChats.has(String(address.chat_id))) &&
      (!allowedUsers.size || allowedUsers.has(String(senderId)))
    );
  }

  private resolveTarget(
    bot: TelegramBot | undefined,
    conversationId: string,
    thread: string | undefined,
  ): TelegramTarget | undefined {
    if (!bot) return;
    const match = /^(\d+):(\d+):(\d+)$/.exec(conversationId);
    if (match?.[1] !== String(bot.id)) return;
    const chat = peerId.safeParse(Number(match[2]));
    const sender = peerId.safeParse(Number(match[3]));
    const topic = threadId.safeParse(thread === undefined ? undefined : Number(thread));
    if (!chat.success || !sender.success || !topic.success) return;
    const target = makeTarget(chat.data, sender.data, topic.data);
    return this.allows(target) ? target : undefined;
  }
}

function makeTarget(chatId: number, senderId: number, thread?: number): TelegramTarget {
  return {
    senderId,
    address: { chat_id: chatId, ...(thread === undefined ? {} : { message_thread_id: thread }) },
  };
}

function normalizeCommand(text: string, bot: TelegramBot): string | undefined {
  const match = /^(\/(?:cancel|close))@(\w+)(?=\s|$)/i.exec(text);
  if (!match) return text;
  const addressedTo = match[2]?.toLowerCase();
  const usernames = [bot.username, ...(bot.active_usernames ?? [])];
  if (!usernames.some((name) => name && name.toLowerCase() === addressedTo)) return;
  return match[1] + text.slice(match[0].length);
}
