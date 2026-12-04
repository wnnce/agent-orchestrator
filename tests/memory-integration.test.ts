import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { FakeRuntime } from "../src/agents/runtime.ts";
import { ProjectManager } from "../src/application/project/manager.ts";
import { ProjectRuntime } from "../src/application/project/runtime.ts";
import { memoryExtension } from "../src/core/extensions/builtin/memory.ts";
import { MemoryPool } from "../src/core/memory/index.ts";
import type { ContextBlock, TurnInput } from "../src/domain/turn.ts";
import type { MemorySaveInput } from "../src/domain/memory.ts";
import type { ProjectConfig } from "../src/domain/types.ts";
import { ArtifactStore } from "../src/platform/artifacts/store.ts";
import type { AppConfig } from "../src/platform/config/config.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import { WorkspaceManager } from "../src/platform/workspace/workspace.ts";
import { testEventBus } from "./helpers/events.ts";

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const API_SOURCE = null;

const dockerMemory: MemorySaveInput = {
  title: "容器里 bun install 要挂 ~/.bun 缓存，否则每次重新下载",
  body: "在 docker 里跑 bun install 时，把 ~/.bun/install/cache 挂成卷，构建快很多。",
  keywords: ["docker"],
  newKeywords: [{ name: "docker", category: "部署" }],
  newCategories: [{ name: "部署", description: "部署、容器与发布" }],
};

function project(overrides: Partial<ProjectConfig> = {}): ProjectConfig {
  return {
    id: "mem-proj",
    displayName: "Memory",
    description: "test",
    routing: { projectId: "mem-proj" },
    repository: { url: "", baseBranch: "main" },
    runtime: { type: "fake" },
    ...overrides,
  };
}

async function harness(overrides: Partial<ProjectConfig> = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "memory-"));
  const store = new MemoryStore();
  const agent = new FakeRuntime();
  const runtime = new ProjectRuntime({
    eventBus: testEventBus(),
    project: project(overrides),
    store,
    agentRuntime: agent,
    workspaces: new WorkspaceManager(path.join(root, "workspaces")),
    artifacts: new ArtifactStore(path.join(root, "artifacts"), store),
    logger: new Logger({ sink: () => {} }),
    builtinExtensions: [memoryExtension],
  });
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  cleanups.push(() => runtime.stop());
  await runtime.memory.open();
  await runtime.extensions.load();
  const { sessionId, workspacePath } = await runtime.sessions.create();
  const turn = async (input: string): Promise<TurnInput> => {
    await runtime.turns.submit(sessionId, input);
    await runtime.turns.waitForIdle(sessionId);
    return agent.inputs.at(-1)!;
  };
  const tools = runtime.agentTools.forSession(sessionId, workspacePath ?? root, undefined);
  return { runtime, store, sessionId, turn, tools };
}

const stages = (blocks: readonly ContextBlock[]) =>
  blocks.map((block) => `${block.extension}:${block.stage}:${block.status}`);

describe("the memory extension", () => {
  test("gives the rules and directory once per epoch and recalls titles before turns", async () => {
    const h = await harness();
    const { hash } = await h.runtime.memory.save(dockerMemory, API_SOURCE);

    const first = await h.turn("docker 里 bun install 很慢，帮我看看");
    expect(stages(first.blocks)).toEqual(["memory:instructions:ok", "memory:beforeTurn:ok"]);
    const [instructions, recall] = first.blocks;
    expect(instructions!.text).toContain("You have a project memory");
    expect(instructions!.text).toContain("部署(1): docker(1)");
    expect(recall!.text).toContain(`[${hash}] ${dockerMemory.title} (docker)`);
    expect(recall!.text).not.toContain(dockerMemory.body!);
    expect(recall!.summary).toEqual({ recalled: [{ hash, score: expect.any(Number) }] });

    // Recalled once in this epoch: not again.
    const second = await h.turn("docker 里 bun install 还是很慢，再看看");
    expect(second.blocks).toEqual([]);

    await h.runtime.turns.compact(h.sessionId);
    const third = await h.turn("docker 里 bun install 还是很慢，再看看");
    expect(stages(third.blocks)).toEqual(["memory:instructions:ok", "memory:beforeTurn:ok"]);
  });

  test("says so when the memory is empty, and recalls nothing when told not to", async () => {
    const h = await harness({ extensions: { memory: { recall: { enabled: false } } } });
    const input = await h.turn("docker 里 bun install 很慢，帮我看看");
    expect(stages(input.blocks)).toEqual(["memory:instructions:ok"]);
    expect(input.blocks[0]!.text).toContain("The memory is empty so far");
  });

  test("an invalid setting leaves the extension out", async () => {
    const h = await harness({ extensions: { memory: { recall: { limit: 0 } } } });
    expect(h.runtime.extensions.active()).toEqual([]);
  });

  test("its tools save, read, search, browse and forget as the calling session", async () => {
    const h = await harness();
    const saved = await h.tools.call("memory_save", dockerMemory);
    expect(saved.ok).toBe(true);
    const { hash } = saved.data as { hash: string };

    const read = await h.tools.call("memory_read", { hashes: [hash] });
    expect(read.data).toMatchObject({ memories: [{ hash, version: 1, body: dockerMemory.body }] });
    const search = await h.tools.call("memory_search", { query: "缓存" });
    expect(search.data).toMatchObject({ hits: [{ hash }] });
    const browse = await h.tools.call("memory_browse", { name: "docker" });
    expect(browse.data).toMatchObject({ level: "keyword", memories: [{ hash }] });

    const wrong = await h.tools.call("memory_read", { hashes: ["0000000"] });
    expect(wrong).toMatchObject({ ok: false, error: "no memory 0000000" });

    const forgotten = await h.tools.call("memory_forget", { hash, version: 1, reason: "过时了" });
    expect(forgotten.data).toMatchObject({ status: "archived" });

    const [revision] = await h.store.agentMemory.listRevisions("mem-proj", hash);
    expect(revision!.source).toEqual({ originKind: "session", originId: h.sessionId });
  });
});

describe("project memory in the project runtime", () => {
  function manager() {
    const config: AppConfig = {
      port: 7070,
      host: "127.0.0.1",
      dataDir: "/tmp/memory-test-data",
      artifactDir: "/tmp/memory-test-artifacts",
      projectConfigPath: "/tmp/memory-test-projects",
      allowUnauthenticated: true,
      routerModel: "gpt-4o",
      routerBaseUrl: "http://localhost:8317/v1",
      logLevel: "info",
      feishu: { enabled: false },
    };
    const store = new MemoryStore();
    const logger = new Logger({ sink: () => {} });
    const projects = new ProjectManager([project()], store, config, logger);
    cleanups.push(() => projects.stop());
    return { store, projects };
  }

  test("a starting project loads its memory, and a reload reads the database again", async () => {
    const { store, projects } = manager();
    // Another pool on the same tables stands for rows written outside this runtime.
    const outside = new MemoryPool({
      projectId: "mem-proj",
      store: store.agentMemory,
      logger: new Logger({ sink: () => {} }),
    });
    await outside.save(dockerMemory, API_SOURCE);

    await projects.start();
    const pool = projects.memory("mem-proj");
    expect(pool.list({ limit: 10, offset: 0 }).total).toBe(1);

    await outside.save(
      { ...dockerMemory, title: "第二条 docker 记忆，写在运行时之外" },
      API_SOURCE,
    );
    expect(pool.list({ limit: 10, offset: 0 }).total).toBe(1);
    expect(await projects.reload("mem-proj", "memory")).toEqual({
      projectId: "mem-proj",
      kind: "memory",
      loadedCount: 2,
    });
    expect(pool.list({ limit: 10, offset: 0 }).total).toBe(2);
    expect(() => projects.memory("_global_")).toThrow(/no memory/);
  });
});
