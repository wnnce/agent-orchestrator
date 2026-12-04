import { afterEach, describe, expect, it, jest } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DomainEvent } from "../src/core/events/index.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import {
  PipelineEngine,
  PipelineSettler,
  compilePipelineBlueprint,
  defineCleanup,
  definePipeline,
  node,
  z,
  type PipelineBlueprint,
} from "../src/features/pipelines/index.ts";
import { WorkspaceManager } from "../src/platform/workspace/workspace.ts";
import { recordEvents, testEventBus } from "./helpers/events.ts";
import { contextFactory, testContextServices, testProject } from "./helpers/project-context.ts";
import { type PipelineCleanupRecord, type PipelineRunRecord } from "../src/domain/pipeline.ts";

const tempDirs: string[] = [];
const logger = new Logger({ sink: () => {} });

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => {});
  }
});

async function waitFor<T>(
  check: () => Promise<T | undefined | false> | T | undefined | false,
  timeoutMs = 5_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await Bun.sleep(10);
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

/** Workspaces whose removal fails, as when files in them belong to another user. */
class UnremovableWorkspaces extends WorkspaceManager {
  override async removePipelineWorkspace(): Promise<void> {
    throw new Error("EACCES: permission denied");
  }
}

/** An engine running `blueprint` with code nodes only, on a project without a repository. */
async function startEngine(
  blueprint: PipelineBlueprint,
  store = new MemoryStore(),
  options: { cleanupRetryBaseMs?: number; unremovableWorkspaces?: boolean } = {},
) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ao-pipe-settle-"));
  tempDirs.push(root);
  const project = testProject({
    projectDir: root,
    repository: { url: "", baseBranch: "main" },
  });
  const bus = testEventBus();
  const events = recordEvents(bus, "demo");
  const engine = new PipelineEngine({
    project,
    store: store.pipelines,
    workspaces: new (options.unremovableWorkspaces ? UnremovableWorkspaces : WorkspaceManager)(
      path.join(root, "sessions"),
      path.join(root, "bases"),
      path.join(root, "secrets"),
      logger,
      path.join(root, "pipelines"),
    ),
    events: bus,
    logger,
    sessions: {
      create: async () => {
        throw new Error("no agent nodes in these tests");
      },
      runTurn: async () => {},
      archive: async () => {},
      interrupt: async () => {},
    },
    createContext: contextFactory(testContextServices(project)),
    minPollCoalesceMs: 10,
    cleanupRetryBaseMs: options.cleanupRetryBaseMs,
  });
  const compile = (source: PipelineBlueprint) =>
    compilePipelineBlueprint(source, {
      projectId: "demo",
      projectDir: root,
      filePath: path.join(root, "pipelines", "flow.ts"),
    });
  await engine.start([await compile(blueprint)]);
  const settledRun = (runId: string) =>
    waitFor(async () => {
      const run = await store.pipelines.getRun(runId);
      return run?.status === "completed" || run?.status === "cancelled" ? run : undefined;
    });
  return { engine, store, events, settledRun, compile };
}

function runStatuses(events: DomainEvent[], runId: string): string[] {
  return events.flatMap((e) =>
    e.type === "pipeline.run.changed" && e.data.run.runId === runId ? [e.data.run.status] : [],
  );
}

describe("finishing a pipeline run", () => {
  it("lets a code node end the run early, skipping the nodes after it", async () => {
    const ran: string[] = [];
    const { engine, events, settledRun } = await startEngine(
      definePipeline({
        id: "flow",
        name: "Flow",
        nodes: [
          node.code({
            id: "check",
            name: "Check",
            async run() {
              ran.push("check");
              return { action: "finish", summary: "Nothing to do", reason: "already fixed" };
            },
          }),
          node.code({
            id: "work",
            name: "Work",
            async run() {
              ran.push("work");
              return { action: "next", summary: "worked", content: "ok" };
            },
          }),
        ],
      }),
    );
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      const ended = await settledRun(run.runId);
      expect(ended).toMatchObject({
        status: "completed",
        currentNodeId: "check",
        statusSummary: "Nothing to do",
        workspaceStatus: "cleaned",
        outcome: {
          kind: "finished",
          nodeId: "check",
          action: "pipeline_finish",
          actorType: "ts",
          reason: "already fixed",
        },
      });
      expect(ran).toEqual(["check"]);
      expect(runStatuses(events, run.runId).slice(-2)).toEqual(["settling", "completed"]);
    } finally {
      await engine.stop();
    }
  });

  it("fails a code node that finishes without being allowed to", async () => {
    const { engine, store } = await startEngine(
      definePipeline({
        id: "flow",
        name: "Flow",
        nodes: [
          node.code({
            id: "check",
            name: "Check",
            allowFinish: false,
            async run() {
              return { action: "finish", summary: "skip" };
            },
          }),
        ],
      }),
    );
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      const failed = await waitFor(async () => {
        const r = await store.pipelines.getRun(run.runId);
        return r?.status === "failed" ? r : undefined;
      });
      expect(failed.statusSummary).toContain("does not allow finishing");
      expect(failed.outcome).toBeUndefined();
    } finally {
      await engine.stop();
    }
  });

  it("lets a person finish a run while its node waits, which is not a cancellation", async () => {
    const { engine, store, settledRun } = await startEngine(
      definePipeline({
        id: "flow",
        name: "Flow",
        nodes: [
          node.code({
            id: "watch",
            name: "Watch",
            async run(ctx) {
              await ctx.waitUntil("never", { intervalMs: 60_000 }, () => false);
              return { action: "next", summary: "seen", content: "ok" };
            },
          }),
        ],
      }),
    );
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      await waitFor(async () => {
        const r = await store.pipelines.getRun(run.runId);
        return r?.status === "waiting" ? r : undefined;
      });
      const settling = await engine.finishRun(run.runId, {
        summary: "Merged by hand",
        actorId: "alice",
      });
      expect(settling.status).toBe("settling");
      const ended = await settledRun(run.runId);
      expect(ended.status).toBe("completed");
      expect(ended.outcome).toMatchObject({
        kind: "finished",
        action: "human_finish",
        actorType: "human",
        actorId: "alice",
      });
      const [nodeRun] = await store.pipelines.listNodeRuns(run.runId);
      expect(nodeRun).toMatchObject({ status: "completed", finalAction: "human_finish" });
      await expect(engine.finishRun(run.runId, { summary: "again" })).rejects.toThrow(
        "already completed",
      );
    } finally {
      await engine.stop();
    }
  });
});

it("uses the startup handler for a recovered run and the reloaded handler for a new run", async () => {
  let ready = false;
  const definition = (summary: string) =>
    definePipeline({
      id: "flow",
      name: "Flow",
      nodes: [
        node.code({
          id: "watch",
          name: "Watch",
          async run(ctx) {
            await ctx.waitUntil("ready", { intervalMs: 60_000 }, () => ready);
            return { action: "finish", summary };
          },
        }),
      ],
    });

  const first = await startEngine(definition("Before restart"));
  let pending: PipelineRunRecord;
  try {
    const { run } = await first.engine.startRun({ pipelineId: "flow", title: "Pending run" });
    pending = run;
    await waitFor(async () => (await first.engine.getRun(run.runId)).status === "waiting");
  } finally {
    await first.engine.stop();
  }

  const restarted = await startEngine(definition("At startup"), first.store);
  try {
    await restarted.engine.syncDefinitions([await restarted.compile(definition("After reload"))]);
    expect((await restarted.engine.getRun(pending.runId)).status).toBe("waiting");

    ready = true;
    await restarted.engine.signalRun(pending.runId);
    expect(await restarted.settledRun(pending.runId)).toMatchObject({
      status: "completed",
      statusSummary: "At startup",
    });

    const { run } = await restarted.engine.startRun({ pipelineId: "flow", title: "New run" });
    expect(run.pipelineVersion).toBe(pending.pipelineVersion);
    expect(await restarted.settledRun(run.runId)).toMatchObject({
      status: "completed",
      statusSummary: "After reload",
    });
  } finally {
    await restarted.engine.stop();
  }
});

it("wakes an in-flight node when a stale reload query returns after its poll was scheduled", async () => {
  const checking = Promise.withResolvers<void>();
  const firstCheck = Promise.withResolvers<false>();
  const reloadPoll = Promise.withResolvers<string | null>();
  const releaseReloadPoll = Promise.withResolvers<void>();
  const waitingPoll = Promise.withResolvers<string>();
  let ready = false;
  const { engine, store } = await startEngine(
    definePipeline({
      id: "flow",
      name: "Flow",
      nodes: [
        node.code({
          id: "watch",
          name: "Watch",
          async run(ctx) {
            await ctx.waitUntil("ready", { intervalMs: 1_000 }, () => {
              if (ready) return true;
              checking.resolve();
              return firstCheck.promise;
            });
            return { action: "finish", summary: "Ready" };
          },
        }),
      ],
    }),
  );
  const realSetImmediate = setImmediate;
  jest.useFakeTimers();
  try {
    const { run } = await engine.startRun({ pipelineId: "flow", title: "In flight" });
    await checking.promise;

    const getNextPollAt = store.pipelines.getNextPollAt.bind(store.pipelines);
    let holdReloadPoll = true;
    store.pipelines.getNextPollAt = async (projectId) => {
      const nextPollAt = await getNextPollAt(projectId);
      if (holdReloadPoll) {
        holdReloadPoll = false;
        reloadPoll.resolve(nextPollAt);
        await releaseReloadPoll.promise;
      } else if (nextPollAt) {
        waitingPoll.resolve(nextPollAt);
      }
      return nextPollAt;
    };

    await engine.syncDefinitions([]);
    expect(await reloadPoll.promise).toBeNull();
    firstCheck.resolve(false);
    const pollAt = await waitingPoll.promise;
    // Let the scheduler process each query result before advancing the clock.
    await new Promise<void>(realSetImmediate);
    releaseReloadPoll.resolve();
    await new Promise<void>(realSetImmediate);

    ready = true;
    jest.advanceTimersByTime(Date.parse(pollAt) - Date.now());
    await new Promise<void>(realSetImmediate);
    expect(await store.pipelines.listNodeRuns(run.runId)).toMatchObject([
      { status: "completed", finalAction: "pipeline_finish" },
    ]);
  } finally {
    firstCheck.resolve(false);
    releaseReloadPoll.resolve();
    await engine.stop();
    jest.useRealTimers();
  }
});

it("wakes an in-flight node when a later reload alarm query fails", async () => {
  const waitingPoll = Promise.withResolvers<string>();
  const releaseWaitingPoll = Promise.withResolvers<void>();
  let ready = false;
  const { engine, store } = await startEngine(
    definePipeline({
      id: "flow",
      name: "Flow",
      nodes: [
        node.code({
          id: "watch",
          name: "Watch",
          async run(ctx) {
            await ctx.waitUntil("ready", { intervalMs: 1_000 }, () => ready);
            return { action: "finish", summary: "Ready" };
          },
        }),
      ],
    }),
  );
  const getNextPollAt = store.pipelines.getNextPollAt.bind(store.pipelines);
  store.pipelines.getNextPollAt = async (projectId) => {
    const nextPollAt = await getNextPollAt(projectId);
    if (nextPollAt) {
      waitingPoll.resolve(nextPollAt);
      await releaseWaitingPoll.promise;
    }
    return nextPollAt;
  };

  const realSetImmediate = setImmediate;
  jest.useFakeTimers();
  try {
    const { run } = await engine.startRun({ pipelineId: "flow", title: "In flight" });
    const pollAt = await waitingPoll.promise;
    const reloadPollFailed = Promise.withResolvers<void>();
    store.pipelines.getNextPollAt = async () => {
      reloadPollFailed.resolve();
      throw new Error("poll store unavailable");
    };
    await engine.syncDefinitions([]);
    await reloadPollFailed.promise;
    store.pipelines.getNextPollAt = getNextPollAt;
    // Process the reload's failed query before returning the waiting node's poll time.
    await new Promise<void>(realSetImmediate);
    releaseWaitingPoll.resolve();
    await new Promise<void>(realSetImmediate);

    ready = true;
    jest.advanceTimersByTime(Date.parse(pollAt) - Date.now());
    await new Promise<void>(realSetImmediate);
    expect(await store.pipelines.listNodeRuns(run.runId)).toMatchObject([
      { status: "completed", finalAction: "pipeline_finish" },
    ]);
  } finally {
    releaseWaitingPoll.resolve();
    await engine.stop();
    jest.useRealTimers();
  }
});

describe("pipeline cleanups", () => {
  it("uses its original handlers, transition schema and cleanup after a reload and deletion", async () => {
    const calls: string[] = [];
    const ready = new Set<string>();
    const definition = (version: "before" | "after") => {
      const release = defineCleanup({
        async run(ctx) {
          calls.push(`cleanup:${version}:${ctx.run.title}`);
        },
      });
      return definePipeline({
        id: "flow",
        name: "Flow",
        cleanups: { release },
        nodes: [
          node.code({
            id: "watch",
            name: "Watch",
            async run(ctx) {
              await ctx.defer(release, {});
              await ctx.waitUntil("ready", { intervalMs: 60_000 }, () => ready.has(ctx.run.id));
              return { action: "next", summary: version, content: "ready", data: { version } };
            },
          }),
          node.code({
            id: "finish",
            name: "Finish",
            input: z.object({ version: z.literal(version) }),
            async run(ctx) {
              calls.push(`node:${ctx.data.version}`);
              return { action: "finish", summary: version };
            },
          }),
        ],
      });
    };
    const { engine, settledRun, compile } = await startEngine(definition("before"));
    const waitForPoll = (runId: string) =>
      waitFor(async () => (await engine.getRun(runId)).status === "waiting");

    try {
      const { run: oldRun } = await engine.startRun({ pipelineId: "flow", title: "Old run" });
      await waitForPoll(oldRun.runId);

      await engine.syncDefinitions([await compile(definition("after"))]);
      const { run: newRun } = await engine.startRun({ pipelineId: "flow", title: "New run" });
      expect(newRun.pipelineVersion).toBe(oldRun.pipelineVersion);
      await waitForPoll(newRun.runId);
      for (const [run, version] of [
        [oldRun, "before"],
        [newRun, "after"],
      ] as const) {
        const input = engine.pipelineNextInput({ ...run, nodeId: "watch" });
        expect(
          input?.safeParse({ summary: "Ready", content: "OK", data: { version } }).success,
        ).toBe(true);
        const wrongVersion = version === "before" ? "after" : "before";
        expect(
          input?.safeParse({
            summary: "Ready",
            content: "OK",
            data: { version: wrongVersion },
          }).success,
        ).toBe(false);
      }

      await engine.syncDefinitions([]);
      expect(engine.listDefinitions()).toEqual([]);
      for (const run of [oldRun, newRun]) {
        ready.add(run.runId);
        await engine.signalRun(run.runId);
        await settledRun(run.runId);
      }
      expect(calls).toEqual([
        "node:before",
        "cleanup:before:Old run",
        "node:after",
        "cleanup:after:New run",
      ]);
    } finally {
      await engine.stop();
    }
  });
  it("run once the flow ends, last registered first, with replaced data and withdrawn ones skipped", async () => {
    const released: string[] = [];
    const release = defineCleanup({
      input: z.object({ name: z.string() }),
      async run(ctx, data) {
        released.push(`${data.name}:${ctx.outcome.kind}:${ctx.workspace ? "ws" : "no-ws"}`);
      },
    });
    const { engine, settledRun } = await startEngine(
      definePipeline({
        id: "flow",
        name: "Flow",
        cleanups: { release },
        nodes: [
          node.code({
            id: "prepare",
            name: "Prepare",
            async run(ctx) {
              await ctx.defer(release, { name: "first" });
              await ctx.defer(release, { name: "second" }, { key: "second" });
              // Same key: the data is replaced, the place in the order is kept
              await ctx.defer(release, { name: "first-again" });
              await ctx.defer(release, { name: "withdrawn" }, { key: "withdrawn" });
              await ctx.undefer("withdrawn");
              return { action: "next", summary: "prepared", content: "ok" };
            },
          }),
          node.code({
            id: "use",
            name: "Use",
            async run() {
              return { action: "next", summary: "used", content: "ok" };
            },
          }),
        ],
      }),
    );
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      const ended = await settledRun(run.runId);
      expect(ended.status).toBe("completed");
      expect(released).toEqual(["second:completed:ws", "first-again:completed:ws"]);
      const cleanups = await engine.listCleanups(run.runId);
      expect(cleanups.map((c) => [c.key, c.status, c.attempts])).toEqual([
        ["release", "done", 1],
        ["second", "done", 1],
      ]);
    } finally {
      await engine.stop();
    }
  });

  it("wait while a run has failed, and run when a person then cancels it", async () => {
    const released: string[] = [];
    const release = defineCleanup({
      async run(ctx) {
        released.push(ctx.outcome.kind);
      },
    });
    const { engine, store, settledRun } = await startEngine(
      definePipeline({
        id: "flow",
        name: "Flow",
        cleanups: { release },
        nodes: [
          node.code({
            id: "deploy",
            name: "Deploy",
            async run(ctx) {
              await ctx.defer(release, {});
              return { action: "fail", reason: "deploy broke" };
            },
          }),
        ],
      }),
    );
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      await waitFor(async () => {
        const r = await store.pipelines.getRun(run.runId);
        return r?.status === "failed" ? r : undefined;
      });
      await Bun.sleep(30);
      expect(released).toEqual([]);
      expect((await engine.listCleanups(run.runId))[0]?.status).toBe("pending");

      await engine.cancelRun(run.runId, { reason: "giving up" });
      const ended = await settledRun(run.runId);
      expect(ended).toMatchObject({ status: "cancelled", outcome: { kind: "cancelled" } });
      expect(released).toEqual(["cancelled"]);
    } finally {
      await engine.stop();
    }
  });

  it("fail the node when the cleanup is not one of the pipeline's", async () => {
    const stray = defineCleanup({ async run() {} });
    const { engine, store } = await startEngine(
      definePipeline({
        id: "flow",
        name: "Flow",
        nodes: [
          node.code({
            id: "deploy",
            name: "Deploy",
            async run(ctx) {
              await ctx.defer(stray, {});
              return { action: "next", summary: "deployed", content: "ok" };
            },
          }),
        ],
      }),
    );
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      const failed = await waitFor(async () => {
        const r = await store.pipelines.getRun(run.runId);
        return r?.status === "failed" ? r : undefined;
      });
      expect(failed.statusSummary).toContain("not one of pipeline");
    } finally {
      await engine.stop();
    }
  });

  it("give up after their last attempt without holding the run, and can be retried by hand", async () => {
    let broken = true;
    const release = defineCleanup({
      maxAttempts: 1,
      async run(ctx) {
        ctx.logger.info("releasing");
        if (broken) throw new Error("service unavailable");
      },
    });
    const { engine, events, settledRun } = await startEngine(
      definePipeline({
        id: "flow",
        name: "Flow",
        cleanups: { release },
        nodes: [
          node.code({
            id: "deploy",
            name: "Deploy",
            async run(ctx) {
              await ctx.defer(release, {});
              return { action: "next", summary: "deployed", content: "ok" };
            },
          }),
        ],
      }),
    );
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      const ended = await settledRun(run.runId);
      expect(ended).toMatchObject({
        status: "completed",
        statusSummary: "deployed",
        workspaceStatus: "cleaned",
      });
      const [failed] = await engine.listCleanups(run.runId);
      expect(failed).toMatchObject({
        status: "failed",
        attempts: 1,
        lastError: "service unavailable",
      });
      expect(failed?.logs.map((l) => l.message)).toEqual(["releasing"]);
      const failures = events.filter((e) => e.type === "pipeline.cleanup.failed");
      expect(failures).toHaveLength(1);
      expect(failures[0]?.data).toMatchObject({
        key: "release",
        attempts: 1,
        error: "service unavailable",
      });

      broken = false;
      const { retried, run: after } = await engine.retryCleanups(run.runId);
      expect(retried).toBe(1);
      expect(after.status).toBe("completed");
      await waitFor(async () => (await engine.listCleanups(run.runId))[0]?.status === "done");
      expect(await engine.listCleanups(run.runId)).toMatchObject([{ status: "done", attempts: 1 }]);
    } finally {
      await engine.stop();
    }
  });

  it("are retried by the scheduler's own alarm when nothing else happens in the project", async () => {
    let attempts = 0;
    const release = defineCleanup({
      async run() {
        attempts += 1;
        if (attempts === 1) throw new Error("flaky");
      },
    });
    const { engine, settledRun } = await startEngine(
      definePipeline({
        id: "flow",
        name: "Flow",
        cleanups: { release },
        nodes: [
          node.code({
            id: "deploy",
            name: "Deploy",
            async run(ctx) {
              await ctx.defer(release, {});
              return { action: "next", summary: "deployed", content: "ok" };
            },
          }),
        ],
      }),
      undefined,
      { cleanupRetryBaseMs: 50 },
    );
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      const ended = await settledRun(run.runId);
      expect(ended.status).toBe("completed");
      expect(attempts).toBe(2);
      expect(await engine.listCleanups(run.runId)).toMatchObject([{ status: "done", attempts: 2 }]);
    } finally {
      await engine.stop();
    }
  });

  it("runs a final run's manual cleanup retry in the background using the definition at admission", async () => {
    const gate = Promise.withResolvers<void>();
    const initial = defineCleanup({
      maxAttempts: 1,
      async run() {
        throw new Error("service unavailable");
      },
    });
    const repaired = defineCleanup({
      maxAttempts: 2,
      async run(ctx) {
        if (ctx.attempt === 1) {
          await gate.promise;
          throw new Error("try again");
        }
      },
    });
    const definition = (cleanup: typeof initial) =>
      definePipeline({
        id: "flow",
        name: "Flow",
        cleanups: { cleanup },
        nodes: [
          node.code({
            id: "deploy",
            name: "Deploy",
            async run(ctx) {
              await ctx.defer(cleanup, {});
              return { action: "next", summary: "deployed", content: "ok" };
            },
          }),
        ],
      });
    const { engine, settledRun, compile } = await startEngine(definition(initial), undefined, {
      cleanupRetryBaseMs: 10,
    });
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      await settledRun(run.runId);
      await engine.syncDefinitions([await compile(definition(repaired))]);
      expect((await engine.retryCleanups(run.runId)).retried).toBe(1);
      expect((await engine.listCleanups(run.runId))[0]?.status).toBe("pending");
      await engine.syncDefinitions([]);
      gate.resolve();
      await waitFor(async () => (await engine.listCleanups(run.runId))[0]?.status === "done");
      expect(await engine.listCleanups(run.runId)).toMatchObject([{ status: "done", attempts: 2 }]);
    } finally {
      gate.resolve();
      await engine.stop();
    }
  });

  it("requeues a failed cleanup while another cleanup handler is running", async () => {
    const started = Promise.withResolvers<void>();
    const releaseHandler = Promise.withResolvers<void>();
    const calls: string[] = [];
    const fail = async () => {
      throw new Error("service unavailable");
    };
    const broken = defineCleanup({ maxAttempts: 1, run: fail });
    const initiallyHeld = defineCleanup({ maxAttempts: 1, run: fail });
    const held = defineCleanup({
      async run() {
        calls.push("held started");
        started.resolve();
        await releaseHandler.promise;
        calls.push("held finished");
      },
    });
    const repaired = defineCleanup({
      async run() {
        calls.push("repaired");
      },
    });
    const definition = (first: typeof broken, second: typeof broken) =>
      definePipeline({
        id: "flow",
        name: "Flow",
        cleanups: { first, second },
        nodes: [
          node.code({
            id: "deploy",
            name: "Deploy",
            async run(ctx) {
              await ctx.defer(second, {});
              await ctx.defer(first, {});
              return { action: "next", summary: "deployed", content: "ok" };
            },
          }),
        ],
      });
    const { engine, settledRun, compile } = await startEngine(definition(broken, initiallyHeld));
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      await settledRun(run.runId);
      await engine.syncDefinitions([await compile(definition(broken, held))]);
      expect((await engine.retryCleanups(run.runId)).retried).toBe(2);
      await started.promise;
      expect((await engine.listCleanups(run.runId)).find((c) => c.key === "first")?.status).toBe(
        "failed",
      );

      await engine.syncDefinitions([await compile(definition(repaired, initiallyHeld))]);
      let retryResult: Awaited<ReturnType<PipelineEngine["retryCleanups"]>> | undefined;
      const retry = engine.retryCleanups(run.runId).then((result) => {
        retryResult = result;
      });
      try {
        expect(await waitFor(() => retryResult, 1_000)).toMatchObject({
          retried: 1,
          run: { status: "completed" },
        });
        expect((await engine.listCleanups(run.runId)).find((c) => c.key === "first")).toMatchObject(
          {
            status: "pending",
            attempts: 0,
          },
        );
        expect(calls).toEqual(["held started"]);
        await engine.syncDefinitions([]);
      } finally {
        releaseHandler.resolve();
        await retry;
      }
      await waitFor(async () =>
        (await engine.listCleanups(run.runId)).every((c) => c.status === "done"),
      );
      expect(calls).toEqual(["held started", "held finished", "repaired"]);
    } finally {
      releaseHandler.resolve();
      await engine.stop();
    }
  });

  it("retries a newly failed cleanup while another retry is still in backoff", async () => {
    const broken = async () => {
      throw new Error("service unavailable");
    };
    const initiallyBroken = defineCleanup({ maxAttempts: 1, run: broken });
    const attempts: string[] = [];
    const definition = (release: typeof initiallyBroken, notify: typeof initiallyBroken) =>
      definePipeline({
        id: "flow",
        name: "Flow",
        cleanups: { release, notify },
        nodes: [
          node.code({
            id: "deploy",
            name: "Deploy",
            async run(ctx) {
              await ctx.defer(release, {});
              await ctx.defer(notify, {});
              return { action: "next", summary: "deployed", content: "ok" };
            },
          }),
        ],
      });
    const { engine, store, settledRun, compile } = await startEngine(
      definition(initiallyBroken, defineCleanup({ maxAttempts: 1, run: broken })),
      undefined,
      { cleanupRetryBaseMs: 60_000 },
    );
    const resetting = Promise.withResolvers<void>();
    const allowReset = Promise.withResolvers<void>();
    const updateCleanup = store.pipelines.updateCleanup.bind(store.pipelines);
    let resetWrites = 0;
    store.pipelines.updateCleanup = async (runId, key, patch) => {
      if (patch.attempts === 0) {
        resetWrites += 1;
        resetting.resolve();
        await allowReset.promise;
      }
      await updateCleanup(runId, key, patch);
    };
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      await settledRun(run.runId);
      const backoff = defineCleanup({
        maxAttempts: 2,
        async run(ctx) {
          if (ctx.attempt === 1) throw new Error("try again");
          attempts.push("original notify");
        },
      });
      await engine.syncDefinitions([await compile(definition(initiallyBroken, backoff))]);
      const first = engine.retryCleanups(run.runId);
      await resetting.promise;
      const overlapping = engine.retryCleanups(run.runId);
      allowReset.resolve();
      expect((await Promise.all([first, overlapping])).map(({ retried }) => retried)).toEqual([
        2, 2,
      ]);
      expect(resetWrites).toBe(2);
      await waitFor(async () => {
        const [release, notify] = await engine.listCleanups(run.runId);
        return release?.status === "failed" && notify?.nextAttemptAt !== undefined;
      });

      await engine.syncDefinitions([
        await compile(
          definition(
            defineCleanup({
              async run() {
                attempts.push("replacement release");
              },
            }),
            defineCleanup({
              async run() {
                attempts.push("replacement notify");
              },
            }),
          ),
        ),
      ]);
      expect((await engine.retryCleanups(run.runId)).retried).toBe(1);
      await waitFor(async () => (await engine.listCleanups(run.runId))[0]?.status === "done");
      expect((await engine.retryCleanups(run.runId)).retried).toBe(0);
      expect(attempts).toEqual(["replacement release"]);

      await store.pipelines.updateCleanup(run.runId, "notify", {
        nextAttemptAt: new Date().toISOString(),
      });
      await engine.syncDefinitions([]);
      await waitFor(async () => (await engine.listCleanups(run.runId))[1]?.status === "done");
      expect(attempts).toEqual(["replacement release", "original notify"]);
    } finally {
      allowReset.resolve();
      await engine.stop();
    }
  });

  it("do not keep a run from its final status when its workspace cannot be removed", async () => {
    const { engine, settledRun } = await startEngine(
      definePipeline({
        id: "flow",
        name: "Flow",
        nodes: [
          node.code({
            id: "deploy",
            name: "Deploy",
            async run() {
              return { action: "next", summary: "deployed", content: "ok" };
            },
          }),
        ],
      }),
      undefined,
      { unremovableWorkspaces: true },
    );
    try {
      const { run } = await engine.startRun({ pipelineId: "flow", title: "Run" });
      const ended = await settledRun(run.runId);
      expect(ended.status).toBe("completed");
      // Left for a person to look at
      expect(ended.workspaceStatus).toBe("active");
    } finally {
      await engine.stop();
    }
  });

  it("are settled after a restart when the service stopped while they ran", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const cleanup = defineCleanup({
      async run() {
        calls += 1;
        await gate;
      },
    });
    const blueprint = definePipeline({
      id: "flow",
      name: "Flow",
      cleanups: { cleanup },
      nodes: [
        node.code({
          id: "deploy",
          name: "Deploy",
          async run(ctx) {
            await ctx.defer(cleanup, {});
            return { action: "next", summary: "deployed", content: "ok" };
          },
        }),
      ],
    });
    const first = await startEngine(blueprint);
    const { run } = await first.engine.startRun({ pipelineId: "flow", title: "Run" });
    await waitFor(() => calls === 1);
    await first.engine.stop();
    expect((await first.store.pipelines.getRun(run.runId))?.status).toBe("settling");
    // The interrupted attempt does not count
    expect(await first.store.pipelines.listCleanups(run.runId)).toMatchObject([
      { status: "pending", attempts: 0 },
    ]);

    release();
    const second = await startEngine(blueprint, first.store);
    try {
      const ended = await second.settledRun(run.runId);
      expect(ended.status).toBe("completed");
      expect(calls).toBe(2);
    } finally {
      await second.engine.stop();
    }
  });
});

describe("PipelineSettler", () => {
  it("retries a failed attempt when it is due, then settles the run", async () => {
    const store = new MemoryStore();
    const now = new Date().toISOString();
    const run = {
      runId: "prun_1",
      projectId: "demo",
      pipelineId: "flow",
      pipelineVersion: 1,
      title: "Run",
      data: {},
      metadata: {},
      currentNodeId: "deploy",
      status: "settling",
      workspaceStatus: "none",
      loopCounts: {},
      latestNodeOutputs: {},
      outcome: {
        kind: "completed",
        nodeId: "deploy",
        action: "pipeline_next",
        actorType: "ts",
        summary: "deployed",
        at: now,
      },
      createdBy: "api",
      stateVersion: 1,
      createdAt: now,
      updatedAt: now,
    } satisfies PipelineRunRecord;
    await store.pipelines.createRun(run, {
      nodeRunId: "pnr_1",
      runId: "prun_1",
      projectId: "demo",
      pipelineId: "flow",
      nodeId: "deploy",
      executorType: "ts",
      status: "completed",
      inputContext: {},
      stepState: {},
      pollCount: 0,
      reminderSent: false,
      createdAt: now,
      updatedAt: now,
    });
    await store.pipelines.upsertCleanup({
      runId: "prun_1",
      projectId: "demo",
      key: "release",
      cleanupName: "release",
      data: {},
      registeredBy: "pnr_1",
    });

    let attempts = 0;
    let retriesScheduled = 0;
    const settled: Array<{ done: number; failed: number }> = [];
    const failed: PipelineCleanupRecord[] = [];
    const settler = new PipelineSettler({
      projectId: "demo",
      store: store.pipelines,
      logger,
      cleanupSpec: () =>
        defineCleanup({
          maxAttempts: 2,
          async run() {
            attempts += 1;
            if (attempts === 1) throw new Error("flaky");
          },
        }),
      createContext: contextFactory(testContextServices(testProject())),
      removeWorkspace: async () => {},
      settled: async (_runId, counts) => {
        settled.push(counts);
      },
      cleanupFailed: (_run, cleanup) => failed.push(cleanup),
      retryScheduled: () => {
        retriesScheduled += 1;
      },
    });

    await settler.settle("prun_1");
    expect(retriesScheduled).toBe(1);
    const [pending] = await store.pipelines.listCleanups("prun_1");
    expect(pending).toMatchObject({ status: "pending", attempts: 1, lastError: "flaky" });
    expect(Date.parse(pending!.nextAttemptAt!)).toBeGreaterThan(Date.now());
    expect(settled).toEqual([]);
    expect(await store.pipelines.getNextCleanupAttemptAt("demo")).toBe(pending!.nextAttemptAt!);

    // Not due yet: nothing happens
    await settler.settleDue(new Date());
    expect(attempts).toBe(1);

    await store.pipelines.updateCleanup("prun_1", "release", { nextAttemptAt: now });
    await settler.settleDue(new Date());
    expect(attempts).toBe(2);
    expect(settled).toEqual([{ done: 1, failed: 0 }]);
    expect(failed).toEqual([]);
  });
});
