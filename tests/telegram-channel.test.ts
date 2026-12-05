import { expect, test } from "bun:test";
import { EMPTY_PROJECT_DIR } from "./helpers/project.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { createAppServices } from "../src/application/services/index.ts";
import { TelegramChannel } from "../src/interfaces/channels/telegram/channel.ts";
import type { InboundEnvelope } from "../src/application/services/channels.ts";
import type { AppConfig } from "../src/platform/config/config.ts";
import { ServiceUnavailableError, TooManyRequestsError } from "../src/domain/errors.ts";
import type { ProjectConfig } from "../src/domain/types.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import { ProjectManager } from "../src/application/project/manager.ts";
import { RuntimeRegistry } from "../src/agents/registry.ts";
import { FakeRuntime, type RuntimeContext } from "../src/agents/runtime.ts";
import { SessionManager } from "../src/core/session/manager.ts";
import { MemorySessionStream } from "../src/core/session/stream.ts";
import { createGateway } from "./helpers/gateway.ts";
import { FakeTelegram, ok, telegramConfig, until, update } from "./helpers/telegram.ts";
import { testConfig } from "./helpers/config.ts";

function harness(
  api: FakeTelegram,
  options: {
    wait?: (ms: number, signal: AbortSignal) => Promise<void>;
    config?: typeof telegramConfig;
  } = {},
) {
  const lines: string[] = [];
  const logger = new Logger({ sink: (line) => lines.push(line) });
  const store = new MemoryStore();
  const sessionManager = new SessionManager(store, logger);
  const sessionStream = new MemorySessionStream(store, sessionManager);
  const channel = new TelegramChannel(options.config ?? telegramConfig, {
    sessionManager,
    sessionStream,
    logger,
    fetch: api.fetch,
    requestIntervalMs: 0,
    refreshMs: 5,
    ...(options.wait ? { wait: options.wait } : {}),
  });
  return { channel, store, sessionManager, sessionStream, logger, lines };
}

test("delivers authorized private text in update order with stable IDs and topic routing", async () => {
  const api = new FakeTelegram();
  const { channel } = harness(api);
  const accepted: InboundEnvelope[] = [];
  await channel.start(async (message) => {
    accepted.push(message);
  });
  try {
    await api.batch(
      0,
      update(9, "/CANCEL@orchestratorbot turn_1", 3),
      {
        update_id: 2,
        message: {
          chat: { id: 34, type: "group" },
          from: { id: 12, is_bot: false },
          text: "group",
        },
      },
      {
        update_id: 3,
        message: {
          chat: { id: 35, type: "private" },
          from: { id: 12, is_bot: false },
          text: "wrong chat",
        },
      },
      {
        update_id: 4,
        message: {
          chat: { id: 34, type: "private" },
          from: { id: 13, is_bot: false },
          text: "wrong user",
        },
      },
      {
        update_id: 5,
        message: { chat: { id: 34, type: "private" }, from: { id: 12, is_bot: true }, text: "bot" },
      },
      {
        update_id: 6,
        message: { chat: { id: 34, type: "private" }, from: { id: 12, is_bot: false }, photo: [] },
      },
      update(7, "   "),
      update(8, " hi "),
      update(8, "dup"),
      { update_id: 10, channel_post: { text: "channel" } },
      update(11, "/close@differentbot"),
      update(12, null),
    );
    await api.batch(1, update(9), update(13, "/close@OrchestratorBot", 7));
    expect(
      accepted.map(({ messageId, text, conversation }) => ({ messageId, text, conversation })),
    ).toEqual([
      {
        messageId: "telegram:42:8",
        text: "hi",
        conversation: { channel: "telegram", conversationId: "42:34:12" },
      },
      {
        messageId: "telegram:42:9",
        text: "/CANCEL turn_1",
        conversation: { channel: "telegram", conversationId: "42:34:12", threadId: "3" },
      },
      {
        messageId: "telegram:42:13",
        text: "/close",
        conversation: { channel: "telegram", conversationId: "42:34:12", threadId: "7" },
      },
    ]);
    expect(api.calls("getUpdates").map(({ body }) => body.offset)).toEqual([undefined, 13, 14]);
    expect(api.calls("getUpdates")[0]?.body).toEqual({
      timeout: 30,
      allowed_updates: ["message", "stopped_message_generation"],
    });
    expect(api.calls("setMyCommands")[0]?.body).toMatchObject({
      scope: { type: "all_private_chats" },
    });
    expect(api.requests[0]?.url).toBe("https://telegram.example.test/relay/bot42:test-token/getMe");
  } finally {
    await channel.stop();
  }
  expect(api.calls("getUpdates")[2]?.signal.aborted).toBe(true);
});

test.each([
  [{ allowedUserIds: ["12"], allowedChatIds: [] }, 1],
  [{ allowedUserIds: [], allowedChatIds: ["34"] }, 1],
  [{ allowedUserIds: [], allowedChatIds: [] }, 0],
] as const)("applies the configured allowlists %j", async (allowlists, admitted) => {
  const api = new FakeTelegram();
  const { channel } = harness(api, {
    config: {
      ...telegramConfig,
      allowedUserIds: [...allowlists.allowedUserIds],
      allowedChatIds: [...allowlists.allowedChatIds],
    },
  });
  const accepted: InboundEnvelope[] = [];
  await channel.start(async (envelope) => {
    accepted.push(envelope);
  });
  try {
    await api.batch(0, update(1), {
      update_id: 2,
      message: {
        chat: { id: 35, type: "private" },
        from: { id: 13, is_bot: false },
        text: "outside",
      },
    });
    expect(accepted).toHaveLength(admitted);
  } finally {
    await channel.stop();
  }
});

test("backs off on API and inbox failures and stops on poll conflict without acknowledging later updates", async () => {
  const api = new FakeTelegram();
  const delays: number[] = [];
  const { channel, lines } = harness(api, {
    wait: async (ms) => {
      delays.push(ms);
    },
  });
  const accepted: string[] = [];
  let full = true;
  api.respond = () =>
    Response.json({ ok: false, error_code: 400, description: telegramConfig.botToken });
  await channel.start(async ({ text }) => {
    if (text === "second" && full) {
      full = false;
      throw new TooManyRequestsError("inbox full");
    }
    accepted.push(text);
  });
  try {
    await until(() => api.polls.length === 1);
    api.polls[0]!.reject(new Error(telegramConfig.botToken));
    await until(() => api.polls.length === 2);
    api.polls[1]!.respond(new Response("bad gateway", { status: 502 }));
    await until(() => api.polls.length === 3);
    api.polls[2]!.respond(
      Response.json({ ok: false, error_code: 429, parameters: { retry_after: 7 } }),
    );
    await api.batch(3, update(10, "first"), update(11, "second"), update(12, "third"));
    expect(accepted).toEqual(["first"]);
    expect(api.calls("getUpdates")[4]?.body.offset).toBe(11);
    await api.batch(4, update(10, "first"), update(11, "second"), update(12, "third"));
    expect(accepted).toEqual(["first", "second", "third"]);
    expect(delays).toEqual([1000, 2000, 7000, 8000]);
    api.polls[5]!.respond(new Response("", { status: 409 }));
    await until(() => lines.some((line) => line.includes("active webhook")));
    expect(api.polls).toHaveLength(6);
    expect(lines.join("\n")).toContain("telegram command registration failed");
    expect(lines.join("\n")).not.toContain(telegramConfig.botToken);
  } finally {
    await channel.stop();
  }
});

test("aborts a retry delay and exits when the inbox stops accepting", async () => {
  const api = new FakeTelegram();
  let waiting: AbortSignal | undefined;
  let rejected = false;
  const { channel } = harness(api, {
    wait: async (_ms, signal) => {
      waiting = signal;
      await new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
      );
    },
  });
  await channel.start(async () => {
    throw new ServiceUnavailableError("stopped");
  });
  try {
    await until(() => api.polls.length === 1);
    api.polls[0]!.respond(new Response("", { status: 503 }));
    await until(() => waiting !== undefined);
    await channel.stop();
    expect(waiting?.aborted).toBe(true);
    await channel.start(async () => {
      rejected = true;
      throw new ServiceUnavailableError("stopped");
    });
    await until(() => api.polls.length === 2);
    api.polls[1]!.respond(Response.json({ ok: true, result: [update(1)] }));
    await until(() => rejected);
    expect(api.polls).toHaveLength(2);
  } finally {
    await channel.stop();
  }
});

class HeldAgent extends FakeRuntime {
  readonly starts: Array<{ context: RuntimeContext; session: string; id: string }> = [];
  readonly interrupts: string[] = [];

  override async startTurn(context: RuntimeContext, session: string, id: string) {
    this.starts.push({ context, session, id });
    return { id };
  }

  async delta(index: number, delta: string): Promise<void> {
    const { context, session, id } = this.starts[index]!;
    await context.onEvent({
      type: "agent.message.delta",
      sessionId: session,
      turnId: id,
      payload: { itemId: "text", delta },
    });
  }

  override async interruptTurn(context: RuntimeContext, session: string, id: string) {
    this.interrupts.push(id);
    await context.onEvent({
      type: "turn.interrupted",
      sessionId: session,
      turnId: id,
      payload: {},
    });
  }
}

function integrationHarness(root: string) {
  const api = new FakeTelegram();
  const channelHarness = harness(api);
  const { channel, store, sessionManager, sessionStream, logger } = channelHarness;
  const project: ProjectConfig = {
    id: "example",
    projectDir: EMPTY_PROJECT_DIR,
    displayName: "Example",
    description: "",
    routing: { keywords: ["example"] },
    runtime: { type: "fake" },
  };
  const config = testConfig({
    storage: { dataDir: root, artifactDir: `${root}/artifacts` },
    defaultRuntime: "fake",
  });
  const registry = new RuntimeRegistry();
  const agent = new HeldAgent();
  registry.register("fake", () => agent);
  const projects = new ProjectManager(
    [project],
    store,
    config,
    logger,
    sessionStream,
    sessionManager,
    registry,
  );
  const { inbound } = createAppServices({ config, projects, store, logger, channels: [channel] });
  return { ...channelHarness, api, project, config, registry, agent, projects, inbound };
}

test("closes the same session while its single interruption notice is still pending", async () => {
  const root = await mkdtemp("/tmp/telegram-slow-receipt-");
  const { api, channel, agent, projects, inbound, store, lines } = integrationHarness(root);
  const response = Promise.withResolvers<Response>();
  api.respond = ({ method, body }) =>
    method === "sendMessage" && body.text === "The turn was interrupted." ? response.promise : ok();

  try {
    await projects.start();
    await channel.start((envelope) => inbound.accept(envelope));
    await api.batch(0, update(1, "example question", 1));
    await until(() => agent.starts.length === 1);
    await api.batch(1, update(2, "/cancel", 1));
    await until(() =>
      api.calls("sendMessage").some(({ body }) => body.text === "The turn was interrupted."),
    );
    await api.batch(2, update(3, "/close", 1));
    await until(() => lines.some((line) => line.includes("session closed via /close command")));
    expect(agent.interrupts).toEqual([agent.starts[0]!.id]);
    expect(await store.findSessionByExternal("telegram", "42:34:12", "1")).toBeNull();
    const sent = () => api.calls("sendMessage").map(({ body }) => body.text);
    expect(sent()).not.toContain("Session closed.");

    response.resolve(ok());
    await until(() => sent().includes("Session closed."));
    expect(sent()).toEqual(["The turn was interrupted.", "Session closed."]);
  } finally {
    response.resolve(ok());
    await inbound.stop();
    await channel.stop();
    await projects.stop();
    await rm(root, { recursive: true, force: true });
  }
});

test("acknowledges a Telegram cancel of a turn submitted from Studio in the same topic", async () => {
  const root = await mkdtemp("/tmp/telegram-studio-cancel-");
  const { api, channel, agent, projects, inbound, store, config, logger } =
    integrationHarness(root);
  const gateway = createGateway(config, store, projects, logger);
  const sent = () =>
    api.calls("sendMessage").map(({ body }) => [body.message_thread_id, body.text]);
  try {
    await projects.start();
    await channel.start((envelope) => inbound.accept(envelope));
    await api.batch(0, update(1, "example question", 1));
    await until(() => agent.starts.length === 1);
    const session = await store.findSessionByExternal("telegram", "42:34:12", "1");
    const url = `http://localhost/api/v1/sessions/${session!.sessionId}`;

    const interrupted = await gateway.handle(new Request(`${url}/interrupt`, { method: "POST" }));
    expect(interrupted.status).toBe(202);
    await until(() => sent().length === 1);

    const submitted = await gateway.handle(
      new Request(`${url}/turns`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: "Continue from Studio" }),
      }),
    );
    expect(submitted.status).toBe(202);
    await until(() => agent.starts.length === 2);
    await api.batch(1, update(2, "/cancel", 1), update(3, "/cancel", 1));
    await inbound.stop();
    await channel.stop();

    expect(agent.interrupts).toEqual(agent.starts.map(({ id }) => id));
    expect((await store.getTurn(agent.starts[1]!.id))?.status).toBe("interrupted");
    expect(sent()).toEqual([
      [1, "The turn was interrupted."],
      [1, "The turn was interrupted."],
    ]);
  } finally {
    await inbound.stop();
    await channel.stop();
    await projects.stop();
    await rm(root, { recursive: true, force: true });
  }
});

test("cancels only the addressed topic and sends one close notice for chat and Studio closes", async () => {
  const root = await mkdtemp("/tmp/telegram-integration-");
  const {
    api,
    channel,
    store,
    sessionStream,
    logger,
    project,
    config,
    registry,
    agent,
    projects,
    inbound,
  } = integrationHarness(root);
  const accepted: string[] = [];
  const sent = () =>
    api.calls("sendMessage").map(({ body }) => [body.message_thread_id, body.text]);
  try {
    await projects.start();
    await channel.start(async (envelope) => {
      const receipt = await inbound.accept(envelope);
      accepted.push(envelope.messageId);
      return receipt;
    });
    await api.batch(0, update(1, "/cancel", 9), update(2, "/close", 10));
    await until(() => sent().length === 2);
    expect(sent()).toContainEqual([9, "There is no open session."]);
    expect(sent()).toContainEqual([10, "There is no open session."]);
    expect(await store.findSessionByExternal("telegram", "42:34:12", "9")).toBeNull();
    await api.batch(1, update(3, "example first", 1));
    await until(() => agent.starts.length === 1);
    await api.batch(2, update(4, "example second", 2));
    await until(() => agent.starts.length === 2);
    const studioSession = await store.findSessionByExternal("telegram", "42:34:12", "2");
    await agent.delta(0, "partial reply");
    await until(() => api.calls("sendMessageDraft").length === 1);
    const { draft_id } = api.calls("sendMessageDraft")[0]!.body;
    const stop = (id: number, topic: number) => ({
      update_id: id,
      stopped_message_generation: {
        chat: { type: "private", id: 34 },
        message_thread_id: topic,
        draft_id,
      },
    });
    await api.batch(3, stop(5, 2), stop(6, 1), stop(7, 1));
    await until(() =>
      sent().some(
        ([topic, text]) => topic === 1 && text === "The turn was interrupted.\n\npartial reply",
      ),
    );
    expect(agent.interrupts).toEqual([agent.starts[0]!.id]);
    expect(accepted).toContain("telegram:42:6");
    expect(accepted).not.toContain("telegram:42:5");
    expect(accepted).not.toContain("telegram:42:7");
    await api.batch(4, update(8, "example next", 1));
    await until(() => agent.starts.length === 3);
    await api.batch(5, stop(9, 1), update(10, "/cancel@OrchestratorBot", 1));
    await until(() => agent.interrupts.length === 2);
    expect(agent.interrupts[1]).toBe(agent.starts[2]!.id);
    expect(accepted).not.toContain("telegram:42:9");
    await api.batch(6, update(11, "example one more", 1));
    await until(() => agent.starts.length === 4);
    await agent.delta(3, "reply before close");
    await api.batch(7, update(12, "/close", 1));
    await until(() => sent().some(([topic, text]) => topic === 1 && text === "Session closed."));
    const topicOne = sent().filter(([topic]) => topic === 1);
    expect(topicOne).toEqual([
      [1, "The turn was interrupted.\n\npartial reply"],
      [1, "The turn was interrupted."],
      [1, "The turn was interrupted.\n\nreply before close"],
      [1, "Session closed."],
    ]);
    expect(await store.findSessionByExternal("telegram", "42:34:12", "1")).toBeNull();

    // Recreate the channel and its session cache before closing the persisted Telegram route.
    await channel.stop();
    await projects.stop();
    const restoredManager = new SessionManager(store, logger);
    const restoredProjects = new ProjectManager(
      [project],
      store,
      config,
      logger,
      sessionStream,
      restoredManager,
      registry,
    );
    const restoredChannel = new TelegramChannel(telegramConfig, {
      sessionManager: restoredManager,
      sessionStream,
      logger,
      fetch: api.fetch,
      requestIntervalMs: 0,
    });
    try {
      await restoredProjects.start();
      await restoredChannel.start(async () => {});
      await until(() => api.calls("getMe").length === 2 && api.polls.length === 10);
      await restoredProjects.get(project.id).sessions.close(studioSession!.sessionId);
      await until(() => sent().some(([topic, text]) => topic === 2 && text === "Session closed."));
      expect(sent().filter(([, text]) => text === "Session closed.")).toEqual([
        [1, "Session closed."],
        [2, "Session closed."],
      ]);
    } finally {
      await restoredChannel.stop();
      await restoredProjects.stop();
    }
  } finally {
    await inbound.stop();
    await channel.stop();
    await projects.stop();
    await rm(root, { recursive: true, force: true });
  }
});
