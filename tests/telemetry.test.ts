import { afterEach, describe, expect, test } from "bun:test";
import { EMPTY_PROJECT_DIR } from "./helpers/project.ts";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ExportResultCode } from "@opentelemetry/core";
import { SimpleSpanProcessor, type SpanExporter } from "@opentelemetry/sdk-trace";
import { z } from "zod";
import { execute } from "../src/core/context/index.ts";
import { defineTool } from "../src/core/tools/index.ts";
import { ScheduledJobs } from "../src/core/session/scheduled-jobs.ts";
import { ArtifactStore } from "../src/platform/artifacts/store.ts";
import type { ProjectConfig } from "../src/domain/types.ts";
import type { Gateway } from "../src/interfaces/gateway/server.ts";
import { createGateway } from "./helpers/gateway.ts";
import { HttpClient, HttpError } from "../src/platform/http/client.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { setupTelemetry, type TelemetryHandle } from "../src/platform/observability/setup.ts";
import {
  activeTraceIds,
  background,
  currentTrace,
  measure,
} from "../src/platform/observability/telemetry.ts";
import { NotificationHub, NotificationOutbox } from "../src/platform/notifications/index.ts";
import { describeSql } from "../src/platform/persistence/postgres/traced-pool.ts";
import { MemoryStore, newSessionRoute, traceStore } from "../src/platform/persistence/store.ts";
import { ProjectManager } from "../src/application/project/manager.ts";
import { ProjectRuntime } from "../src/application/project/runtime.ts";
import {
  FakeRuntime,
  type RuntimeContext,
  type RuntimeEvent,
  type RuntimeTurn,
} from "../src/agents/runtime.ts";
import { TaskEngine } from "../src/features/tasks/engine.ts";
import type { TaskDefinition } from "../src/features/tasks/types.ts";
import { WorkspaceManager } from "../src/platform/workspace/workspace.ts";
import { testEventBus } from "./helpers/events.ts";
import { testConfig } from "./helpers/config.ts";
import { isChild, recordTelemetry, within, type RecordedTelemetry } from "./helpers/telemetry.ts";

const PIPELINE_SDK_PATH = path.resolve(import.meta.dir, "../src/sdk/index.ts");

let telemetry: RecordedTelemetry | undefined;
let handle: TelemetryHandle | undefined;
const cleanups: Array<() => Promise<void>> = [];

function record(): RecordedTelemetry {
  telemetry = recordTelemetry();
  return telemetry;
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  await telemetry?.shutdown();
  telemetry = undefined;
  await handle?.shutdown();
  handle = undefined;
});

function only(name: string | RegExp) {
  const matches = telemetry!.spans(name);
  expect(matches.map((span) => span.name)).toHaveLength(1);
  return matches[0]!;
}

async function waitFor<T>(check: () => Promise<T | undefined> | T | undefined): Promise<T> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value !== undefined) return value;
    await Bun.sleep(10);
  }
  throw new Error("waitFor timed out");
}

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const echoTool = defineTool({
  name: "echo",
  description: "Echo",
  input: z.object({ fail: z.boolean().default(false) }),
  async run(input) {
    if (input.fail) throw new Error("echo failed");
    return { ok: true };
  },
});

describe("telemetry setup", () => {
  test("everything is a no-op until telemetry is enabled", async () => {
    handle = setupTelemetry(undefined);
    const lines: string[] = [];
    const logger = new Logger({ sink: (line) => lines.push(line) });

    const value = await within("work", () => {
      logger.info("inside");
      return { traceIds: activeTraceIds(), trace: currentTrace() };
    });

    expect(value).toEqual({ traceIds: undefined, trace: undefined });
    expect(JSON.parse(lines[0]!)).not.toHaveProperty("traceId");
  });

  test("spans name the service and its version", async () => {
    const { spans } = record();
    await within("work", () => undefined);

    const { version } = (await Bun.file(path.join(import.meta.dir, "../package.json")).json()) as {
      version: string;
    };
    expect(spans("work")[0]!.resource.attributes).toMatchObject({
      "service.name": "agent-orchestrator",
      "service.version": version,
    });
  });

  test("reads the tracing section of the service config", () => {
    expect(testConfig({ tracing: { enabled: true, sampleRate: 0.25 } }).tracing).toEqual({
      enabled: true,
      headers: {},
      sampleRate: 0.25,
    });
    expect(testConfig({ server: { port: 7071 } }).tracing).toEqual({
      enabled: false,
      headers: {},
      sampleRate: 1,
    });
  });

  test("failed exports are logged and do not stop shutdown", async () => {
    const lines: string[] = [];
    const logger = new Logger({ sink: (line) => lines.push(line) });
    const rejecting: SpanExporter = {
      export: (_spans, done) =>
        done({ code: ExportResultCode.FAILED, error: new Error("collector said no") }),
      shutdown: async () => {
        throw new Error("final flush failed");
      },
    };
    const failing = setupTelemetry(
      { enabled: true, headers: {}, sampleRate: 1 },
      { logger, spanProcessor: new SimpleSpanProcessor({ exporter: rejecting }) },
    );

    await within("work", () => {});
    await failing.shutdown();

    const entries = lines.map((line) => JSON.parse(line));
    expect(entries.some((e) => e.level === "error" && e.message.startsWith("opentelemetry:"))).toBe(
      true,
    );
    expect(entries.at(-1)).toMatchObject({
      level: "warn",
      message: "tracing shutdown could not export the remaining spans",
    });
  });
});

describe("operations", () => {
  test("an operation's outcome tells a failure from a timeout and a cancellation", async () => {
    record();
    const fail = (name: string, error: Error) =>
      measure({ name, category: "internal" }, () => {
        throw error;
      }).catch(() => {});

    await within("fine", () => {});
    await fail("broken", new TypeError("bad input"));
    await fail("slow", new DOMException("too slow", "TimeoutError"));
    await fail("stopped", new DOMException("stopped", "AbortError"));
    await measure({ name: "reported", category: "internal" }, (scope) =>
      scope.fail(new Error("not found")),
    );

    expect(only("fine").attributes.outcome).toBe("ok");
    expect(only("broken").attributes).toMatchObject({
      outcome: "error",
      "error.type": "TypeError",
    });
    expect(only("broken").status.code).toBe(2);
    expect(only("slow").attributes.outcome).toBe("timeout");
    expect(only("slow").status.code).toBe(2);
    // Being cancelled is not a failure of the operation.
    expect(only("stopped").attributes.outcome).toBe("aborted");
    expect(only("stopped").status.code).toBe(0);
    expect(only("reported").attributes.outcome).toBe("error");
  });

  test("work started later belongs to the span it names, or links to it", async () => {
    record();
    const ref = await within("cause", () => currentTrace());

    await background(() =>
      measure({ name: "child", category: "internal" }, () => {}, { parent: ref }),
    );
    await measure({ name: "linked", category: "internal" }, () => {}, {
      parent: null,
      links: [ref, undefined, "not-a-traceparent"],
    });

    const cause = only("cause");
    expect(isChild(only("child"), cause)).toBe(true);
    const linked = only("linked");
    expect(linked.parentSpanContext).toBeUndefined();
    expect(linked.links.map((link) => link.context.spanId)).toEqual([cause.spanContext().spanId]);
  });

  test("an operation that only counts within a trace is not recorded outside one", async () => {
    record();
    const outside = await background(() =>
      measure({ name: "poll", category: "db.query" }, () => "ran", { onlyInTrace: true }),
    );
    await within("turn", () =>
      measure({ name: "query", category: "db.query" }, () => {}, { onlyInTrace: true }),
    );

    expect(outside).toBe("ran");
    expect(telemetry!.spans("poll")).toEqual([]);
    expect(isChild(only("query"), only("turn"))).toBe(true);
  });
});

describe("logs and spans", () => {
  test("log lines inside a span carry its trace and span IDs", async () => {
    record();
    const lines: string[] = [];
    const logger = new Logger({ sink: (line) => lines.push(line) });

    await within("work", () => logger.info("inside"));
    logger.info("outside");

    const span = only("work");
    expect(JSON.parse(lines[0]!)).toMatchObject({
      traceId: span.spanContext().traceId,
      spanId: span.spanContext().spanId,
    });
    expect(JSON.parse(lines[1]!)).not.toHaveProperty("traceId");
  });

  test("warnings and errors become events of the span without their fields", async () => {
    record();
    const logger = new Logger({ sink: () => {} });

    await within("work", () => {
      logger.info("progress");
      logger.warn("retrying", { customer: "acme" });
      logger.error("gave up", { error: new RangeError("too many"), token: "secret" });
    });

    const span = only("work");
    expect(span.events.map((event) => event.attributes)).toEqual([
      { "log.severity": "warn", "log.message": "retrying" },
      { "log.severity": "error", "log.message": "gave up", "error.type": "RangeError" },
    ]);
    // Logging an error is not the operation failing.
    expect(span.status.code).toBe(0);
  });
});

describe("executions", () => {
  test("an origin names the span, and the outcome tells why it ended", async () => {
    record();
    const origin = { kind: "task", taskId: "nightly", taskKey: "p:nightly", executionId: "x1" };

    await execute({ ...origin, kind: "task" }, { projectId: "p" }, async () => {});
    await execute({ ...origin, kind: "task" }, { projectId: "p" }, async (execution) =>
      execution.fail(new Error("reported failure")),
    );
    await execute(
      { ...origin, kind: "task" },
      { projectId: "p", timeoutMs: 10 },
      ({ signal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    ).catch(() => {});
    const controller = new AbortController();
    const cancelled = execute(
      { ...origin, kind: "task" },
      { projectId: "p", signal: controller.signal },
      ({ signal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    ).catch(() => {});
    controller.abort(new Error("runtime gave up"));
    await cancelled;

    const spans = telemetry!.spans("task nightly");
    expect(spans.map((span) => span.attributes.outcome)).toEqual([
      "ok",
      "error",
      "timeout",
      "aborted",
    ]);
    expect(spans[0]!.attributes).toMatchObject({
      "project.id": "p",
      "origin.kind": "task",
      "task.id": "nightly",
      "task.execution_id": "x1",
    });
  });

  test("each queued task continues the trace that dispatched it", async () => {
    record();
    const engine = new TaskEngine(undefined, new Logger({ sink: () => {} }), {
      maxConcurrency: 1,
    });
    let releaseFirst: () => void = () => {};
    const firstBlocked = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    engine.setExecutor(async (task, stateBefore) => {
      if (task.taskId === "first") await firstBlocked;
      return { success: task.taskId === "first", durationMs: 0, stateBefore, stateAfter: {} };
    });
    const task = (taskId: string): TaskDefinition => ({
      taskKey: `p:${taskId}`,
      projectId: "p",
      taskId,
      name: taskId,
      cron: "* * * * *",
      enabled: true,
      promptTemplate: "",
      type: "agent",
      filePath: `${taskId}.yaml`,
    });

    await within("cron tick", () => engine.dispatch(task("first")));
    await within("api request", () => engine.dispatch(task("second")));
    releaseFirst();
    await engine.drain();

    expect(isChild(only("task first"), only("cron tick"))).toBe(true);
    const second = only("task second");
    expect(isChild(second, only("api request"))).toBe(true);
    expect(second.attributes).toMatchObject({ outcome: "error", "task.type": "agent" });
  });

  test("a task that runs past its timeout ends as timed out", async () => {
    record();
    const engine = new TaskEngine(undefined, new Logger({ sink: () => {} }));
    engine.setExecutor(async (_task, stateBefore, context) => {
      await new Promise((resolve) => context!.signal!.addEventListener("abort", resolve));
      return { success: true, durationMs: 0, stateBefore, stateAfter: {} };
    });
    engine.dispatch({
      taskKey: "p:slow",
      projectId: "p",
      taskId: "slow",
      name: "slow",
      cron: "* * * * *",
      enabled: true,
      promptTemplate: "",
      type: "ts",
      filePath: "slow.ts",
      timeoutMs: 10,
    });
    await engine.drain();

    expect(only("task slow").attributes.outcome).toBe("timeout");
  });
});

describe("HTTP tracing", () => {
  function createLoggedGateway(lines: string[]): Gateway {
    const config = testConfig({
      server: { port: 7070, host: "127.0.0.1" },
      storage: {
        dataDir: "/tmp/tracing-gateway-data",
        artifactDir: "/tmp/tracing-gateway-artifacts",
        projectsDir: "/tmp/tracing-gateway-projects",
      },
      auth: { allowUnauthenticated: true },
      router: { baseUrl: "http://localhost:8317/v1" },
      logging: { level: "info" },
      channels: { feishu: { enabled: false } },
    });
    const store = new MemoryStore();
    const logger = new Logger({ sink: (line) => lines.push(line) });
    return createGateway(config, store, new ProjectManager([], store, config, logger), logger);
  }

  test("continues the caller's trace and names the span after the route", async () => {
    record();
    const lines: string[] = [];
    const gateway = createLoggedGateway(lines);
    const callerTraceId = "4bf92f3577b34da6a3ce929d0e0e4736";

    const res = await gateway.handle(
      new Request("http://localhost/api/v1/sessions/ses_missing?verbose=1", {
        headers: { traceparent: `00-${callerTraceId}-00f067aa0ba902b7-01` },
      }),
    );

    expect(res.status).toBe(404);
    const span = only("GET /api/v1/sessions/:sessionId");
    expect(span.spanContext().traceId).toBe(callerTraceId);
    expect(span.parentSpanContext?.spanId).toBe("00f067aa0ba902b7");
    expect(span.attributes).toMatchObject({
      "http.route": "/api/v1/sessions/:sessionId",
      "url.path": "/api/v1/sessions/ses_missing",
      "http.response.status_code": 404,
      outcome: "ok",
    });
    expect(res.headers.get("x-trace-id")).toBe(callerTraceId);
    const requestLog = lines
      .map((line) => JSON.parse(line))
      .find((entry) => entry.message === "gateway request completed");
    expect(requestLog.traceId).toBe(callerTraceId);
  });

  test("leaves health checks and other non-API paths untraced", async () => {
    record();
    const gateway = createLoggedGateway([]);

    await gateway.handle(new Request("http://localhost/healthz"));

    expect(telemetry!.exporter.getFinishedSpans()).toEqual([]);
  });

  test("an outbound request names the server, never the path, and carries the trace", async () => {
    record();
    const sent: Array<{ url: string; headers: Headers }> = [];
    const http = new HttpClient({
      transport: async (url, init) => {
        sent.push({ url, headers: new Headers(init.headers) });
        return url.includes("missing")
          ? new Response("no such chat", { status: 404 })
          : Response.json({ ok: true });
      },
    });

    await within("work", async () => {
      await http.json("https://api.telegram.example:8443/bot42:secret/sendMessage?x=1", {
        operation: "telegram.sendMessage",
        method: "POST",
      });
      await expect(
        http.json("https://api.example.com/missing", { operation: "lookup" }),
      ).rejects.toBeInstanceOf(HttpError);
    });
    // Outside a trace a request is sent, but not recorded.
    await background(() => http.request("https://api.example.com/poll"));

    const work = only("work");
    const call = only("telegram.sendMessage");
    expect(isChild(call, work)).toBe(true);
    expect(call.attributes).toEqual({
      "http.request.method": "POST",
      "server.address": "api.telegram.example",
      "server.port": 8443,
      "http.response.status_code": 200,
      outcome: "ok",
    });
    expect(JSON.stringify(call.attributes)).not.toContain("secret");
    expect(sent[0]!.headers.get("traceparent")).toContain(call.spanContext().spanId);
    expect(only("lookup").attributes).toMatchObject({
      outcome: "error",
      "error.type": "HttpError",
      "http.response.status_code": 404,
    });
    expect(sent).toHaveLength(3);
    expect(telemetry!.spans(/HTTP|poll/)).toEqual([]);
  });

  test("an outbound request times out after its timeout", async () => {
    record();
    const http = new HttpClient({
      transport: (_url, init) =>
        new Promise((_, reject) =>
          init.signal!.addEventListener("abort", () => reject(init.signal!.reason)),
        ),
    });

    await within("work", () =>
      expect(http.request("https://slow.example.com/", { timeoutMs: 10 })).rejects.toThrow(),
    );

    expect(only("HTTP GET").attributes.outcome).toBe("timeout");
  });
});

describe("store tracing", () => {
  test("store operations are measured within a trace, sub-stores under their prefix", async () => {
    record();
    const store = traceStore(new MemoryStore());
    const route = newSessionRoute("p");

    await store.createSession(route);
    await within("turn", async () => {
      await store.getSession(route.sessionId);
      await store.pipelines.getRun("run_missing");
    });

    expect(telemetry!.spans("store.createSession")).toEqual([]);
    const turn = only("turn");
    expect(isChild(only("store.getSession"), turn)).toBe(true);
    expect(isChild(only("store.pipelines.getRun"), turn)).toBe(true);
  });

  test("a SQL statement is named after its verb and first table", () => {
    expect(describeSql('select "id" from "sessions" where "session_id" = $1').name).toBe(
      "SELECT sessions",
    );
    expect(describeSql('insert into "events" ("a") values ($1)')).toEqual({
      name: "INSERT events",
      operation: "INSERT",
      table: "events",
    });
    expect(describeSql('update "turns" set "status" = $1').name).toBe("UPDATE turns");
    expect(describeSql("begin").name).toBe("BEGIN");
  });
});

describe("queued and scheduled work", () => {
  test("a notification is delivered in the trace of whoever sent it", async () => {
    record();
    const outbox = new NotificationOutbox(
      new MemoryStore(),
      new NotificationHub(new Logger({ sink: () => {} })),
      new Logger({ sink: () => {} }),
    );

    await within("task", () =>
      outbox.queue("p", undefined, [{ name: "ops", type: "log" }], { title: "t", text: "x" }),
    );
    await outbox.drain();

    const delivery = only("notification.deliver");
    expect(isChild(delivery, only("task"))).toBe(true);
    expect(delivery.attributes).toMatchObject({ "project.id": "p", "notification.targets": 1 });
  });

  test("a scheduled wake-up is a trace of its own, linked to what scheduled it", async () => {
    record();
    const store = new MemoryStore();
    const session = await store.createSession(newSessionRoute("p"));
    const submitted: Array<string | undefined> = [];
    const jobs = new ScheduledJobs({
      projectId: "p",
      store,
      logger: new Logger({ sink: () => {} }),
      turns: {
        submit: async () => {
          submitted.push(currentTrace());
          return { id: "turn_1", sessionId: session.sessionId } as never;
        },
        waitForIdle: async () => {},
      },
    });

    const job = await within("scheduling turn", () =>
      jobs.schedule(session.sessionId, undefined, { name: "later", delayMinutes: 0, prompt: "go" }),
    );
    expect((await store.listScheduledJobs({ sessionId: session.sessionId }))[0]?.traceparent).toBe(
      job.traceparent,
    );
    await background(() => jobs.poll(new Date(Date.now() + 1_000)));

    const wake = only("scheduled_job");
    expect(wake.parentSpanContext).toBeUndefined();
    expect(wake.links.map((link) => link.context.spanId)).toEqual([
      only("scheduling turn").spanContext().spanId,
    ]);
    expect(wake.attributes).toMatchObject({ "scheduled_job.name": "later" });
    // The turn it submits belongs to the wake-up.
    expect(submitted[0]).toContain(wake.spanContext().spanId);
  });
});

/** Emits each turn's events from outside any trace, as a runtime's own I/O callbacks do. */
class ToolCallingRuntime extends FakeRuntime {
  private gate = Promise.resolve();
  private openGate: () => void = () => {};

  /** Makes the next turns wait until `release()`. */
  hold(): void {
    this.gate = new Promise((resolve) => {
      this.openGate = resolve;
    });
  }

  release(): void {
    this.openGate();
  }

  override async startTurn(
    context: RuntimeContext,
    sessionId: string,
    turnId: string,
  ): Promise<RuntimeTurn> {
    const runtimeTurnId = `rt_${turnId}`;
    const gate = this.gate;
    const emit = (type: string, payload: unknown) =>
      context.onEvent({ type, sessionId, turnId: runtimeTurnId, payload } as RuntimeEvent);
    setTimeout(() =>
      background(async () => {
        await gate;
        await emit("agent.message.delta", { delta: "Working" });
        // An orchestrator tool: measured where it runs, not a second time from the events.
        await emit("tool.call.started", { itemId: "tool-1", toolName: "echo", args: {} });
        await context.tools!.call("echo", {}, { callId: "tool-1" });
        await emit("tool.called", {
          itemId: "tool-1",
          toolName: "echo",
          args: {},
          status: "success",
        });
        await context.tools!.call("echo", { fail: true }, { callId: "tool-2" });
        // A tool of the runtime's own.
        await emit("tool.call.started", { itemId: "tool-3", toolName: "read_file", args: {} });
        await emit("tool.called", {
          itemId: "tool-3",
          toolName: "read_file",
          args: {},
          status: "success",
        });
        await emit("command.started", { itemId: "cmd-1", command: "curl -H 'token: x'" });
        await emit("command.completed", {
          itemId: "cmd-1",
          command: "curl -H 'token: x'",
          exitCode: 7,
          output: "",
        });
        await emit("turn.completed", {
          usage: {
            model: "gpt-test",
            inputTokens: 100,
            cacheReadTokens: 20,
            cacheWriteTokens: 5,
            outputTokens: 40,
            reasoningTokens: 0,
            totalTokens: 165,
          },
        });
      }),
    );
    return { id: runtimeTurnId };
  }
}

describe("agent turn tracing", () => {
  async function createRuntime(): Promise<{
    runtime: ProjectRuntime;
    agent: ToolCallingRuntime;
    sessionId: string;
  }> {
    const root = await tempDir("ao-tracing-turn-");
    const store = new MemoryStore();
    const logger = new Logger({ sink: () => {} });
    const agent = new ToolCallingRuntime();
    const project: ProjectConfig = {
      id: "traced",
      projectDir: EMPTY_PROJECT_DIR,
      displayName: "Traced",
      description: "test",
      runtime: { type: "fake", model: "gpt-test" },
    };
    const runtime = new ProjectRuntime({
      eventBus: testEventBus(),
      project,
      store,
      agentRuntime: agent,
      workspaces: new WorkspaceManager(path.join(root, "workspaces")),
      artifacts: new ArtifactStore(path.join(root, "artifacts"), store),
      logger,
      tools: [echoTool],
    });
    cleanups.push(() => runtime.stop());
    const sessionId = (await runtime.sessions.create()).sessionId;
    return { runtime, agent, sessionId };
  }

  test("a turn continues the request that queued it and contains its tools and commands", async () => {
    record();
    const { runtime, sessionId } = await createRuntime();

    await within("request", () => runtime.turns.submit(sessionId, "do it"));
    await runtime.turns.waitForIdle(sessionId);

    const request = only("request");
    const turn = only("invoke_agent fake");
    expect(isChild(turn, request)).toBe(true);
    expect(turn.attributes).toMatchObject({
      "gen_ai.operation.name": "invoke_agent",
      "gen_ai.conversation.id": sessionId,
      "gen_ai.request.model": "gpt-test",
      "gen_ai.response.model": "gpt-test",
      "gen_ai.usage.input_tokens": 125,
      "gen_ai.usage.cache_read.input_tokens": 20,
      "gen_ai.usage.cache_creation.input_tokens": 5,
      "gen_ai.usage.output_tokens": 40,
      "turn.status": "completed",
      outcome: "ok",
    });
    expect(turn.events.map((event) => event.name)).toEqual(["first_output"]);

    // The workspace was made when the session was created; a turn finding it ready adds nothing.
    expect(isChild(only("workspace.prepare"), turn)).toBe(false);
    expect(isChild(only("runtime.bind_session"), turn)).toBe(true);
    expect(isChild(only("turn.prepare_input"), turn)).toBe(true);

    // Each orchestrator tool call is one span, in the turn that made it.
    expect(telemetry!.spans("execute_tool echo")).toEqual([]);
    const [ok, failed] = telemetry!.spans("tool echo");
    expect(isChild(ok!, turn)).toBe(true);
    expect(ok!.attributes).toMatchObject({
      "gen_ai.operation.name": "execute_tool",
      "gen_ai.tool.name": "echo",
      "gen_ai.tool.call.id": "tool-1",
      "origin.kind": "session",
      "session.id": sessionId,
      outcome: "ok",
    });
    expect(failed!.attributes).toMatchObject({ "gen_ai.tool.call.id": "tool-2", outcome: "error" });

    expect(isChild(only("execute_tool read_file"), turn)).toBe(true);
    const command = only("command");
    expect(isChild(command, turn)).toBe(true);
    expect(command.status.code).toBe(2);
    expect(command.attributes["process.exit.code"]).toBe(7);
    expect(JSON.stringify(command.attributes)).not.toContain("token");
  });

  test("each queued turn keeps the trace it was queued from", async () => {
    record();
    const { runtime, agent, sessionId } = await createRuntime();

    agent.hold();
    await within("first request", () => runtime.turns.submit(sessionId, "first"));
    await within("second request", () => runtime.turns.submit(sessionId, "second"));
    agent.release();
    await runtime.turns.waitForIdle(sessionId);

    const turns = telemetry!.spans("invoke_agent fake");
    expect(turns).toHaveLength(2);
    expect(isChild(turns[0]!, only("first request"))).toBe(true);
    expect(isChild(turns[1]!, only("second request"))).toBe(true);
  });
});

/** Ends every agent turn by calling `pipeline_next`, from outside any trace. */
class AdvancingRuntime extends FakeRuntime {
  override async startTurn(
    context: RuntimeContext,
    sessionId: string,
    turnId: string,
  ): Promise<RuntimeTurn> {
    const runtimeTurnId = `rt_${turnId}`;
    setTimeout(() =>
      background(async () => {
        await context.tools!.call("pipeline_next", { summary: "Drafted", content: "Draft done" });
        await context.onEvent({
          type: "turn.completed",
          sessionId,
          turnId: runtimeTurnId,
          payload: {},
        });
      }),
    );
    return { id: runtimeTurnId };
  }
}

describe("pipeline tracing", () => {
  test("each node launch is its own trace, linked to what created the node run", async () => {
    record();
    const root = await tempDir("ao-tracing-pipeline-");
    const projectDir = path.join(root, "project");
    await mkdir(path.join(projectDir, "pipelines"), { recursive: true });
    await writeFile(
      path.join(projectDir, "pipelines", "flow.ts"),
      `import { definePipeline, node } from ${JSON.stringify(PIPELINE_SDK_PATH)};
export default definePipeline({
  name: "Flow",
  nodes: [
    node.agent({ id: "draft", name: "Draft", prompt: "Draft it", gate: "auto" }),
    node.code({
      id: "check",
      name: "Check",
      async run() {
        return { action: "next", summary: "Checked", content: "ok" };
      },
    }),
  ],
});
`,
      "utf8",
    );
    const store = new MemoryStore();
    const logger = new Logger({ sink: () => {} });
    const project: ProjectConfig = {
      id: "traced",
      displayName: "Traced",
      description: "test",
      projectDir,
      runtime: { type: "fake" },
    };
    const dataDir = path.join(root, "data");
    const runtime = new ProjectRuntime({
      eventBus: testEventBus(),
      project,
      store,
      agentRuntime: new AdvancingRuntime(),
      workspaces: new WorkspaceManager(
        path.join(dataDir, "projects"),
        path.join(dataDir, "bases"),
        path.join(dataDir, "secrets"),
        logger,
        path.join(dataDir, "pipelines"),
      ),
      artifacts: new ArtifactStore(path.join(root, "artifacts"), store),
      logger,
    });
    await runtime.start();
    cleanups.push(() => runtime.stop());

    const { run } = await within("start request", () =>
      runtime.pipelines.startRun({ pipelineId: "flow", title: "Traced run" }),
    );
    await waitFor(async () => {
      const latest = await store.pipelines.getRun(run.runId);
      return latest?.status === "completed" ? latest : undefined;
    });
    await waitFor(() => (telemetry!.spans("pipeline.node check").length > 0 ? true : undefined));

    const startRequest = only("start request");
    const draftNode = only("pipeline.node draft");
    expect(draftNode.parentSpanContext).toBeUndefined();
    expect(draftNode.links.map((link) => link.context.spanId)).toEqual([
      startRequest.spanContext().spanId,
    ]);
    expect(draftNode.attributes).toMatchObject({
      "origin.kind": "pipeline",
      "pipeline.id": "flow",
      "pipeline.run_id": run.runId,
      "pipeline.node_id": "draft",
      "pipeline.node.executor": "agent",
      outcome: "ok",
    });
    expect(isChild(only(/^workspace\.prepare$/), draftNode)).toBe(true);

    // The agent's turn runs in the node's trace; its pipeline_next call lands in the turn.
    const turn = only("invoke_agent fake");
    expect(isChild(turn, draftNode)).toBe(true);
    expect(isChild(only("tool pipeline_next"), turn)).toBe(true);

    // The turn finishing created the next node run, so the next launch links to the turn.
    const checkNode = only("pipeline.node check");
    expect(checkNode.parentSpanContext).toBeUndefined();
    expect(checkNode.links.map((link) => link.context.spanId)).toEqual([turn.spanContext().spanId]);
    const nodeRuns = await store.pipelines.listNodeRuns(run.runId);
    expect(nodeRuns.find((nodeRun) => nodeRun.nodeId === "check")?.traceparent).toContain(
      turn.spanContext().spanId,
    );
  });
});
