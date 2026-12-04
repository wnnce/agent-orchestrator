import { expect, test } from "bun:test";
import { TelegramClient } from "../src/interfaces/channels/telegram/client.ts";
import { TelegramOutbound } from "../src/interfaces/channels/telegram/outbound.ts";
import { TelegramReply } from "../src/interfaces/channels/telegram/streamer.ts";
import type { EventRecord } from "../src/domain/events.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { FakeTelegram, ok, telegramConfig, until } from "./helpers/telegram.ts";

const address = { chat_id: 34, message_thread_id: 7 };

function setup(api: FakeTelegram) {
  const delays: number[] = [];
  const lines: string[] = [];
  const logger = new Logger({ sink: (line) => lines.push(line) });
  const client = new TelegramClient(telegramConfig, api.fetch);
  const outbound = new TelegramOutbound({
    client,
    logger,
    wait: async (ms) => {
      delays.push(ms);
    },
    requestIntervalMs: 0,
  });
  let callback: ((event: EventRecord) => void) | undefined;
  let sequence = 0;
  let done = 0;
  const reply = new TelegramReply(
    {
      outbound,
      logger,
      refreshMs: 5,
      stream: {
        subscribeSession(_session, listener) {
          callback = listener;
          return () => {
            callback = undefined;
          };
        },
      },
    },
    {
      sessionId: "session",
      turnId: "ours",
      draftId: 14,
      address,
      deliverySignal: new AbortController().signal,
      onDone: () => {
        done++;
      },
    },
  );
  const emit = (type: string, payload: unknown = {}, turnId = "ours") =>
    callback?.({
      id: String(++sequence),
      type,
      payload,
      turnId,
      sessionId: "session",
      projectId: "example",
      runtime: "fake",
      sequence,
      createdAt: new Date().toISOString(),
      schemaVersion: 1,
    });
  return { reply, emit, done: () => done, outbound, delays, lines };
}

test("coalesces visible items into a single draft and isolates the subscribed turn", async () => {
  const api = new FakeTelegram();
  const { reply, emit, done } = setup(api);
  try {
    emit("turn.started", {}, "web");
    emit("agent.message.delta", { delta: "other" }, "web");
    expect(api.requests).toHaveLength(0);
    emit("turn.started");
    emit("agent.reasoning.delta", { delta: "hidden" });
    emit("agent.message.delta", { itemId: "one", delta: "in" });
    emit("agent.message.delta", { itemId: "one", delta: "complete" });
    await until(() => api.calls("sendMessageDraft").length === 1);
    expect(api.calls("sendMessageDraft")[0]?.body).toEqual({
      ...address,
      draft_id: 14,
      text: "incomplete",
      can_stop: true,
      keep_on_stop: true,
    });
    emit("agent.message.completed", { itemId: "one", text: "Complete" });
    emit("agent.message.delta", { itemId: "one", delta: "duplicate" });
    emit("agent.message.delta", { itemId: "two", delta: "Next" });
    emit("turn.completed", { finalText: "wrong" }, "web");
    await until(() => api.calls("sendMessageDraft").length === 2);
    expect(api.calls("sendMessageDraft")[1]?.body).toMatchObject({
      draft_id: 14,
      text: "Complete\n\nNext",
    });
    emit("turn.completed");
    emit("turn.interrupted");
    await until(() => done() === 1);
    expect(api.calls("sendMessage").map(({ body }) => body.text)).toEqual(["Complete\n\nNext"]);
    expect(api.calls("sendChatAction")[0]?.body).toEqual({ ...address, action: "typing" });
    expect(reply.canStop).toBe(false);
  } finally {
    await reply.close();
  }
});

test("queues exactly one final reply behind a draft still in flight", async () => {
  const api = new FakeTelegram();
  const held = Promise.withResolvers<Response>();
  api.respond = ({ method }) => (method === "sendMessageDraft" ? held.promise : ok());
  const { reply, emit, done } = setup(api);
  try {
    emit("turn.started");
    emit("agent.message.delta", { delta: "partial" });
    await until(() => api.calls("sendMessageDraft").length === 1);
    emit("turn.completed", { finalText: "**final**" });
    emit("turn.failed");
    expect(api.calls("sendMessage")).toHaveLength(0);
    held.resolve(ok());
    await until(() => done() === 1);
    expect(api.calls("sendMessage").map(({ body }) => body)).toEqual([
      {
        ...address,
        text: "<b>final</b>",
        link_preview_options: { is_disabled: true },
        parse_mode: "HTML",
      },
    ]);
  } finally {
    held.resolve(ok());
    await reply.close();
  }
});

test.each([
  ["turn.completed", "The turn completed without a text reply."],
  ["turn.failed", "The turn failed."],
  ["turn.interrupted", "The turn was interrupted."],
])("sends a status for %s when there is no visible reply", async (type, status) => {
  const api = new FakeTelegram();
  const { reply, emit, done } = setup(api);
  try {
    emit(type);
    await until(() => done() === 1);
    expect(api.calls("sendMessage").map(({ body }) => body.text)).toEqual([status]);
  } finally {
    await reply.close();
  }
});

test.each([
  ["turn.failed", {}, "The turn failed.\n\nPartial reply"],
  [
    "turn.interrupted",
    { finalText: "Recovered reply" },
    "The turn was interrupted.\n\nRecovered reply",
  ],
])("sends the status and available reply together for %s", async (type, payload, expected) => {
  const api = new FakeTelegram();
  const { reply, emit, done } = setup(api);
  try {
    emit("agent.message.delta", { delta: "Partial reply" });
    emit(type, payload);
    await until(() => done() === 1);
    expect(api.calls("sendMessage").map(({ body }) => body.text)).toEqual([expected]);
  } finally {
    await reply.close();
  }
});

test("uses typing and final send when a proxy lacks drafts", async () => {
  const api = new FakeTelegram();
  api.respond = ({ method }) =>
    method === "sendMessageDraft" ? new Response("not found", { status: 404 }) : ok();
  const { reply, emit, done, outbound } = setup(api);
  try {
    emit("turn.started");
    emit("agent.message.delta", { delta: "First" });
    await until(() => !outbound.supportsDraft);
    emit("agent.message.delta", { delta: " and last" });
    emit("turn.completed");
    await until(() => done() === 1);
    expect(api.requests.map(({ method }) => method)).toEqual([
      "sendChatAction",
      "sendMessageDraft",
      "sendMessage",
    ]);
    expect(api.calls("sendMessage")[0]?.body.text).toBe("First and last");
  } finally {
    await reply.close();
  }
});

test("splits at safe boundaries and retries only the failed HTML segment in plain text", async () => {
  const api = new FakeTelegram();
  const { reply, outbound } = setup(api);
  api.respond = ({ body }) =>
    body.parse_mode && String(body.text).startsWith("last")
      ? Response.json(
          { ok: false, error_code: 400, description: "Bad Request: can't parse entities" },
          { status: 400 },
        )
      : ok();
  const first = "x".repeat(4095);
  const last = "last **part**";
  const text = `${first}😀\n\n${"y".repeat(3000)}\n\n${last}${"z".repeat(3000)}`;
  try {
    await outbound.send(address, text, new AbortController().signal);
    const parts = api.calls("sendMessage").map(({ body }) => body);
    expect(parts).toHaveLength(4);
    expect(parts[0]?.text).toBe(first);
    expect(parts[1]?.text).toBe(`😀\n\n${"y".repeat(3000)}\n\n`);
    expect(parts[2]?.text).toBe(`last <b>part</b>${"z".repeat(3000)}`);
    expect(parts[3]?.parse_mode).toBeUndefined();
    expect([parts[0]?.text, parts[1]?.text, parts[3]?.text].join("")).toBe(text);
  } finally {
    await reply.close();
  }
});

test("shows only the newest draft text and keeps surrogate pairs intact", async () => {
  const api = new FakeTelegram();
  const { reply, outbound } = setup(api);
  const tail = "x".repeat(4095);
  try {
    await outbound.draft(address, 14, "prefix😀" + tail, new AbortController().signal);
    expect(api.calls("sendMessageDraft")[0]?.body.text).toBe(tail);
  } finally {
    await reply.close();
  }
});

test("keeps fences and emoji intact when a code block crosses message boundaries", async () => {
  const api = new FakeTelegram();
  const { reply, outbound } = setup(api);
  const text = "```js\n" + "😀".repeat(3000) + "\n```";
  try {
    await outbound.send(address, text, new AbortController().signal);
    const parts = api.calls("sendMessage").map(({ body }) => body);
    expect(parts).toHaveLength(2);
    expect(
      parts.every(
        ({ parse_mode, text }) =>
          parse_mode === undefined &&
          typeof text === "string" &&
          text.length <= 4096 &&
          text.isWellFormed(),
      ),
    ).toBe(true);
    expect(parts.map(({ text }) => text).join("")).toBe(text);
  } finally {
    await reply.close();
  }
});

test("retries an explicit flood limit and stops sending after an ambiguous failure", async () => {
  const api = new FakeTelegram();
  const { reply, outbound, delays } = setup(api);
  const text = "x".repeat(9000);
  api.respond = () => {
    switch (api.requests.length) {
      case 1:
        return Response.json(
          { ok: false, error_code: 429, parameters: { retry_after: 3 } },
          { status: 429 },
        );
      case 2:
        return ok();
      default:
        throw new Error(telegramConfig.botToken);
    }
  };
  try {
    await expect(outbound.send(address, text, new AbortController().signal)).rejects.toThrow(
      "Telegram sendMessage failed (network)",
    );
    expect(delays).toHaveLength(1);
    expect(delays[0]).toBeGreaterThanOrEqual(2_990);
    expect(delays[0]).toBeLessThanOrEqual(3_000);
    expect(api.requests).toHaveLength(3);
    expect(api.requests[0]?.body).toEqual(api.requests[1]?.body);
  } finally {
    await reply.close();
  }
});

test("closing an unfinished reply aborts its draft and removes its event subscription", async () => {
  const api = new FakeTelegram();
  api.respond = ({ method, signal }) =>
    method === "sendMessageDraft"
      ? new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
        )
      : ok();
  const { reply, emit, done, lines } = setup(api);
  try {
    emit("turn.started");
    emit("agent.message.delta", { delta: "unfinished" });
    await until(() => api.calls("sendMessageDraft").length === 1);
    await reply.close();
    emit("turn.completed", { finalText: "late" });
    expect(api.calls("sendMessageDraft")[0]?.signal.aborted).toBe(true);
    expect(api.calls("sendMessage")).toHaveLength(0);
    expect(reply.canStop).toBe(false);
    expect(done()).toBe(1);
    expect(lines).toEqual([]);
  } finally {
    await reply.close();
  }
});
