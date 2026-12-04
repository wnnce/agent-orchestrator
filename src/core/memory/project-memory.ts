import { originRef, type Origin } from "../../domain/origin.ts";
import type { MemoryChangeSource } from "../../domain/memory.ts";
import type { ProjectMemory } from "../context/types.ts";
import type { MemoryPool } from "./pool.ts";

/** How much of a search query an event keeps. */
const QUERY_MAX = 200;

/** Who acts on the memory for `origin`: its kind and id, and the turn when there is one. */
export function memorySource(origin: Origin): MemoryChangeSource {
  const ref = originRef(origin);
  const turnId =
    origin.kind === "session" || origin.kind === "extension" ? origin.turnId : undefined;
  return { originKind: ref.kind, originId: ref.id, ...(turnId ? { turnId } : {}) };
}

/** The project's memory as `origin` uses it: every use is recorded for the metrics. */
export function projectMemory(pool: MemoryPool, origin: Origin): ProjectMemory {
  const source = memorySource(origin);
  const idsOf = (hashes: readonly string[]) =>
    hashes.flatMap((hash) => {
      const id = pool.memoryId(hash);
      return id === undefined ? [] : [id];
    });
  const memoryEvent = (kind: "read" | "saved" | "forgotten", hash: string) => ({
    kind,
    memoryId: pool.memoryId(hash) ?? null,
    source,
    data: null,
  });

  return {
    tree: () => pool.tree(),

    browse(name) {
      const result = pool.browse(name);
      pool.record({
        kind: "browse",
        memoryId: null,
        source,
        data: {
          level: result.level,
          target: name ?? null,
          memoryIds: result.level === "keyword" ? idsOf(result.memories.map((m) => m.hash)) : [],
        },
      });
      return result;
    },

    search(query, options) {
      const hits = pool.search(query, options);
      pool.record({
        kind: "search",
        memoryId: null,
        source,
        data: {
          query: query.slice(0, QUERY_MAX),
          keywords: options?.keywords ?? [],
          hits: hits.length,
          memoryIds: idsOf(hits.map((hit) => hit.hash)),
        },
      });
      return hits;
    },

    read(hashes) {
      const views = pool.read(hashes);
      for (const view of views) pool.record(memoryEvent("read", view.hash));
      return views;
    },

    async save(input) {
      const result = await pool.save(input, source);
      const similarTop = result.similarMemories[0]?.similarity;
      pool.record({
        ...memoryEvent("saved", result.hash),
        data: {
          op: input.hash === undefined ? "create" : "update",
          ...(similarTop !== undefined ? { similarTop } : {}),
        },
      });
      return result;
    },

    async forget(input) {
      const view = await pool.forget(input, source);
      pool.record(memoryEvent("forgotten", view.hash));
      return view;
    },
  };
}
