import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { ArtifactStore } from "../src/platform/artifacts/store.ts";
import type { ContextBlock, TurnInput } from "../src/domain/turn.ts";
import type { ProjectConfig } from "../src/domain/types.ts";
import { defineExtension, type DefinedExtension } from "../src/core/extensions/index.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import { GLOBAL_PROJECT_ID } from "../src/domain/ids.ts";
import { ProjectRuntime } from "../src/application/project/runtime.ts";
import { FakeRuntime } from "../src/agents/runtime.ts";
import { defineTool } from "../src/core/tools/types.ts";
import { WorkspaceManager } from "../src/platform/workspace/workspace.ts";
import { testEventBus } from "./helpers/events.ts";

const SDK_PATH = path.resolve(import.meta.dir, "../src/sdk/index.ts");

interface Harness {
  readonly runtime: ProjectRuntime;
  readonly store: MemoryStore;
  readonly agent: FakeRuntime;
  readonly sessionId: string;
  readonly logs: string[];
}

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function project(overrides: Partial<ProjectConfig> = {}): ProjectConfig {
  return {
    id: "ext-proj",
    displayName: "Extensions",
    description: "test",
    routing: { projectId: "ext-proj" },
    repository: { url: "", baseBranch: "main" },
    runtime: { type: "fake" },
    ...overrides,
  };
}

async function harness(
  extensions: readonly DefinedExtension[],
  options: {
    project?: Partial<ProjectConfig>;
    store?: MemoryStore;
    sessionId?: string;
    sharedExtensionsDir?: string;
  } = {},
): Promise<Harness> {
  const root = await mkdtemp(path.join(os.tmpdir(), "extensions-"));
  const store = options.store ?? new MemoryStore();
  const logs: string[] = [];
  const agent = new FakeRuntime();
  const runtime = new ProjectRuntime({
    eventBus: testEventBus(),
    project: project(options.project),
    store,
    agentRuntime: agent,
    workspaces: new WorkspaceManager(path.join(root, "workspaces")),
    artifacts: new ArtifactStore(path.join(root, "artifacts"), store),
    logger: new Logger({ sink: (line) => logs.push(line) }),
    builtinExtensions: extensions,
    sharedExtensionsDir: options.sharedExtensionsDir,
  });
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  cleanups.push(() => runtime.stop());
  await runtime.extensions.load();
  const sessionId = options.sessionId ?? (await runtime.sessions.create()).sessionId;
  return { runtime, store, agent, sessionId, logs };
}

async function turn(h: Harness, input: string): Promise<TurnInput> {
  await h.runtime.turns.submit(h.sessionId, input);
  await h.runtime.turns.waitForIdle(h.sessionId);
  const last = h.agent.inputs.at(-1);
  if (!last) throw new Error("the agent received no turn");
  return last;
}

async function recordedBlocks(h: Harness): Promise<ContextBlock[][]> {
  const events = await h.store.listEvents(h.sessionId, { types: ["turn.context"] });
  return events.map((event) => (event.payload as { blocks: ContextBlock[] }).blocks);
}

const summaryOf = (blocks: readonly ContextBlock[]) =>
  blocks.map((block) => `${block.extension}:${block.stage}:${block.status}`);

describe("extension stages", () => {
  test("instructions come once per context epoch and again after compaction", async () => {
    let instructed = 0;
    const h = await harness([
      defineExtension({
        id: "rules",
        name: "Rules",
        instructions: () => {
          instructed += 1;
          return "Be brief.";
        },
        beforeTurn: (ctx) => ({ text: `Turn input: ${ctx.turn.input}` }),
      }),
    ]);

    const first = await turn(h, "one");
    expect(instructed).toBe(1);
    expect(summaryOf(first.blocks)).toEqual(["rules:instructions:ok", "rules:beforeTurn:ok"]);
    expect(first.text).toBe("one");
    expect((await h.store.getLatestTurn(h.sessionId))?.input).toBe("one");

    const second = await turn(h, "two");
    expect(instructed).toBe(1);
    expect(second.blocks.map((block) => block.text)).toEqual(["Turn input: two"]);

    await h.runtime.turns.compact(h.sessionId);
    const third = await turn(h, "three");
    expect(instructed).toBe(2);
    expect(summaryOf(third.blocks)).toEqual(["rules:instructions:ok", "rules:beforeTurn:ok"]);
  });

  test("a session resumed by a restarted process keeps its instructions", async () => {
    let instructed = 0;
    const rules = defineExtension({
      id: "rules",
      name: "Rules",
      instructions: () => {
        instructed += 1;
        return "Be brief.";
      },
    });
    const first = await harness([rules]);
    await turn(first, "one");
    await first.runtime.stop();

    const restarted = await harness([rules], { store: first.store, sessionId: first.sessionId });
    const input = await turn(restarted, "two");
    expect(instructed).toBe(1);
    expect(input.blocks).toEqual([]);
  });

  test("each extension gives its instructions once, and one that failed is not asked again", async () => {
    const calls: string[] = [];
    const h = await harness([
      defineExtension({
        id: "broken",
        name: "Broken",
        instructions: () => {
          calls.push("broken");
          throw new Error("no rules today");
        },
      }),
      defineExtension({
        id: "later",
        name: "Later",
        instructions: () => {
          calls.push("later");
          // Nothing to say yet: asked again next turn.
          return calls.filter((call) => call === "later").length > 1 ? "Now I know." : undefined;
        },
      }),
    ]);

    const first = await turn(h, "one");
    expect(first.blocks).toEqual([]);
    const second = await turn(h, "two");
    expect(second.blocks.map((block) => block.text)).toEqual(["Now I know."]);
    await turn(h, "three");
    expect(calls).toEqual(["broken", "later", "later"]);
    expect((await recordedBlocks(h)).map(summaryOf)).toEqual([
      ["broken:instructions:failed"],
      ["later:instructions:ok"],
    ]);
  });

  test("beforeTurn sees its own delivered blocks of the current epoch", async () => {
    const seen: Array<{ fresh: boolean; texts: string[] }> = [];
    const h = await harness([
      defineExtension({
        id: "counter",
        name: "Counter",
        beforeTurn: (ctx) => {
          seen.push({
            fresh: ctx.epoch.fresh,
            texts: ctx.epoch.blocks.map((block) => block.text),
          });
          return { text: `count ${ctx.epoch.blocks.length + 1}`, summary: { turn: ctx.turn.id } };
        },
      }),
      defineExtension({ id: "other", name: "Other", beforeTurn: () => ({ text: "other" }) }),
    ]);

    await turn(h, "one");
    await turn(h, "two");
    await h.runtime.turns.compact(h.sessionId);
    await turn(h, "three");
    expect(seen).toEqual([
      { fresh: true, texts: [] },
      { fresh: false, texts: ["count 1"] },
      { fresh: true, texts: [] },
    ]);
  });

  test("failures, timeouts and long text are recorded and the turn still runs", async () => {
    let aborted = false;
    const h = await harness([
      defineExtension({
        id: "failing",
        name: "Failing",
        beforeTurn: () => {
          throw new Error("boom");
        },
      }),
      defineExtension({
        id: "slow",
        name: "Slow",
        timeoutMs: 30,
        beforeTurn: (ctx) =>
          new Promise((resolve) => {
            ctx.signal.addEventListener("abort", () => {
              aborted = true;
              resolve({ text: "too late" });
            });
          }),
      }),
      defineExtension({
        id: "long",
        name: "Long",
        beforeTurn: () => ({ text: "x".repeat(5_000) }),
      }),
      defineExtension({ id: "quiet", name: "Quiet", beforeTurn: () => undefined }),
    ]);

    const input = await turn(h, "one");
    expect((await h.store.getLatestTurn(h.sessionId))?.status).toBe("completed");
    expect(aborted).toBe(true);
    const [recorded] = await recordedBlocks(h);
    expect(summaryOf(recorded ?? [])).toEqual([
      "failing:beforeTurn:failed",
      "slow:beforeTurn:timeout",
      "long:beforeTurn:truncated",
    ]);
    expect(recorded?.[0]?.error).toBe("boom");
    expect(input.blocks.map((block) => block.extension)).toEqual(["long"]);
    expect(input.blocks[0]?.text).toHaveLength(2_000 + "…(truncated)".length);
  });

  test("the extensions of a stage run at the same time and keep their order", async () => {
    const h = await harness([
      defineExtension({
        id: "slow",
        name: "Slow",
        beforeTurn: async () => {
          await Bun.sleep(150);
          return { text: "slow" };
        },
      }),
      defineExtension({
        id: "also-slow",
        name: "Also slow",
        instructions: async () => {
          await Bun.sleep(150);
          return "rules";
        },
        beforeTurn: async () => {
          await Bun.sleep(150);
          return { text: "also slow" };
        },
      }),
    ]);

    const startedAt = performance.now();
    const input = await turn(h, "one");
    expect(performance.now() - startedAt).toBeLessThan(400);
    expect(input.blocks.map((block) => block.text)).toEqual(["rules", "slow", "also slow"]);
  });

  test("afterTurn sees how the turn ended without holding up the session", async () => {
    const gate = Promise.withResolvers<void>();
    const observed: unknown[] = [];
    const h = await harness([
      defineExtension({
        id: "observer",
        name: "Observer",
        beforeTurn: (ctx) => ({ text: `about ${ctx.turn.input}` }),
        afterTurn: async (ctx) => {
          await gate.promise;
          observed.push({
            status: ctx.turn.status,
            output: ctx.turn.output,
            blocks: ctx.blocks.map((block) => block.text),
            origin: ctx.origin.stage,
          });
        },
      }),
    ]);

    await turn(h, "one");
    await turn(h, "two");
    expect(observed).toEqual([]);
    gate.resolve();
    await h.runtime.stop();
    expect(observed).toEqual([
      {
        status: "completed",
        output: "Fake runtime completed: one",
        blocks: ["about one"],
        origin: "afterTurn",
      },
      {
        status: "completed",
        output: "Fake runtime completed: two",
        blocks: ["about two"],
        origin: "afterTurn",
      },
    ]);
  });
});

describe("extension origin", () => {
  test("an artifact an extension creates belongs to the session and is announced there", async () => {
    const h = await harness([
      defineExtension({
        id: "reporter",
        name: "Reporter",
        beforeTurn: async (ctx) => {
          expect(ctx.origin).toMatchObject({ kind: "extension", extensionId: "reporter" });
          await ctx.artifacts.create({ kind: "report", content: "# ok" });
          return undefined;
        },
      }),
    ]);

    await turn(h, "one");
    const artifacts = await h.runtime.sessions.artifacts(h.sessionId);
    expect(artifacts.map((artifact) => artifact.kind)).toEqual(["report"]);
    const announced = await h.store.listEvents(h.sessionId, { types: ["artifact.created"] });
    expect(announced).toHaveLength(1);
  });
});

describe("extension loading", () => {
  test("project.yaml settings turn extensions off and are checked by their schema", async () => {
    const seen: unknown[] = [];
    const h = await harness(
      [
        defineExtension({
          id: "configured",
          name: "Configured",
          options: z.object({ prefix: z.string(), times: z.number().default(1) }),
          beforeTurn: (ctx) => {
            seen.push(ctx.extension.options);
            return undefined;
          },
        }),
        defineExtension({ id: "off", name: "Off", beforeTurn: () => ({ text: "off" }) }),
        defineExtension({
          id: "invalid",
          name: "Invalid",
          options: z.object({ level: z.number() }),
          beforeTurn: () => ({ text: "invalid" }),
        }),
      ],
      {
        project: {
          extensions: {
            configured: { prefix: ">" },
            off: { enabled: false },
            invalid: { level: "high" },
            missing: { enabled: true },
          },
        },
      },
    );

    expect(h.runtime.extensions.active().map((extension) => extension.id)).toEqual(["configured"]);
    await turn(h, "one");
    expect(seen).toEqual([{ prefix: ">", times: 1 }]);
    const errors = h.logs.filter((line) => line.includes('"level":"error"')).join("\n");
    expect(errors).toContain("invalid settings in project.yaml");
    expect(errors).toContain("configures an extension that does not exist");
  });

  test("an extension's tools are offered while it runs, and a taken name keeps it out", async () => {
    const lookup = defineTool({
      name: "lookup_notes",
      description: "Looks up notes",
      input: z.object({ query: z.string() }),
      run: async ({ query }) => ({ query }),
    });
    const clashing = defineTool({
      name: "send_notification",
      description: "Clashes with a built-in tool",
      input: z.object({}),
      run: async () => ({}),
    });
    const h = await harness([
      defineExtension({ id: "notes", name: "Notes", tools: [lookup] }),
      defineExtension({
        id: "clash",
        name: "Clash",
        tools: [clashing],
        beforeTurn: () => ({ text: "clash" }),
      }),
    ]);

    expect(h.runtime.extensions.active().map((extension) => extension.id)).toEqual(["notes"]);
    const offered = h.runtime.tools.list({}).find((tool) => tool.name === "lookup_notes");
    expect(offered?.source).toBe("extension");
    expect(h.runtime.tools.sourceOf("send_notification")).toBe("builtin");

    const off = await harness([defineExtension({ id: "notes", name: "Notes", tools: [lookup] })], {
      project: { extensions: { notes: { enabled: false } } },
    });
    expect(off.runtime.tools.sourceOf("lookup_notes")).toBeUndefined();
  });

  test("loads built-in, shared and project extensions in that order and reloads them", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "extension-files-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const shared = path.join(root, ".extensions");
    const projectDir = path.join(root, "ext-proj");
    await mkdir(shared, { recursive: true });
    await mkdir(path.join(projectDir, "extensions"), { recursive: true });
    const sdk = JSON.stringify(SDK_PATH);
    const source = (text: string, id = "") =>
      `import { defineExtension } from ${sdk};\nexport default defineExtension({ ${id}name: "x", beforeTurn: () => ({ text: ${JSON.stringify(text)} }) });\n`;
    await writeFile(path.join(shared, "shared-one.ts"), source("shared"));
    await writeFile(path.join(projectDir, "extensions", "b-project.ts"), source("project"));
    await writeFile(path.join(projectDir, "extensions", "a-broken.ts"), "export default {};\n");
    await writeFile(
      path.join(projectDir, "extensions", "c-duplicate.ts"),
      source("duplicate", 'id: "shared-one", '),
    );

    const h = await harness(
      [defineExtension({ id: "core", name: "Core", beforeTurn: () => ({ text: "built-in" }) })],
      { project: { projectDir }, sharedExtensionsDir: shared },
    );
    const input = await turn(h, "one");
    expect(input.blocks.map((block) => block.text)).toEqual(["built-in", "shared", "project"]);

    await writeFile(path.join(projectDir, "extensions", "d-new.ts"), source("new"));
    h.runtime.reloads.start();
    expect(await h.runtime.reloads.reload("extensions")).toBe(4);
    const after = await turn(h, "two");
    expect(after.blocks.map((block) => block.text)).toEqual([
      "built-in",
      "shared",
      "project",
      "new",
    ]);
  });

  test("the global project runs no extensions", async () => {
    const h = await harness(
      [defineExtension({ id: "core", name: "Core", beforeTurn: () => ({ text: "x" }) })],
      { project: { id: GLOBAL_PROJECT_ID, routing: { projectId: GLOBAL_PROJECT_ID } } },
    );
    expect(h.runtime.extensions.active()).toEqual([]);
  });
});

describe("session event queries", () => {
  test("list events of some types after a sequence, and the latest of some types", async () => {
    const store = new MemoryStore();
    const event = (sequence: number, type: string) => ({
      id: `evt_${sequence}`,
      projectId: "p",
      sessionId: "ses_q",
      sequence,
      type,
      runtime: "gateway",
      payload: {},
      createdAt: new Date().toISOString(),
      schemaVersion: 1,
    });
    for (const [sequence, type] of [
      [1, "session.started"],
      [2, "turn.context"],
      [3, "compaction.completed"],
      [4, "turn.context"],
      [5, "turn.completed"],
    ] as const) {
      await store.appendEvent(event(sequence, type));
    }
    const listed = await store.listEvents("ses_q", { after: 2, types: ["turn.context"] });
    expect(listed.map((item) => item.sequence)).toEqual([4]);
    expect((await store.listEvents("ses_q")).length).toBe(5);
    const latest = await store.latestEvent("ses_q", ["session.started", "compaction.completed"]);
    expect(latest?.sequence).toBe(3);
    expect(await store.latestEvent("ses_q", ["session.runtime_reset"])).toBeNull();
  });
});
