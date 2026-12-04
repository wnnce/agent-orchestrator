import { describe, expect, test } from "bun:test";
import { ConflictError, NotFoundError, ValidationError } from "../src/domain/errors.ts";
import type { MemoryEventRecord, MemorySaveInput } from "../src/domain/memory.ts";
import type { Origin } from "../src/domain/origin.ts";
import { MemoryPool, tokenize } from "../src/core/memory/index.ts";
import { computeMemoryMetrics } from "../src/core/memory/metrics.ts";
import { MemorySnapshot } from "../src/core/memory/snapshot.ts";
import { MemoryEventBuffer } from "../src/core/memory/event-buffer.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { MemoryAgentMemoryStore } from "../src/platform/persistence/memory/agent-memory-store.ts";
import type { AgentMemoryStore } from "../src/platform/persistence/types.ts";
import { testMemory } from "./helpers/memory.ts";

const session = (turnId?: string): Origin => ({
  kind: "session",
  sessionId: "ses_1",
  ...(turnId ? { turnId } : {}),
});
const SOURCE = { originKind: "session", originId: "ses_1", turnId: "turn_1" } as const;

/** A first memory, creating the category 部署 and the keyword docker. */
const dockerMemory: MemorySaveInput = {
  title: "容器里 bun install 要挂 ~/.bun 缓存，否则每次重新下载",
  body: "在 docker 里跑 bun install 时，把 ~/.bun/install/cache 挂成卷，构建快很多。",
  keywords: ["docker"],
  newKeywords: [{ name: "docker", category: "部署" }],
  newCategories: [{ name: "部署", description: "部署、容器与发布" }],
};

async function poolWith(...inputs: MemorySaveInput[]) {
  const harness = testMemory();
  const hashes: string[] = [];
  for (const input of inputs) hashes.push((await harness.pool.save(input, SOURCE)).hash);
  return { ...harness, hashes };
}

describe("tokenize", () => {
  test("splits words, keeps joined words with their parts and pairs adjacent Chinese characters", () => {
    const terms = tokenize("Run db:generate 部署缓存");
    expect(terms).toContain("run");
    expect(terms).toContain("db:generate");
    expect(terms).toContain("generate");
    // The segmenter does not know 缓存; the character pairs find it.
    expect(terms).toContain("缓存");
    expect(terms).toContain("部署");
  });

  test("leaves out single Chinese characters, one-letter words and stopwords", () => {
    expect(tokenize("好 a the 我们")).toEqual([]);
  });
});

describe("memory writes", () => {
  test("creating a memory creates its declared category and keyword and records a revision", async () => {
    const { pool, store, hashes } = await poolWith(dockerMemory);
    const [hash] = hashes;
    expect(hash).toMatch(/^[0-9a-f]{7}$/);

    const view = pool.get(hash!);
    expect(view).toMatchObject({ version: 1, status: "active", keywords: ["docker"] });
    expect(view.categories).toEqual({ docker: "部署" });
    expect(pool.browse()).toMatchObject({
      level: "root",
      categories: [{ name: "部署", keywordCount: 1, memoryCount: 1 }],
    });

    const revisions = await store.listRevisions("demo", hash!);
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({
      op: "create",
      version: 1,
      snapshot: { keywords: ["docker"], status: "active" },
      source: SOURCE,
    });
  });

  test("an unknown keyword must be declared, and the error names the closest ones", async () => {
    const { pool } = await poolWith(dockerMemory);
    const save = pool.save({ ...dockerMemory, keywords: ["dockr"], newKeywords: [] }, SOURCE);
    await expect(save).rejects.toThrow(ValidationError);
    await expect(save).rejects.toThrow(/closest: docker/);
  });

  test("memories hang under keywords only, never under a category", async () => {
    const { pool } = await poolWith(dockerMemory);
    await expect(pool.save({ ...dockerMemory, keywords: ["部署"] }, SOURCE)).rejects.toThrow(
      /is a category; use one of its keywords \(docker\)/,
    );
  });

  test("a new keyword needs an existing or declared category, and a new category a description", async () => {
    const { pool } = testMemory();
    await expect(pool.save({ ...dockerMemory, newCategories: [] }, SOURCE)).rejects.toThrow(
      /category "部署" does not exist/,
    );
    await expect(
      pool.save({ ...dockerMemory, newCategories: [{ name: "部署", description: " " }] }, SOURCE),
    ).rejects.toThrow(ValidationError);
  });

  test("names are normalized, and a declared node that exists is used as it is", async () => {
    const { pool, hashes } = await poolWith(dockerMemory, {
      title: "nginx reload 前先 nginx -t，配置错误会让服务挂掉",
      body: "改完配置先测试。",
      keywords: ["Docker", "NGINX"],
      newKeywords: [
        { name: "Docker", category: "其他" },
        { name: "NGINX", category: "部署" },
      ],
    });
    expect(pool.get(hashes[1]!).keywords).toEqual(["docker", "nginx"]);
    expect(pool.tree().categories.map((category) => category.name)).toEqual(["部署"]);
  });

  test("an update needs the current version, and a stale one gets the current content", async () => {
    const { pool, hashes } = await poolWith(dockerMemory);
    const hash = hashes[0]!;
    await expect(pool.save({ hash, title: "changed title here" }, SOURCE)).rejects.toThrow(
      /pass its version/,
    );

    const updated = await pool.save({ hash, version: 1, body: "新的正文" }, SOURCE);
    expect(updated.version).toBe(2);
    expect(pool.get(hash)).toMatchObject({
      version: 2,
      body: "新的正文",
      title: dockerMemory.title,
    });

    const stale = pool.save({ hash, version: 1, body: "again" }, SOURCE);
    await expect(stale).rejects.toThrow(ConflictError);
    await expect(stale).rejects.toThrow(/at version 2, not 1; it now reads: .*新的正文/);
  });

  test("two writers of the same version: the second gets a conflict", async () => {
    const { pool, hashes } = await poolWith(dockerMemory);
    const hash = hashes[0]!;
    const results = await Promise.allSettled([
      pool.save({ hash, version: 1, body: "first" }, SOURCE),
      pool.save({ hash, version: 1, body: "second" }, SOURCE),
    ]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected"]);
    expect(pool.get(hash).body).toBe("first");
  });

  test("two memories creating the same keyword at once make one keyword and two hashes", async () => {
    const { pool } = testMemory();
    const [a, b] = await Promise.all([
      pool.save(dockerMemory, SOURCE),
      pool.save({ ...dockerMemory, title: "另一条关于 docker 的记忆，标题不同" }, SOURCE),
    ]);
    expect(a.hash).not.toBe(b.hash);
    expect(a.created).toEqual({ categories: ["部署"], keywords: ["docker"] });
    expect(b.created).toEqual({ categories: [], keywords: [] });
    expect(pool.tree().categories[0]?.keywords).toHaveLength(1);
  });

  test("forgetting archives: the memory leaves search and reading but stays for people", async () => {
    const { pool, store, hashes } = await poolWith(dockerMemory);
    const hash = hashes[0]!;
    await pool.forget({ hash, version: 1, reason: "不再用 docker" }, SOURCE);

    expect(pool.search("docker 缓存")).toEqual([]);
    expect(() => pool.read([hash])).toThrow(/archived/);
    expect(pool.get(hash)).toMatchObject({ status: "archived", version: 2 });
    await expect(pool.save({ hash, version: 2, body: "x" }, SOURCE)).rejects.toThrow(/archived/);
    const [revision] = await store.listRevisions("demo", hash);
    expect(revision).toMatchObject({ op: "archive", reason: "不再用 docker" });

    await pool.edit(hash, { version: 2, status: "active" });
    expect(pool.search("docker 缓存").map((hit) => hit.hash)).toEqual([hash]);
    expect((await store.listRevisions("demo", hash))[0]?.op).toBe("restore");
  });

  test("a failed commit leaves the snapshot as it was", async () => {
    const failing = storeWith(new MemoryAgentMemoryStore(), {
      transaction: () => Promise.reject(new Error("database is down")),
    });
    const pool = new MemoryPool({
      projectId: "demo",
      store: failing,
      logger: new Logger({ sink: () => {} }),
    });
    await expect(pool.save(dockerMemory, SOURCE)).rejects.toThrow("database is down");
    expect(pool.tree()).toEqual({ categories: [], memories: { active: 0, archived: 0 } });
  });

  test("readers see the state before a write until the write is committed", async () => {
    const store = new MemoryAgentMemoryStore();
    const gate = Promise.withResolvers<void>();
    const gated = storeWith(store, {
      transaction: async (work) => {
        await gate.promise;
        return store.transaction(work);
      },
    });
    const pool = new MemoryPool({
      projectId: "demo",
      store: gated,
      logger: new Logger({ sink: () => {} }),
    });
    const saving = pool.save(dockerMemory, SOURCE);
    await Promise.resolve();
    expect(pool.search("docker")).toEqual([]);
    gate.resolve();
    const { hash } = await saving;
    expect(pool.search("docker").map((hit) => hit.hash)).toEqual([hash]);
  });

  test("a new hash avoids those in use and those of deleted memories", async () => {
    const hashes = ["aaaaaaa", "aaaaaaa", "bbbbbbb", "aaaaaaa", "bbbbbbb", "ccccccc"];
    const { pool } = testMemory("demo", { newHash: () => hashes.shift()! });
    const first = await pool.save(dockerMemory, SOURCE);
    const second = await pool.save(
      { ...dockerMemory, title: "第二条 docker 记忆，标题不一样" },
      SOURCE,
    );
    expect([first.hash, second.hash]).toEqual(["aaaaaaa", "bbbbbbb"]);

    await pool.delete("aaaaaaa", 1);
    const third = await pool.save(
      { ...dockerMemory, title: "第三条 docker 记忆，标题不一样" },
      SOURCE,
    );
    expect(third.hash).toBe("ccccccc");
  });

  test("a wrong hash is reported, never taken for another memory", async () => {
    const { pool } = await poolWith(dockerMemory);
    expect(() => pool.read(["0000000"])).toThrow(NotFoundError);
  });

  test("deleting removes the memory for good but keeps its revisions, also after a reload", async () => {
    const { pool, store, hashes } = await poolWith(dockerMemory);
    const hash = hashes[0]!;
    await expect(pool.delete(hash, 2)).rejects.toThrow(ConflictError);
    await pool.delete(hash, 1);
    expect(() => pool.get(hash)).toThrow(NotFoundError);
    expect((await store.listRevisions("demo", hash)).map((revision) => revision.op)).toEqual([
      "delete",
      "create",
    ]);

    const reloaded = await store.loadPool("demo");
    expect(reloaded.memories).toEqual([]);
    expect(reloaded.deletedHashes).toEqual([hash]);
  });

  test("a reloaded pool is the same as the one that was written", async () => {
    const { pool, store } = await poolWith(dockerMemory, {
      title: "nginx reload 前先 nginx -t，配置错误会让服务挂掉",
      body: "先测试配置。",
      keywords: ["nginx", "docker"],
      newKeywords: [{ name: "nginx", category: "部署" }],
    });
    const before = { tree: pool.tree(), list: pool.list({ limit: 50, offset: 0 }) };
    const reloaded = new MemoryPool({
      projectId: "demo",
      store,
      logger: new Logger({ sink: () => {} }),
    });
    await reloaded.open();
    expect({ tree: reloaded.tree(), list: reloaded.list({ limit: 50, offset: 0 }) }).toEqual(
      before,
    );
    expect(await pool.reload()).toBe(2);
  });
});

describe("memory directory maintenance", () => {
  test("renaming a keyword renames it everywhere and keeps search working", async () => {
    const { pool, hashes } = await poolWith(dockerMemory);
    await pool.updateNode("docker", { name: "container", description: "容器" });
    expect(pool.get(hashes[0]!).keywords).toEqual(["container"]);
    expect(pool.search("container").map((hit) => hit.hash)).toEqual(hashes);
    expect(() => pool.browse("docker")).toThrow(NotFoundError);
  });

  test("a category keeps its description and cannot move; a keyword moves to another category", async () => {
    const { pool, hashes } = await poolWith(dockerMemory);
    await pool.createCategory("运维", "线上运维");
    await expect(pool.updateNode("部署", { description: null })).rejects.toThrow(/description/);
    await expect(pool.updateNode("部署", { category: "运维" })).rejects.toThrow(/cannot be moved/);
    await pool.updateNode("docker", { category: "运维" });
    expect(pool.get(hashes[0]!).categories).toEqual({ docker: "运维" });
  });

  test("merging a keyword moves its memories, bumps their versions and keeps its name as an alias", async () => {
    const { pool, store, hashes } = await poolWith(dockerMemory, {
      title: "podman 和 docker 的 compose 文件可以通用",
      body: "大部分字段兼容。",
      keywords: ["podman"],
      newKeywords: [{ name: "podman", category: "部署" }],
    });
    await expect(pool.mergeNode("podman", "部署")).rejects.toThrow(/same level/);
    const merged = await pool.mergeNode("podman", "docker");
    expect(merged.aliases).toEqual(["podman"]);
    expect(pool.get(hashes[1]!)).toMatchObject({ keywords: ["docker"], version: 2 });
    expect((await store.listRevisions("demo", hashes[1]!))[0]).toMatchObject({
      op: "update",
      reason: "merged keyword podman into docker",
      snapshot: { keywords: ["docker"] },
    });

    // Writing with the old name lands on the keyword it was merged into.
    const saved = await pool.save(
      { ...dockerMemory, title: "用旧名字 podman 写入会落到 docker 上", keywords: ["podman"] },
      SOURCE,
    );
    expect(pool.get(saved.hash).keywords).toEqual(["docker"]);
    expect(pool.browse("podman")).toMatchObject({ level: "keyword", keyword: { name: "docker" } });
  });

  test("only empty nodes are deleted, and their names may be used again", async () => {
    const { pool, hashes } = await poolWith(dockerMemory);
    await expect(pool.deleteNode("docker")).rejects.toThrow(/still has 1 memories/);
    await expect(pool.deleteNode("部署")).rejects.toThrow(/still has 1 keywords/);
    await pool.delete(hashes[0]!, 1);
    await pool.deleteNode("docker");
    await pool.deleteNode("部署");
    expect(pool.tree().categories).toEqual([]);
    await pool.save(dockerMemory, SOURCE);
    expect(pool.tree().categories.map((category) => category.name)).toEqual(["部署"]);
  });
});

describe("memory search and recall", () => {
  const nginxMemory: MemorySaveInput = {
    title: "nginx reload 前先跑 nginx -t 检查配置",
    body: "配置写错时直接 reload 会让服务挂掉，所以先测试。",
    keywords: ["nginx"],
    newKeywords: [{ name: "nginx", category: "部署" }],
  };
  const schemaMemory: MemorySaveInput = {
    title: "改了 schema.ts 之后要运行 db:generate 生成迁移",
    body: "迁移文件和 meta 快照一起提交，不要手改快照。docker 里也一样。",
    keywords: ["database"],
    newKeywords: [{ name: "database", category: "开发" }],
    newCategories: [{ name: "开发", description: "本地开发约定" }],
  };

  test("finds Chinese and English words, ranks title matches first and filters by keyword", async () => {
    const { pool, hashes } = await poolWith(dockerMemory, nginxMemory, schemaMemory);
    const [docker, nginx, schema] = hashes as [string, string, string];
    expect(pool.search("缓存").map((hit) => hit.hash)).toEqual([docker]);
    expect(pool.search("db:generate").map((hit) => hit.hash)).toEqual([schema]);
    // docker is in the title of one memory and the body of another.
    expect(pool.search("docker").map((hit) => hit.hash)).toEqual([docker, schema]);
    expect(pool.search("docker", { keywords: ["database"] }).map((hit) => hit.hash)).toEqual([
      schema,
    ]);
    expect(pool.search("配置").map((hit) => hit.hash)).toEqual([nginx]);
    expect(() => pool.search("docker", { keywords: ["部署"] })).toThrow(/is a category/);
  });

  test("gives a snippet only when the body matched", async () => {
    const { pool } = await poolWith(dockerMemory, schemaMemory);
    const [titleHit] = pool.search("db:generate");
    const [bodyHit] = pool.search("快照");
    expect(titleHit?.snippet).toBeUndefined();
    expect(bodyHit?.snippet).toContain("快照");
  });

  test("a query naming a keyword favours the memories under it", async () => {
    const { pool, hashes } = await poolWith(dockerMemory, schemaMemory);
    const ranked = pool.search("database 怎么回事");
    expect(ranked[0]?.hash).toBe(hashes[1]);
  });

  test("recall skips short inputs, keeps strong matches only and leaves out excluded ones", async () => {
    const { pool, hashes } = await poolWith(dockerMemory, nginxMemory, schemaMemory);
    expect(pool.recall("继续", { limit: 3 })).toEqual({ hits: [], skipped: "short_input" });

    const { hits } = pool.recall("nginx reload 之后服务挂掉了怎么办", { limit: 3 });
    expect(hits.map((hit) => hit.hash)).toEqual([hashes[1]!]);
    expect(hits[0]).toMatchObject({ keywords: ["nginx"] });

    expect(
      pool.recall("nginx reload 之后服务挂掉了怎么办", { limit: 3, exclude: [hashes[1]!] }).hits,
    ).toEqual([]);
    expect(pool.recall("完全无关的一句话，讨论天气和午饭", { limit: 3 }).hits).toEqual([]);
  });

  test("a new memory much like an existing one is pointed out", async () => {
    const { pool, hashes } = await poolWith(dockerMemory);
    const result = await pool.save(
      { ...dockerMemory, body: `${dockerMemory.body} 补充一句。` },
      SOURCE,
    );
    expect(result.similarMemories.map((memory) => memory.hash)).toEqual([hashes[0]!]);
    expect(result.similarMemories[0]!.similarity).toBeGreaterThan(0.6);
  });

  test("a new name close to an existing one is pointed out", async () => {
    const { pool } = await poolWith(dockerMemory);
    const result = await pool.save(
      {
        ...dockerMemory,
        title: "docker-compose 的 healthcheck 要写在服务里",
        keywords: ["docker-compose"],
        newKeywords: [{ name: "docker-compose", category: "部署" }],
      },
      SOURCE,
    );
    expect(result.similarNames).toEqual({ "docker-compose": ["docker"] });
  });
});

describe("memory events", () => {
  test("each use through a context is recorded with its source", async () => {
    const { pool, store, memory, hashes } = await poolWith(dockerMemory);
    const ctx = memory(session("turn_9"));
    const id = pool.memoryId(hashes[0]!);

    ctx.recall("docker 里 bun install 很慢", { limit: 3 });
    ctx.search("缓存");
    ctx.browse("docker");
    ctx.read(hashes);
    await pool.flushEvents();

    const events = store.events.map((event) => ({
      kind: event.kind,
      memoryId: event.memoryId,
      rank: event.rank,
      data: event.data,
    }));
    expect(events).toEqual([
      { kind: "recall", memoryId: null, rank: null, data: { hits: 1 } },
      { kind: "recalled", memoryId: id!, rank: 1, data: null },
      {
        kind: "search",
        memoryId: null,
        rank: null,
        data: { query: "缓存", keywords: [], hits: 1, memoryIds: [id!] },
      },
      {
        kind: "browse",
        memoryId: null,
        rank: null,
        data: { level: "keyword", target: "docker", memoryIds: [id!] },
      },
      { kind: "read", memoryId: id!, rank: null, data: null },
    ]);
    for (const event of store.events) {
      expect(event.source).toEqual({ originKind: "session", originId: "ses_1", turnId: "turn_9" });
    }
  });

  test("the buffer writes a full batch at once and the rest after a delay", async () => {
    const store = new MemoryAgentMemoryStore();
    const buffer = new MemoryEventBuffer({
      projectId: "demo",
      store,
      logger: new Logger({ sink: () => {} }),
      now: () => new Date(),
      batchSize: 2,
      maxDelayMs: 10,
    });
    buffer.push(event("read"));
    expect(buffer.pending).toBe(1);
    buffer.push(event("read"));
    await buffer.flush();
    expect(store.events).toHaveLength(2);

    buffer.push(event("search"));
    await Bun.sleep(30);
    expect(store.events).toHaveLength(3);
    expect(buffer.pending).toBe(0);
  });

  test("a failed write keeps the events for the next one, dropping the oldest beyond capacity", async () => {
    const store = new MemoryAgentMemoryStore();
    let failing = true;
    const lines: string[] = [];
    const buffer = new MemoryEventBuffer({
      projectId: "demo",
      store: storeWith(store, {
        appendEvents: async (events) => {
          if (failing) throw new Error("database is down");
          await store.appendEvents(events);
        },
      }),
      logger: new Logger({ sink: (line) => lines.push(line) }),
      now: () => new Date(),
      batchSize: 100,
      maxDelayMs: 1_000,
      capacity: 2,
    });
    buffer.push(event("read", "2026-12-01T00:00:00.000Z"));
    buffer.push(event("search", "2026-12-01T00:00:01.000Z"));
    await buffer.flush();
    expect(buffer.pending).toBe(2);
    expect(lines.some((line) => line.includes("could not store memory events"))).toBe(true);

    buffer.push(event("browse", "2026-12-01T00:00:02.000Z"));
    failing = false;
    await buffer.stop();
    expect(store.events.map((stored) => stored.kind)).toEqual(["search", "browse"]);
    expect(lines.some((line) => line.includes("memory events dropped"))).toBe(true);
  });

  test("stored events past their retention are deleted once a day", async () => {
    const store = new MemoryAgentMemoryStore();
    await store.appendEvents([event("read", "2026-08-01T00:00:00.000Z")]);
    const buffer = new MemoryEventBuffer({
      projectId: "demo",
      store,
      logger: new Logger({ sink: () => {} }),
      now: () => new Date("2026-12-04T00:00:00.000Z"),
    });
    buffer.push(event("search", "2026-12-04T00:00:00.000Z"));
    await buffer.flush();
    expect(store.events.map((stored) => stored.kind)).toEqual(["search"]);
  });
});

describe("memory metrics", () => {
  test("attributes reads within a turn to recall, browsing or search, and counts writes", async () => {
    const { pool, store, hashes } = await poolWith(dockerMemory, {
      title: "nginx reload 前先跑 nginx -t 检查配置",
      body: "先测试配置。",
      keywords: ["nginx"],
      newKeywords: [{ name: "nginx", category: "部署" }],
    });
    const [docker, nginx] = hashes.map((hash) => pool.memoryId(hash)!);
    const at = "2026-12-03T00:00:00.000Z";
    const inTurn = (turnId: string, rest: Partial<MemoryEventRecord>): MemoryEventRecord => ({
      ...event("read", at),
      source: { originKind: "session", originId: "ses_1", turnId },
      ...rest,
    });
    const events: MemoryEventRecord[] = [
      // Turn 1: both recalled, docker read.
      inTurn("t1", { kind: "recall", data: { hits: 2 } }),
      inTurn("t1", { kind: "recalled", memoryId: docker!, rank: 1 }),
      inTurn("t1", { kind: "recalled", memoryId: nginx!, rank: 2 }),
      inTurn("t1", { kind: "read", memoryId: docker! }),
      // Turn 2: nothing recalled; nginx found by an empty then a good search, and read.
      inTurn("t2", { kind: "recall", data: { hits: 0 } }),
      inTurn("t2", { kind: "search", data: { query: "反向代理", hits: 0, memoryIds: [] } }),
      inTurn("t2", { kind: "search", data: { query: "nginx", hits: 1, memoryIds: [nginx!] } }),
      inTurn("t2", { kind: "read", memoryId: nginx! }),
      // Turn 3: too short; a new memory much like an existing one.
      inTurn("t3", { kind: "recall", data: { hits: 0, skipped: "short_input" } }),
      inTurn("t3", { kind: "saved", memoryId: docker!, data: { op: "create", similarTop: 0.8 } }),
    ];
    const metrics = computeMemoryMetrics(events, await snapshotOf(store), {
      days: 30,
      since: new Date("2026-11-04T00:00:00.000Z"),
    });

    expect(metrics.recall).toEqual({
      runs: 3,
      skipped: 1,
      triggered: 1,
      triggerRate: 0.5,
      recalled: 2,
      adopted: 1,
      adoptionRate: 0.5,
      coverage: 0.5,
      meanAdoptedRank: 1,
    });
    expect(metrics.lookup).toMatchObject({
      reads: 2,
      readsBy: { recall: 1, browse: 0, search: 1, direct: 0 },
      searches: 2,
      zeroResultRate: 0.5,
      searchAdoptionRate: 1,
      recentZeroResultQueries: ["反向代理"],
    });
    expect(metrics.writes).toMatchObject({
      created: 1,
      duplicateSuspects: 1,
      duplicateSuspectRate: 1,
    });
    expect(metrics.health).toMatchObject({
      categories: 1,
      keywords: 2,
      memories: { active: 2, archived: 0 },
      singleMemoryKeywordRate: 1,
      dormant: [],
    });
  });

  test("lists memories recalled often but never read, and those nothing touched", async () => {
    const { pool, store, hashes } = await poolWith(dockerMemory, {
      title: "nginx reload 前先跑 nginx -t 检查配置",
      body: "先测试配置。",
      keywords: ["nginx"],
      newKeywords: [{ name: "nginx", category: "部署" }],
    });
    const docker = pool.memoryId(hashes[0]!)!;
    const recalled = Array.from({ length: 5 }, (_, i) => ({
      ...event("recalled", "2026-12-03T00:00:00.000Z"),
      memoryId: docker,
      source: { originKind: "session" as const, originId: "ses_1", turnId: `t${i}` },
    }));
    const metrics = computeMemoryMetrics(recalled, await snapshotOf(store), {
      days: 7,
      since: new Date("2026-11-27T00:00:00.000Z"),
    });
    expect(metrics.health.noisy).toMatchObject([{ hash: hashes[0], recalled: 5 }]);
    expect(metrics.health.dormant.map((memory) => memory.hash)).toEqual([hashes[1]!]);
  });

  test("the pool computes metrics from its stored events", async () => {
    const { pool, memory, hashes } = await poolWith(dockerMemory);
    memory(session("turn_1")).read(hashes);
    await pool.flushEvents();
    const metrics = await pool.metrics(500);
    expect(metrics.days).toBe(90);
    expect(metrics.lookup.reads).toBe(1);
  });
});

function event(
  kind: MemoryEventRecord["kind"],
  createdAt = new Date().toISOString(),
): MemoryEventRecord {
  return {
    projectId: "demo",
    kind,
    memoryId: null,
    source: { originKind: "session", originId: "ses_1" },
    rank: null,
    score: null,
    data: null,
    createdAt,
  };
}

/** `store` with some of its methods replaced. */
function storeWith(
  store: MemoryAgentMemoryStore,
  overrides: Partial<AgentMemoryStore>,
): AgentMemoryStore {
  return {
    loadPool: (projectId) => store.loadPool(projectId),
    transaction: (work) => store.transaction(work),
    listRevisions: (projectId, hash) => store.listRevisions(projectId, hash),
    appendEvents: (events) => store.appendEvents(events),
    listEvents: (projectId, since) => store.listEvents(projectId, since),
    deleteEventsBefore: (projectId, before) => store.deleteEventsBefore(projectId, before),
    ...overrides,
  };
}

/** The pool as its store has it. */
async function snapshotOf(store: AgentMemoryStore): Promise<MemorySnapshot> {
  return new MemorySnapshot(await store.loadPool("demo"));
}
