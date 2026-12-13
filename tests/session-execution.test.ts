import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { EMPTY_PROJECT_DIR } from "./helpers/project.ts";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { ProjectRuntime } from "../src/application/project/runtime.ts";
import { FakeRuntime, type RuntimeContext } from "../src/agents/runtime.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import { WorkspaceManager } from "../src/platform/workspace/workspace.ts";
import { ArtifactStore } from "../src/platform/artifacts/store.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import type { ProjectConfig } from "../src/domain/types.ts";
import { createGlobalProjectConfig } from "../src/application/project/global.ts";
import { MemorySessionStream } from "../src/core/session/stream.ts";
import { SessionEvents } from "../src/core/session/events.ts";
import { NotificationHub, NotificationOutbox } from "../src/platform/notifications/index.ts";
import { recordEvents, testEventBus } from "./helpers/events.ts";
import type { DomainEvent } from "../src/core/events/index.ts";
import {
  defineListener,
  toLoadedListener,
  turnFailureAlerts,
} from "../src/features/listeners/index.ts";
import type { TurnInput } from "../src/domain/turn.ts";

class ControlledRuntime extends FakeRuntime {
  starts: Array<{ context: RuntimeContext; session: string; id: string; input: string }> = [];
  released: string[] = [];
  early = false;
  acknowledgeInterrupt = true;
  failStart = false;
  private waiters: Array<() => void> = [];
  override async startTurn(
    context: RuntimeContext,
    session: string,
    id: string,
    turnInput: TurnInput,
  ) {
    const input = turnInput.text;
    if (this.failStart) {
      this.failStart = false;
      throw new Error("start failed");
    }
    const runtimeId = `runtime-${id}`;
    this.starts.push({ context, session, id: runtimeId, input });
    for (const notify of this.waiters.splice(0)) notify();
    if (this.early)
      await context.onEvent({
        type: "turn.completed",
        sessionId: session,
        turnId: runtimeId,
        payload: {},
      });
    return { id: runtimeId };
  }
  async started(count: number) {
    while (this.starts.length < count)
      await new Promise<void>((resolve) => this.waiters.push(resolve));
  }
  async finish(index: number, status: "completed" | "failed" | "interrupted" = "completed") {
    const start = this.starts[index]!;
    await start.context.onEvent({
      type: `turn.${status}` as "turn.completed" | "turn.failed" | "turn.interrupted",
      sessionId: start.session,
      turnId: start.id,
      payload: {},
    });
  }
  override async interruptTurn(context: RuntimeContext, session: string, id: string) {
    if (this.acknowledgeInterrupt)
      await context.onEvent({
        type: "turn.interrupted",
        sessionId: session,
        turnId: id,
        payload: {},
      });
  }
  override async releaseSession(_context: RuntimeContext, id: string) {
    this.released.push(id);
  }
}

describe("global project", () => {
  test("its sessions run read-only", async () => {
    const root = await mkdtemp("/tmp/session-global-");
    const store = new MemoryStore();
    const agent = new ControlledRuntime();
    const runtime = new ProjectRuntime({
      eventBus: testEventBus(),
      project: createGlobalProjectConfig(path.join(root, "projects"), "fake"),
      store,
      agentRuntime: agent,
      workspaces: new WorkspaceManager(path.join(root, "workspaces")),
      artifacts: new ArtifactStore(path.join(root, "artifacts"), store),
      logger: new Logger({ sink: () => {} }),
    });
    try {
      const session = await runtime.sessions.create();
      await runtime.turns.submit(session.sessionId, "what projects are there?");
      await agent.started(1);
      expect(agent.starts[0]!.context.readOnly).toBe(true);
      await agent.finish(0);
    } finally {
      await runtime.stop();
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("session execution and control", () => {
  let root: string;
  let store: MemoryStore;
  let hub: MemorySessionStream;
  let notificationHub: NotificationHub;
  let notifications: NotificationOutbox;
  let agent: ControlledRuntime;
  let runtime: ProjectRuntime;
  let sessionId: string;
  let published: DomainEvent[];
  beforeEach(async () => {
    root = await mkdtemp("/tmp/session-execution-");
    store = new MemoryStore();
    const bus = testEventBus();
    published = recordEvents(bus, "execution");
    hub = new MemorySessionStream(store);
    const logger = new Logger({ sink: () => {} });
    notificationHub = new NotificationHub(logger);
    notifications = new NotificationOutbox(store, notificationHub, logger);
    agent = new ControlledRuntime();
    const project: ProjectConfig = {
      id: "execution",
      projectDir: EMPTY_PROJECT_DIR,
      displayName: "Execution",
      description: "test",
      runtime: { type: "fake" },
      session: { idleTimeoutMs: 1000, archiveTimeoutMs: 2000 },
    };
    runtime = new ProjectRuntime({
      eventBus: bus,
      project,
      store,
      sessionStream: hub,
      notifications,
      agentRuntime: agent,
      workspaces: new WorkspaceManager(path.join(root, "workspaces")),
      artifacts: new ArtifactStore(path.join(root, "artifacts"), store),
      logger,
      controlTimeoutMs: 30,
      queueLimit: 2,
    });
    sessionId = (await runtime.sessions.create()).sessionId;
  });
  afterEach(async () => {
    await runtime.stop();
    await rm(root, { recursive: true, force: true });
  });

  test("does not start the next turn before the previous terminal event", async () => {
    const first = await runtime.turns.submit(sessionId, "first");
    await agent.started(1);
    const second = await runtime.turns.submit(sessionId, "second");
    expect(agent.starts).toHaveLength(1);
    expect((await store.getTurn(second.id))?.status).toBe("queued");
    await agent.finish(0);
    await agent.started(2);
    expect((await store.getTurn(first.id))?.status).toBe("completed");
    await agent.finish(1);
    await runtime.turns.waitForIdle(sessionId);
    expect((await store.getTurn(second.id))?.status).toBe("completed");
  });
  test("a session is busy while a turn runs and idle once its turns are done", async () => {
    expect(runtime.turns.isBusy(sessionId)).toBe(false);
    await runtime.turns.submit(sessionId, "work");
    await agent.started(1);
    expect(runtime.turns.isBusy(sessionId)).toBe(true);
    expect(runtime.turns.activeTurn(sessionId)).toBeDefined();
    await agent.finish(0);
    await runtime.turns.waitForIdle(sessionId);
    expect(runtime.turns.isBusy(sessionId)).toBe(false);
    expect(runtime.turns.activeTurn(sessionId)).toBeUndefined();
  });
  test("compaction is rejected while a turn is running", async () => {
    await runtime.turns.submit(sessionId, "long");
    await agent.started(1);
    await expect(runtime.turns.compact(sessionId)).rejects.toThrow(
      "cannot compact while a turn is running",
    );
    await agent.finish(0);
    await runtime.turns.waitForIdle(sessionId);
    await runtime.turns.compact(sessionId);
  });
  test("correlates a terminal event arriving before startTurn returns", async () => {
    agent.early = true;
    const turn = await runtime.turns.submit(sessionId, "instant");
    await runtime.turns.waitForIdle(sessionId);
    expect((await store.getTurn(turn.id))?.status).toBe("completed");
    expect(
      (await runtime.sessions.events(sessionId)).find((e) => e.type === "turn.completed")?.turnId,
    ).toBe(turn.id);
  });
  test("cancel bypasses queued work and the next normal turn can continue", async () => {
    const first = await runtime.turns.submit(sessionId, "long");
    await agent.started(1);
    const second = await runtime.turns.submit(sessionId, "next");
    expect(await runtime.turns.interrupt(sessionId)).toBe(first.id);
    await agent.started(2);
    expect((await store.getTurn(first.id))?.status).toBe("interrupted");
    await agent.finish(1);
    await runtime.turns.waitForIdle(sessionId);
    expect((await store.getTurn(second.id))?.status).toBe("completed");
  });
  test("cancel reports no interruption when the active turn completes on its own", async () => {
    spyOn(agent, "interruptTurn").mockImplementation(async () => agent.finish(0));
    const turn = await runtime.turns.submit(sessionId, "finishes during cancel");
    await agent.started(1);
    expect(await runtime.turns.interrupt(sessionId)).toBeUndefined();
    expect((await store.getTurn(turn.id))?.status).toBe("completed");
  });
  test("turns send no notifications of their own", async () => {
    runtime.project.notifications = [{ type: "log", name: "alerts" }];
    await runtime.turns.submit(sessionId, "finish quietly");
    await agent.started(1);
    await agent.finish(0);
    await runtime.turns.waitForIdle(sessionId);
    const types = (await runtime.sessions.events(sessionId)).map((event) => event.type);
    expect(types).toContain("turn.completed");
    expect(types.some((type) => type.startsWith("notification."))).toBe(false);
    expect(await store.listNotificationDeliveries()).toHaveLength(0);
  });
  test("a listener's notification about a turn that shutdown failed is still delivered", async () => {
    runtime.project.notifications = [{ type: "log", name: "alerts" }];
    runtime.listeners.add(toLoadedListener(turnFailureAlerts(), "/virtual/turn-alerts.ts"));
    const turn = await runtime.turns.submit(sessionId, "keep running until shutdown");
    await agent.started(1);

    await runtime.stop();
    expect((await store.getTurn(turn.id))?.status).toBe("failed");
    expect(await store.listNotificationDeliveries()).toMatchObject([
      { status: "sent", message: { metadata: { turnId: turn.id } } },
    ]);
  });
  test("shutdown still drains listener notifications when settling a turn fails", async () => {
    const delivery = Promise.withResolvers<void>();
    notificationHub.register({ type: "log", send: () => delivery.promise });
    runtime.project.notifications = [{ type: "log", name: "alerts" }];
    runtime.listeners.add(
      toLoadedListener(
        defineListener({
          name: "Finished turns",
          on: "turn.finished",
          where: { status: "completed" },
          handle: async (event, ctx) => {
            await ctx.notify({
              title: "Turn completed",
              body: event.data.turnId,
              metadata: { turnId: event.data.turnId },
            });
          },
        }),
        "/virtual/finished.ts",
      ),
    );
    const completed = await runtime.turns.submit(sessionId, "finish before shutdown");
    await agent.started(1);
    await agent.finish(0);
    await runtime.turns.waitForIdle(sessionId);
    await runtime.turns.submit(sessionId, "keep running until shutdown");
    await agent.started(2);

    const settlementError = new Error("failed to persist turn settlement");
    const updateTurn = store.updateTurn.bind(store);
    const update = spyOn(store, "updateTurn").mockImplementation(async (id, patch) => {
      if (patch.status === "failed") throw settlementError;
      await updateTurn(id, patch);
    });
    const draining = Promise.withResolvers<void>();
    const drainOutbox = notifications.drain.bind(notifications);
    const drain = spyOn(notifications, "drain").mockImplementation(() => {
      draining.resolve();
      return drainOutbox();
    });
    const shutdown = runtime.stop().catch(async (error: unknown) => ({
      error,
      deliveries: await store.listNotificationDeliveries(),
    }));
    try {
      const first = await Promise.race([
        draining.promise.then(() => "draining"),
        shutdown.then(() => "stopped"),
      ]);
      expect(first).toBe("draining");
      delivery.resolve();
      const result = await shutdown;
      expect(result?.error).toBe(settlementError);
      expect(result?.deliveries).toMatchObject([
        { status: "sent", message: { metadata: { turnId: completed.id } } },
      ]);
    } finally {
      delivery.resolve();
      await shutdown;
      drain.mockRestore();
      update.mockRestore();
    }
  });
  test("a turn the runtime reports as failed keeps the runtime's reason", async () => {
    const turn = await runtime.turns.submit(sessionId, "fail please");
    await agent.started(1);
    const start = agent.starts[0]!;
    await start.context.onEvent({
      type: "turn.failed",
      sessionId: start.session,
      turnId: start.id,
      payload: { status: "failed", error: "Not logged in" },
    });
    await runtime.turns.waitForIdle(sessionId);
    expect(await store.getTurn(turn.id)).toMatchObject({
      status: "failed",
      error: "Not logged in",
    });
    expect(published.filter((e) => e.type === "turn.finished")).toMatchObject([
      { data: { turnId: turn.id, status: "failed", error: "Not logged in" } },
    ]);
  });

  test("announces each session's creation and its end", async () => {
    expect(published).toMatchObject([
      { type: "session.created", subject: { kind: "session", id: sessionId } },
    ]);
    const created = published[0]!;
    expect(created.type === "session.created" && created.data.session.source).toBe("api");

    await runtime.sessions.close(sessionId);
    expect(published.filter((e) => e.type === "session.ended")).toMatchObject([
      { data: { session: { sessionId }, reason: "closed" } },
    ]);
  });

  test("announces each change of a session's status or title with its whole view", async () => {
    await runtime.sessions.rename(sessionId, "Renamed");
    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now + 1500);
    try {
      await runtime.sessions.sweepIdle();
    } finally {
      clock.mockRestore();
    }
    await runtime.turns.submit(sessionId, "wake up");
    await agent.started(1);

    expect(published.filter((e) => e.type === "session.changed")).toMatchObject([
      { subject: { kind: "session", id: sessionId }, data: { session: { title: "Renamed" } } },
      { data: { session: { sessionId, status: "suspended" } } },
      { data: { session: { sessionId, status: "active" } } },
    ]);
  });

  test("announces why an archived session was archived", async () => {
    await runtime.sessions.archive(sessionId, "pipeline_node_completed");
    expect(published.filter((e) => e.type === "session.ended")).toMatchObject([
      { data: { reason: "archived", detail: "pipeline_node_completed" } },
    ]);
  });

  test("announces each finished turn once, with the start of the agent's last message", async () => {
    const turn = await runtime.turns.submit(sessionId, "write a summary");
    await agent.started(1);
    const start = agent.starts[0]!;
    const message = "x".repeat(600);
    await start.context.onEvent({
      type: "agent.message.completed",
      sessionId: start.session,
      turnId: start.id,
      payload: { text: message },
    });
    await agent.finish(0);
    await runtime.turns.waitForIdle(sessionId);

    const finished = published.filter((e) => e.type === "turn.finished");
    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({
      projectId: "execution",
      subject: { kind: "turn", id: turn.id },
      data: {
        session: { sessionId },
        turnId: turn.id,
        status: "completed",
        outputPreview: message.slice(0, 500),
      },
    });
  });
  test("canceling a queued turn does not cancel the active turn", async () => {
    const first = await runtime.turns.submit(sessionId, "long");
    await agent.started(1);
    const second = await runtime.turns.submit(sessionId, "queued");
    expect(await runtime.turns.interrupt(sessionId, second.id)).toBe(second.id);
    expect((await store.getTurn(second.id))?.status).toBe("interrupted");
    expect((await store.getTurn(first.id))?.status).toBe("in_progress");
    await agent.finish(0);
    await runtime.turns.waitForIdle(sessionId);
    expect(agent.starts).toHaveLength(1);
  });
  test("close cancels the queue and releases resources only after interrupt confirmation", async () => {
    await runtime.turns.submit(sessionId, "long");
    await agent.started(1);
    await runtime.turns.submit(sessionId, "queued");
    await runtime.sessions.close(sessionId);
    expect(agent.starts).toHaveLength(1);
    expect(agent.released).toHaveLength(1);
    expect(await store.getSession(sessionId)).toBeNull();
  });
  test("close completes even when the runtime never confirms the interrupt", async () => {
    agent.acknowledgeInterrupt = false;
    const turn = await runtime.turns.submit(sessionId, "long");
    await agent.started(1);
    await runtime.sessions.close(sessionId, { retain: true });
    expect((await store.getTurn(turn.id))?.status).toBe("interrupted");
    expect((await store.getSession(sessionId))?.status).toBe("closed");
    expect(agent.released).toHaveLength(1);
  });
  test("start finishes closes left over from a previous run", async () => {
    const stored = (await store.getSession(sessionId))!;
    await store.updateSession({ ...stored, status: "closing" });
    await runtime.sessionManager.remove(sessionId);
    await runtime.start();
    expect((await store.getSession(sessionId))?.status).toBe("closed");
  });
  test("dispatched sessions are regular sessions", async () => {
    const { context } = runtime.createContext(
      { kind: "session", sessionId },
      { signal: new AbortController().signal },
    );
    const dispatched = await context.sessions.start({
      title: "Child",
      prompt: "work",
      metadata: { taskKey: "spoofed" },
    });
    const route = await store.getSession(dispatched.sessionId);
    expect(route?.source).toBe("dispatch");
    expect(route?.metadata?.taskKey).toBeUndefined();
    expect(route?.metadata?.sourceSessionId).toBe(sessionId);
    const listed = await store.listSessions("execution");
    expect(listed.map((s) => s.sessionId)).toContain(dispatched.sessionId);
  });
  test("a session started from a project context records where it came from", async () => {
    const { context, dispose } = runtime.createContext(
      { kind: "task", taskId: "nightly", taskKey: "execution:nightly", executionId: "texe_1" },
      { signal: new AbortController().signal },
    );
    const started = await context.sessions.start({
      title: "Fix flaky test",
      prompt: "fix it",
      model: "fast",
      metadata: { issue: 7 },
    });
    await dispose();
    const route = await store.getSession(started.sessionId);
    expect(route).toMatchObject({ source: "dispatch", model: "fast" });
    expect(route?.metadata).toMatchObject({
      title: "Fix flaky test",
      sourceTaskId: "nightly",
      sourceTaskExecutionId: "texe_1",
      dispatch: { issue: 7 },
    });
    await agent.started(1);
    expect(agent.starts[0]!.input).toBe("fix it");
    await agent.finish(0);
    await runtime.turns.waitForIdle(started.sessionId);
    expect((await store.getTurn(started.turnId))?.status).toBe("completed");
  });
  test("a task's session updates the task's state through its tools", async () => {
    runtime.tasks.engine.updateState("execution:nightly", { cursor: 1 });
    const route = await runtime.sessions.create({
      title: "Task: nightly",
      source: "task",
      owner: {
        kind: "task",
        taskId: "nightly",
        taskKey: "execution:nightly",
        executionId: "exec_1",
      },
    });
    expect((await store.getSession(route.sessionId))?.owner).toMatchObject({ kind: "task" });

    await runtime.turns.submit(route.sessionId, "sync");
    await agent.started(1);
    const tools = agent.starts[0]!.context.tools!;
    expect(tools.specs.map((spec) => spec.name)).toContain("update_task_state");
    const result = await tools.call("update_task_state", { state: { since: "t1" } });
    expect(result.ok).toBe(true);
    expect(await runtime.tasks.engine.getState("execution:nightly")).toEqual({
      cursor: 1,
      since: "t1",
    });
    const [audit] = await store.listToolExecutions({ sessionId: route.sessionId });
    expect(audit).toMatchObject({
      toolName: "update_task_state",
      turnId: agent.starts[0]!.id.replace("runtime-", ""),
      ownerKind: "task",
      ownerId: "exec_1",
    });
    await agent.finish(0);
    await runtime.turns.waitForIdle(route.sessionId);
  });
  test("start cleans up task sessions abandoned by a previous run", async () => {
    const task = await runtime.sessions.create({
      source: "task",
      metadata: { taskKey: "execution:nightly" },
    });
    await runtime.sessionManager.remove(task.sessionId);
    await runtime.start();
    expect((await store.getSession(task.sessionId))?.status).toBe("closed");
  });
  test("runtime disconnect completes the active turn as failed", async () => {
    const turn = await runtime.turns.submit(sessionId, "long");
    await agent.started(1);
    const current = agent.starts[0]!;
    await current.context.onEvent({
      type: "runtime.disconnected",
      sessionId: current.session,
      payload: {},
    });
    await runtime.turns.waitForIdle(sessionId);
    expect((await store.getTurn(turn.id))?.status).toBe("failed");
  });
  test("failed startup does not stall the next turn", async () => {
    agent.failStart = true;
    const first = await runtime.turns.submit(sessionId, "fail");
    const second = await runtime.turns.submit(sessionId, "next");
    await agent.started(1);
    await agent.finish(0);
    await runtime.turns.waitForIdle(sessionId);
    expect((await store.getTurn(first.id))?.status).toBe("failed");
    expect((await store.getTurn(second.id))?.status).toBe("completed");
  });
  test("suspending one session releases its thread without stopping the project", async () => {
    const entity = runtime.sessionManager.get(sessionId)!;
    entity.touch(new Date(Date.now() - 1500).toISOString());
    await runtime.sessionManager.save(sessionId);
    const forget = spyOn(SessionEvents.prototype, "forget");
    try {
      await runtime.sessions.sweepIdle();
      expect(forget).not.toHaveBeenCalled();
    } finally {
      forget.mockRestore();
    }
    expect(entity.status).toBe("suspended");
    expect(agent.released).toHaveLength(1);
    const turn = await runtime.turns.submit(sessionId, "resume");
    await agent.started(1);
    await agent.finish(0);
    await runtime.turns.waitForIdle(sessionId);
    expect(entity.status).toBe("active");
    expect((await store.getTurn(turn.id))?.status).toBe("completed");
  });
  test.each(["explicit", "idle"] as const)(
    "%s archive forgets event caches after publishing the archived event",
    async (mode) => {
      const steps: string[] = [];
      const unsubscribe = hub.subscribeSession(sessionId, (event) => {
        if (event.type === "session.archived") steps.push(event.type);
      });
      const originalForget = SessionEvents.prototype.forget;
      const forget = spyOn(SessionEvents.prototype, "forget").mockImplementation(function (
        this: SessionEvents,
        id,
      ) {
        steps.push("forget");
        originalForget.call(this, id);
      });
      try {
        if (mode === "explicit") {
          await runtime.sessions.archive(sessionId, "test");
        } else {
          runtime.sessionManager.get(sessionId)!.touch(new Date(Date.now() - 3000).toISOString());
          await runtime.sessionManager.save(sessionId);
          await runtime.sessions.sweepIdle();
        }
        expect(steps).toEqual(["session.archived", "forget"]);
        expect(forget).toHaveBeenCalledWith(sessionId);
        expect((await runtime.sessions.events(sessionId)).map((event) => event.type)).toEqual([
          "session.started",
          "session.archived",
        ]);
      } finally {
        forget.mockRestore();
        unsubscribe();
      }
    },
  );
  test("active work cannot be archived and completing work refreshes idle time", async () => {
    await runtime.turns.submit(sessionId, "long");
    await agent.started(1);
    const entity = runtime.sessionManager.get(sessionId)!;
    entity.touch(new Date(Date.now() - 10000).toISOString());
    await runtime.sessionManager.save(sessionId);
    await runtime.sessions.sweepIdle();
    expect(entity.status).toBe("active");
    await agent.finish(0);
    await runtime.turns.waitForIdle(sessionId);
    await runtime.sessions.sweepIdle();
    expect(entity.status).toBe("active");
    expect(Date.now() - Date.parse(entity.lastActiveAt)).toBeLessThan(1000);
  });
});
