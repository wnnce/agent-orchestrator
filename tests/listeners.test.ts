import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createProjectContext, type ContextOptions } from "../src/core/context/index.ts";
import type { ListenerOrigin } from "../src/domain/origin.ts";
import type { EventCause, NewDomainEvent } from "../src/core/events/index.ts";
import {
  defineListener,
  loadListeners,
  MAX_LISTENER_DEPTH,
  pipelineStatusAlerts,
  ProjectListeners,
  toLoadedListener,
  turnFailureAlerts,
  type ListenerSpec,
} from "../src/features/listeners/index.ts";
import type { DomainEventType } from "../src/core/events/index.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { isChild, recordTelemetry, within, type RecordedTelemetry } from "./helpers/telemetry.ts";
import type { PipelineRunStatus } from "../src/domain/pipeline.ts";
import { ArtifactStore } from "../src/platform/artifacts/store.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import { ProjectRuntime } from "../src/application/project/runtime.ts";
import { FakeRuntime } from "../src/agents/runtime.ts";
import { WorkspaceManager } from "../src/platform/workspace/workspace.ts";
import { recordEvents, testEventBus } from "./helpers/events.ts";
import { testContextServices, testProject } from "./helpers/project-context.ts";

const SDK_PATH = path.resolve(import.meta.dir, "../src/sdk/index.ts");
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await Bun.sleep(5);
  expect(condition()).toBe(true);
}

function setup(scope = "demo", servicesOverrides = {}) {
  const bus = testEventBus();
  const services = testContextServices(testProject(), { events: bus, ...servicesOverrides });
  const contexts = { created: 0, disposed: 0, origins: [] as ListenerOrigin[] };
  const logs: string[] = [];
  const registry = new ProjectListeners({
    scope,
    bus,
    logger: new Logger({ sink: (line) => logs.push(line) }),
    createContext: (origin: ListenerOrigin, options: ContextOptions) => {
      contexts.created++;
      contexts.origins.push(origin);
      const scoped = createProjectContext(services, origin, options);
      return {
        context: scoped.context,
        dispose: async () => {
          contexts.disposed++;
          await scoped.dispose();
        },
      };
    },
  });
  cleanups.push(() => registry.stop());
  const add = <const T extends DomainEventType>(spec: ListenerSpec<T>) =>
    registry.add(toLoadedListener(defineListener(spec), `/virtual/${spec.id ?? "listener"}.ts`));
  return { bus, services, registry, contexts, logs, add };
}

function runChanged(
  runId: string,
  status: PipelineRunStatus,
  options: { previous?: PipelineRunStatus; pipelineId?: string; projectId?: string } = {},
): NewDomainEvent {
  return {
    type: "pipeline.run.changed",
    projectId: options.projectId ?? "demo",
    subject: { kind: "pipeline_run", id: runId },
    data: {
      run: {
        runId,
        pipelineId: options.pipelineId ?? "deliver",
        pipelineName: "Deliver",
        title: `Run ${runId}`,
        status,
        currentNodeId: "build",
        createdBy: "api",
        data: {},
        metadata: {},
      },
      ...(options.previous ? { previousStatus: options.previous } : {}),
    },
  };
}

function nodeFinished(runId: string, nodeId: string): NewDomainEvent {
  const { data } = runChanged(runId, "running") as Extract<
    NewDomainEvent,
    { type: "pipeline.run.changed" }
  >;
  return {
    type: "pipeline.node.finished",
    projectId: "demo",
    subject: { kind: "pipeline_run", id: runId },
    data: { run: data.run, nodeId, action: "pipeline_next" },
  };
}

function taskFinished(executionId: string, cause?: EventCause): NewDomainEvent {
  return {
    type: "task.execution.finished",
    projectId: "demo",
    subject: { kind: "task_execution", id: executionId },
    ...(cause ? { cause } : {}),
    data: {
      taskId: "nightly",
      taskName: "Nightly",
      executionId,
      status: "failed",
      durationMs: 1,
    },
  };
}

describe("listener routing", () => {
  test("gets the events its on, where and filter select", async () => {
    const { bus, add, registry } = setup();
    const handled: string[] = [];
    add({
      id: "failed-deliveries",
      name: "Failed deliveries",
      on: "pipeline.run.changed",
      where: { status: "failed", pipelineId: "deliver" },
      filter: (event) => event.data.run.runId !== "ignored",
      handle: (event) => {
        handled.push(event.data.run.runId);
      },
    });
    bus.publish(runChanged("r1", "failed"));
    bus.publish(runChanged("r2", "running"));
    bus.publish(runChanged("r3", "failed", { pipelineId: "other" }));
    bus.publish(runChanged("ignored", "failed"));
    bus.publish(runChanged("r4", "failed", { projectId: "other-project" }));
    await registry.stop();
    expect(handled).toEqual(["r1"]);
  });

  test("a global listener gets every project's events", async () => {
    const { bus, add, registry } = setup("*");
    const projects: string[] = [];
    add({
      name: "All",
      on: "pipeline.run.changed",
      handle: (e) => void projects.push(e.projectId),
    });
    bus.publish(runChanged("r1", "failed", { projectId: "a" }));
    bus.publish(runChanged("r2", "failed", { projectId: "b" }));
    await registry.stop();
    expect(projects).toEqual(["a", "b"]);
  });
});

describe("listener ordering and concurrency", () => {
  test("handles one subject's events in order and different subjects side by side", async () => {
    const { bus, add, registry } = setup();
    const started: string[] = [];
    const gates = new Map<string, ReturnType<typeof deferred>>();
    add({
      name: "Nodes",
      on: "pipeline.node.finished",
      concurrency: 2,
      handle: async (event) => {
        const key = `${event.subject.id}/${event.data.nodeId}`;
        started.push(key);
        const gate = deferred();
        gates.set(key, gate);
        await gate.promise;
      },
    });
    bus.publish(nodeFinished("A", "design"));
    bus.publish(nodeFinished("A", "build"));
    bus.publish(nodeFinished("B", "design"));

    await until(() => started.length === 2);
    expect(started).toEqual(["A/design", "B/design"]);
    gates.get("A/design")!.resolve();
    await until(() => started.length === 3);
    expect(started[2]).toBe("A/build");
    gates.get("B/design")!.resolve();
    gates.get("A/build")!.resolve();
    await registry.stop();
  });

  test("never handles more subjects at once than its concurrency", async () => {
    const { bus, add, registry } = setup();
    const started: string[] = [];
    const gate = deferred();
    add({
      name: "One at a time",
      on: "task.execution.finished",
      concurrency: 1,
      handle: async (event) => {
        started.push(event.subject.id);
        if (event.subject.id === "e1") await gate.promise;
      },
    });
    bus.publish(taskFinished("e1"));
    bus.publish(taskFinished("e2"));
    await until(() => started.length === 1);
    await Bun.sleep(20);
    expect(started).toEqual(["e1"]);
    gate.resolve();
    await registry.stop();
    expect(started).toEqual(["e1", "e2"]);
  });

  test("a waiting state event is replaced by a newer one of the same subject", async () => {
    const { bus, add, registry } = setup();
    const statuses: string[] = [];
    const gate = deferred();
    add({
      name: "Runs",
      on: "pipeline.run.changed",
      handle: async (event) => {
        statuses.push(event.data.run.status);
        if (statuses.length === 1) await gate.promise;
      },
    });
    bus.publish(runChanged("A", "running"));
    await until(() => statuses.length === 1);
    bus.publish(runChanged("A", "waiting_human"));
    bus.publish(runChanged("A", "completed"));
    gate.resolve();
    await registry.stop();
    expect(statuses).toEqual(["running", "completed"]);
  });

  test("drops events beyond what may wait and counts them", async () => {
    const { bus, add, registry, logs } = setup();
    const gate = deferred();
    add({
      id: "slow",
      name: "Slow",
      on: "task.execution.finished",
      concurrency: 1,
      handle: async (event) => {
        if (event.subject.id === "e0") await gate.promise;
      },
    });
    for (let i = 0; i < 106; i++) bus.publish(taskFinished(`e${i}`));
    gate.resolve();
    await registry.stop();
    // e0 was being handled, 100 waited, the last 5 did not fit.
    expect(registry.list()[0]?.stats).toMatchObject({ delivered: 101, dropped: 5 });
    expect(logs.join("\n")).toContain("listener dropped an event");
  });
});

describe("listener failures", () => {
  test("a failing or timed-out handler is counted, and the next event is still handled", async () => {
    const { bus, add, registry, contexts } = setup();
    add({
      id: "flaky",
      name: "Flaky",
      on: "task.execution.finished",
      concurrency: 1,
      timeoutMs: 20,
      handle: async (event) => {
        if (event.subject.id === "hang") await new Promise(() => {});
        if (event.subject.id === "throw") throw new Error("provider down");
      },
    });
    bus.publish(taskFinished("hang"));
    bus.publish(taskFinished("throw"));
    bus.publish(taskFinished("ok"));
    await registry.stop();
    const { stats } = registry.list()[0]!;
    expect(stats).toMatchObject({ delivered: 1, failed: 2 });
    expect(stats.lastError?.message).toBe("provider down");
    expect(contexts.disposed).toBe(contexts.created);
  });
});

describe("listener origin", () => {
  test("acts as the listener: notifications and started work are attributed to it", async () => {
    const started: unknown[] = [];
    const { bus, add, registry, services } = setup("demo", {
      pipelines: {
        getRun: async (runId: string) => {
          throw new Error(`pipeline run not found: ${runId}`);
        },
        listHistory: async () => [],
        listCleanups: async () => [],
        listRuns: async () => [],
        start: async (params: unknown) => {
          started.push(params);
          return { created: true, run: { runId: "run_started" } };
        },
        find: async () => null,
        signal: async () => ({ woken: false }),
        list: async () => [],
      },
    });
    add({
      id: "escalate",
      name: "Escalate",
      on: "task.execution.finished",
      handle: async (_event, ctx) => {
        await ctx.notify({ title: "Task failed", body: "nightly" });
        await ctx.pipelines.start({ pipelineId: "fix", title: "Fix nightly" });
        await ctx.sessions.start({ title: "Look into it", prompt: "why?" });
      },
    });
    const event = bus.publish(taskFinished("e1"));
    await registry.stop();

    expect(services.notified[0]?.[1]).toEqual({ kind: "listener", id: event.id });
    expect(started).toEqual([
      expect.objectContaining({
        createdBy: "listener:escalate",
        metadata: { cause: { listenerId: "escalate", eventId: event.id, depth: 1 } },
      }),
    ]);
    expect(services.startedSessions).toHaveLength(1);
  });

  test("notifying publishes no events, so it cannot start a chain", async () => {
    const { bus, add, registry } = setup();
    const published = recordEvents(bus, "demo");
    add({
      name: "Notify",
      on: "task.execution.finished",
      handle: async (_event, ctx) => {
        await ctx.notify({ title: "t" });
      },
    });
    bus.publish(taskFinished("e1"));
    await registry.stop();
    expect(published).toHaveLength(1);
  });

  test("events caused by too many listeners in a row are skipped", async () => {
    const { bus, add, registry, contexts } = setup();
    add({ id: "chain", name: "Chain", on: "task.execution.finished", handle: () => {} });
    const deep = { listenerId: "other", eventId: "evt_x", depth: MAX_LISTENER_DEPTH - 1 };
    const tooDeep = { ...deep, depth: MAX_LISTENER_DEPTH };
    bus.publish(taskFinished("e1", deep));
    bus.publish(taskFinished("e2", tooDeep));
    await registry.stop();
    expect(contexts.origins.map((origin) => origin.depth)).toEqual([MAX_LISTENER_DEPTH]);
    expect(registry.list()[0]?.stats).toMatchObject({ delivered: 1, skipped: 1 });
  });
});

describe("custom events", () => {
  test("a project's custom events reach its listeners, in order per subject", async () => {
    const { bus, add, registry, services } = setup();
    const received: Array<{ subject: string; data: unknown }> = [];
    add({
      name: "Issue ready",
      on: "x.github.issue_ready",
      handle: (event) => {
        received.push({ subject: event.subject.id, data: event.data });
      },
    });
    const hook = createProjectContext(
      services,
      { kind: "hook", hookId: "github" },
      { signal: new AbortController().signal },
    );
    const published = recordEvents(bus, "demo", ["x.github.issue_ready"]);
    hook.context.events.publish("x.github.issue_ready", { number: 7 }, { id: "issue-7" });
    hook.context.events.publish(
      "x.github.issue_ready",
      { number: 7, again: true },
      { id: "issue-7" },
    );
    await registry.stop();

    expect(received).toEqual([
      { subject: "issue-7", data: { number: 7 } },
      { subject: "issue-7", data: { number: 7, again: true } },
    ]);
    expect(published[0]).toMatchObject({
      projectId: "demo",
      subject: { kind: "custom", id: "issue-7" },
    });
    expect(published[0]?.cause).toBeUndefined();
  });

  test("a listener's custom events carry it as their cause", async () => {
    const { bus, add, registry } = setup();
    const causes: unknown[] = [];
    add({
      id: "relay",
      name: "Relay",
      on: "task.execution.finished",
      handle: (event, ctx) => ctx.events.publish("x.task.failed", { taskId: event.data.taskId }),
    });
    add({
      id: "sink",
      name: "Sink",
      on: "x.task.failed",
      handle: (event) => void causes.push(event.cause),
    });
    const trigger = bus.publish(taskFinished("e1"));
    await until(() => causes.length === 1);
    await registry.stop();
    expect(causes).toEqual([{ listenerId: "relay", eventId: trigger.id, depth: 1 }]);
  });

  test("only x.* types can be published", () => {
    const { services } = setup();
    const { context } = createProjectContext(
      services,
      { kind: "hook", hookId: "github" },
      { signal: new AbortController().signal },
    );
    expect(() => context.events.publish("turn.finished" as never, {})).toThrow(
      'invalid custom event type "turn.finished"',
    );
  });
});

describe("listener lifecycle", () => {
  test("stop waits for the handling already queued", async () => {
    const { bus, add, registry } = setup();
    const handled: string[] = [];
    add({
      name: "Slow",
      on: "task.execution.finished",
      concurrency: 1,
      handle: async (event) => {
        await Bun.sleep(15);
        handled.push(event.subject.id);
      },
    });
    bus.publish(taskFinished("e1"));
    bus.publish(taskFinished("e2"));
    await registry.stop();
    expect(handled).toEqual(["e1", "e2"]);
    bus.publish(taskFinished("e3"));
    await Bun.sleep(30);
    expect(handled).toEqual(["e1", "e2"]);
  });

  test("keeps pending deliveries in subject order and switches filters and handlers on reload", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ao-listener-reload-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const { bus, add, registry } = setup();
    const observed = recordEvents(bus, "demo", ["x.listener.handled"]);
    const gate = deferred();
    const started = deferred();
    add({
      id: "status",
      name: "Old",
      on: "pipeline.run.changed",
      where: { status: "running" },
      handle: async (_event, ctx) => {
        started.resolve();
        await gate.promise;
        ctx.events.publish("x.listener.handled", { version: "old" });
      },
    });
    const file = path.join(dir, "status.ts");
    try {
      bus.publish(runChanged("r1", "running"));
      await started.promise;
      bus.publish(runChanged("r1", "running"));
      await writeFile(
        file,
        `import { defineListener } from ${JSON.stringify(SDK_PATH)};
        export default defineListener({
          name: "New",
          on: "pipeline.run.changed",
          where: { status: "waiting" },
          filter: (event) => event.data.run.runId !== "excluded",
          handle: (_event, ctx) => ctx.events.publish("x.listener.handled", { version: "new" }),
        });`,
      );
      expect(await registry.load(dir)).toBe(1);
      expect(await registry.load(dir)).toBe(1);
      expect(registry.list()).toMatchObject([{ name: "New", where: { status: "waiting" } }]);

      bus.publish(runChanged("r1", "running"));
      bus.publish(runChanged("excluded", "waiting"));
      bus.publish(runChanged("r1", "waiting"));
      expect(observed).toEqual([]);

      gate.resolve();
      await until(() => registry.list()[0]?.stats.delivered === 3);
      expect(observed.map((event) => event.data)).toEqual([
        { version: "old" },
        { version: "old" },
        { version: "new" },
      ]);

      await rm(file);
      expect(await registry.load(dir)).toBe(0);
      expect(registry.list()).toEqual([]);
      bus.publish(runChanged("r1", "waiting"));
      await registry.stop();
      expect(observed).toHaveLength(3);
    } finally {
      gate.resolve();
      await registry.stop();
    }
  });

  test("lists what each listener reacts to and how it has done", async () => {
    const { bus, add, registry } = setup();
    add({
      id: "alerts",
      name: "Alerts",
      description: "Failed runs",
      on: ["pipeline.run.changed", "task.execution.finished"],
      where: { status: "failed" },
      handle: () => {},
    });
    bus.publish(runChanged("r1", "failed"));
    await registry.stop();
    expect(registry.list()).toEqual([
      {
        id: "alerts",
        name: "Alerts",
        description: "Failed runs",
        on: ["pipeline.run.changed", "task.execution.finished"],
        where: { status: "failed" },
        stats: expect.objectContaining({ delivered: 1, failed: 0, dropped: 0, skipped: 0 }),
      },
    ]);
  });
});

describe("listener tracing", () => {
  let telemetry: RecordedTelemetry | undefined;
  afterEach(async () => {
    await telemetry?.shutdown();
    telemetry = undefined;
  });

  test("each handling continues the trace of whatever published the event", async () => {
    telemetry = recordTelemetry();
    const { bus, add, registry } = setup();
    add({ id: "traced", name: "Traced", on: "task.execution.finished", handle: () => {} });
    add({
      id: "broken",
      name: "Broken",
      on: "task.execution.finished",
      handle: () => {
        throw new Error("no luck");
      },
    });
    await within("publish", async () => bus.publish(taskFinished("e1")));
    await registry.stop();

    const [publish] = telemetry.spans("publish");
    const [traced] = telemetry.spans("listener traced");
    expect(isChild(traced!, publish!)).toBe(true);
    expect(traced!.attributes).toMatchObject({
      "origin.kind": "listener",
      "listener.id": "traced",
      "event.type": "task.execution.finished",
      outcome: "ok",
    });
    const [broken] = telemetry.spans("listener broken");
    expect(broken!.attributes).toMatchObject({ outcome: "error", "error.type": "Error" });
    expect(broken!.status.code).toBe(2);
  });
});

describe("listener presets", () => {
  test("pipelineStatusAlerts notifies once when a run enters a listed status", async () => {
    const { bus, registry, services } = setup("demo", { publicUrl: "https://agents.example.com" });
    registry.add(
      toLoadedListener(pipelineStatusAlerts({ statuses: ["failed"] }), "/virtual/alerts.ts"),
    );
    bus.publish(runChanged("r1", "running", { previous: "queued" }));
    bus.publish(runChanged("r1", "failed", { previous: "running" }));
    bus.publish(runChanged("r1", "failed", { previous: "failed" }));
    await registry.stop();
    expect(services.notified).toHaveLength(1);
    expect(services.notified[0]?.[3]).toEqual({
      title: "Deliver 流水线失败：Run r1",
      level: "error",
      fields: [
        { label: "节点", value: "build" },
        { label: "状态", value: "失败" },
      ],
      body: undefined,
      links: [
        {
          label: "查看运行",
          url: "https://agents.example.com/demo/pipelines/deliver/runs/r1",
        },
      ],
      metadata: { pipelineId: "deliver", runId: "r1", nodeId: "build", status: "failed" },
    });
  });

  test("pipelineStatusAlerts links the run's external item and gives each status its level", async () => {
    const { bus, registry, services } = setup();
    registry.add(
      toLoadedListener(
        pipelineStatusAlerts({ statuses: ["waiting_human", "completed"] }),
        "/virtual/alerts.ts",
      ),
    );
    const waiting = runChanged("r1", "waiting_human", { previous: "running" }) as Extract<
      NewDomainEvent,
      { type: "pipeline.run.changed" }
    >;
    bus.publish({
      ...waiting,
      data: {
        ...waiting.data,
        run: {
          ...waiting.data.run,
          statusSummary: "请确认发布",
          externalKey: "PROJ-12",
          externalUrl: "https://jira.example.com/PROJ-12",
        },
      },
    });
    bus.publish(runChanged("r1", "completed", { previous: "waiting_human" }));
    await registry.stop();

    expect(services.notified.map((args) => args[3])).toMatchObject([
      {
        title: "Deliver 流水线等待人工处理：Run r1",
        level: "warning",
        body: "请确认发布",
        links: [{ label: "PROJ-12", url: "https://jira.example.com/PROJ-12" }],
      },
      { title: "Deliver 流水线完成：Run r1", level: "success", links: [] },
    ]);
  });

  test("turnFailureAlerts notifies about failed turns only, with the reason", async () => {
    const { bus, registry, services } = setup("demo", { publicUrl: "https://agents.example.com/" });
    registry.add(toLoadedListener(turnFailureAlerts(), "/virtual/turns.ts"));
    for (const status of ["completed", "failed"] as const) {
      bus.publish({
        type: "turn.finished",
        projectId: "demo",
        subject: { kind: "turn", id: `turn_${status}` },
        data: {
          session: { sessionId: "ses_1", source: "api", status: "active" },
          turnId: `turn_${status}`,
          status,
          ...(status === "failed" ? { error: "Not logged in" } : {}),
        },
      });
    }
    await registry.stop();
    expect(services.notified).toHaveLength(1);
    expect(services.notified[0]?.[3]).toMatchObject({
      title: "会话执行失败：ses_1",
      level: "error",
      fields: [{ label: "来源", value: "api" }],
      body: "Not logged in",
      links: [{ label: "查看会话", url: "https://agents.example.com/demo/sessions/ses_1" }],
    });
  });
});

describe("listener loading", () => {
  test("loads listener files, skipping helpers, tests, invalid ones and duplicate ids", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "listeners-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const sdk = JSON.stringify(SDK_PATH);
    const listener = (body: string) =>
      `import { defineListener } from ${sdk};\nexport default defineListener(${body});\n`;
    await writeFile(
      path.join(dir, "alerts.ts"),
      listener(`{ name: "Alerts", on: "turn.finished", handle() {} }`),
    );
    await writeFile(
      path.join(dir, "b-named.ts"),
      listener(`{ id: "named", name: "Named", on: ["session.created"], handle() {} }`),
    );
    await writeFile(
      path.join(dir, "c-duplicate.ts"),
      listener(`{ id: "named", name: "Again", on: "session.created", handle() {} }`),
    );
    await writeFile(
      path.join(dir, "d-unknown-type.ts"),
      listener(`{ name: "Bad", on: "nope" as never, handle() {} }`),
    );
    await writeFile(path.join(dir, "e-plain.ts"), `export default { name: "Plain" };\n`);
    await writeFile(
      path.join(dir, "f-custom.ts"),
      listener(`{ name: "Custom", on: "x.deploy.finished", handle() {} }`),
    );
    await writeFile(
      path.join(dir, "g-not-custom.ts"),
      listener(`{ name: "Not custom", on: "y.deploy" as never, handle() {} }`),
    );
    await writeFile(
      path.join(dir, "_helper.ts"),
      listener(`{ name: "Helper", on: "turn.finished", handle() {} }`),
    );
    await writeFile(
      path.join(dir, "alerts.test.ts"),
      listener(`{ name: "Test", on: "turn.finished", handle() {} }`),
    );
    await mkdir(path.join(dir, "nested"));

    const logs: string[] = [];
    const loaded = await loadListeners(dir, new Logger({ sink: (line) => logs.push(line) }));
    expect(loaded.map((l) => [l.id, l.types])).toEqual([
      ["alerts", ["turn.finished"]],
      ["named", ["session.created"]],
      ["f-custom", ["x.deploy.finished"]],
    ]);
    const output = logs.join("\n");
    expect(output).toContain("duplicate listener skipped");
    expect(output).toContain("d-unknown-type.ts");
    expect(output).toContain("g-not-custom.ts");
    expect(output).toContain("expected a default export created with defineListener");
  });

  test("a missing directory has no listeners", async () => {
    expect(await loadListeners("/nonexistent/listeners", new Logger({ sink: () => {} }))).toEqual(
      [],
    );
  });
});

describe("listeners in a project", () => {
  test("load from the project's listeners/ and leave their cause on what they start", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "project-listeners-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const projectDir = path.join(root, "project");
    await mkdir(path.join(projectDir, "listeners"), { recursive: true });
    await writeFile(
      path.join(projectDir, "listeners", "follow-up.ts"),
      `import { defineListener } from ${JSON.stringify(SDK_PATH)};
export default defineListener({
  name: "Follow up",
  on: "session.created",
  where: { source: "api" },
  async handle(event, ctx) {
    await ctx.sessions.start({ title: "Follow-up", prompt: "summarize " + event.data.session.sessionId });
  },
});
`,
    );
    const store = new MemoryStore();
    const bus = testEventBus();
    const published = recordEvents(bus, "demo");
    const runtime = new ProjectRuntime({
      eventBus: bus,
      project: {
        ...testProject(),
        projectDir,
        runtime: { type: "fake" },
      },
      store,
      agentRuntime: new FakeRuntime(),
      workspaces: new WorkspaceManager(path.join(root, "workspaces")),
      artifacts: new ArtifactStore(path.join(root, "artifacts"), store),
      logger: new Logger({ sink: () => {} }),
    });
    await runtime.start();
    try {
      expect(runtime.listeners.list().map((l) => l.id)).toEqual(["follow-up"]);
      await runtime.sessions.create();
      await until(() => published.some((e) => e.type === "turn.finished"));
    } finally {
      await runtime.stop();
    }

    const trigger = published.find((e) => e.type === "session.created" && !e.cause)!;
    const cause = { listenerId: "follow-up", eventId: trigger.id, depth: 1 };
    const caused = published.filter((e) => e.cause);
    expect(caused.map((e) => e.type)).toEqual(["session.created", "turn.finished"]);
    for (const event of caused) expect(event.cause).toEqual(cause);
    expect(runtime.listeners.list()[0]?.stats).toMatchObject({ delivered: 1, failed: 0 });
  });
});
