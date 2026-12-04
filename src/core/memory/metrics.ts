import type { MemoryEventRecord, MemorySummary } from "../../domain/memory.ts";
import type { MemorySnapshot } from "./snapshot.ts";

/** A new memory this alike an existing one (0 to 1) counts as a likely duplicate. */
export const DUPLICATE_SIMILARITY = 0.6;
/** A memory recalled this often without ever being read is probably badly titled. */
const NOISY_MIN_RECALLS = 5;
const LIST_LIMIT = 20;

/** How a memory an agent read was found. */
export type MemoryLookupPath = "recall" | "browse" | "search" | "direct";

/** How well the memory served the project's agents over a period. Rates are null without data. */
export interface MemoryMetrics {
  readonly days: number;
  readonly since: string;
  readonly recall: {
    /** Turns the memory extension looked for memories to recall in. */
    readonly runs: number;
    /** Runs skipped because the input was too short to search with. */
    readonly skipped: number;
    /** Runs that recalled at least one memory. */
    readonly triggered: number;
    readonly triggerRate: number | null;
    readonly recalled: number;
    /** Recalled memories the agent read in the same turn. */
    readonly adopted: number;
    readonly adoptionRate: number | null;
    /** Of the memories read in turns with a recall, the share recall had offered. */
    readonly coverage: number | null;
    /** The average rank (from 1) of the adopted memories. */
    readonly meanAdoptedRank: number | null;
  };
  readonly lookup: {
    readonly reads: number;
    readonly readsBy: Readonly<Record<MemoryLookupPath, number>>;
    readonly searches: number;
    readonly zeroResultSearches: number;
    readonly zeroResultRate: number | null;
    /** Of the memories searches returned, the share read in the same turn. */
    readonly searchAdoptionRate: number | null;
    readonly browses: {
      readonly root: number;
      readonly category: number;
      readonly keyword: number;
    };
    readonly recentZeroResultQueries: readonly string[];
  };
  readonly writes: {
    readonly created: number;
    readonly updated: number;
    readonly forgotten: number;
    /** Per hundred turns with a recall run. */
    readonly perHundredTurns: {
      readonly created: number;
      readonly updated: number;
      readonly forgotten: number;
    } | null;
    readonly duplicateSuspects: number;
    readonly duplicateSuspectRate: number | null;
  };
  readonly health: {
    readonly categories: number;
    readonly keywords: number;
    readonly memories: { readonly active: number; readonly archived: number };
    /** The share of keywords with a single active memory. */
    readonly singleMemoryKeywordRate: number | null;
    /** Active memories nothing recalled, listed, found or read in the period. */
    readonly dormant: readonly MemorySummary[];
    /** Memories recalled again and again but never read. */
    readonly noisy: readonly (MemorySummary & { readonly recalled: number })[];
  };
}

/** What one turn did with the memory. */
interface TurnUse {
  readonly recalled: Map<number, number>;
  readonly browsed: Set<number>;
  readonly searched: Set<number>;
  readonly read: Set<number>;
  recallRan: boolean;
}

/** Computes the metrics from a period's events and the pool as it is now. */
export function computeMemoryMetrics(
  events: readonly MemoryEventRecord[],
  snapshot: MemorySnapshot,
  period: { readonly days: number; readonly since: Date },
): MemoryMetrics {
  const turns = new Map<string, TurnUse>();
  const turnOf = (event: MemoryEventRecord): TurnUse | undefined => {
    const turnId = event.source.turnId;
    if (!turnId) return undefined;
    let use = turns.get(turnId);
    if (!use) {
      use = {
        recalled: new Map(),
        browsed: new Set(),
        searched: new Set(),
        read: new Set(),
        recallRan: false,
      };
      turns.set(turnId, use);
    }
    return use;
  };

  let runs = 0;
  let skipped = 0;
  let triggered = 0;
  let recalled = 0;
  let searches = 0;
  let zeroResultSearches = 0;
  let searchHits = 0;
  let directReads = 0;
  let created = 0;
  let updated = 0;
  let forgotten = 0;
  let duplicateSuspects = 0;
  const browses = { root: 0, category: 0, keyword: 0 };
  const zeroResultQueries: string[] = [];
  const recalls = new Map<number, number>();
  const reads = new Map<number, number>();
  const seen = new Set<number>();

  for (const event of events) {
    const use = turnOf(event);
    const data = event.data ?? {};
    switch (event.kind) {
      case "recall":
        runs++;
        if (data.skipped !== undefined) skipped++;
        else if (numberField(data, "hits") > 0) triggered++;
        if (use) use.recallRan = true;
        break;
      case "recalled":
        if (event.memoryId === null) break;
        recalled++;
        recalls.set(event.memoryId, (recalls.get(event.memoryId) ?? 0) + 1);
        seen.add(event.memoryId);
        use?.recalled.set(event.memoryId, event.rank ?? 0);
        break;
      case "browse": {
        const level = data.level;
        if (level === "root" || level === "category" || level === "keyword") browses[level]++;
        for (const id of idsField(data)) {
          seen.add(id);
          use?.browsed.add(id);
        }
        break;
      }
      case "search": {
        searches++;
        const ids = idsField(data);
        searchHits += ids.length;
        if (ids.length === 0) {
          zeroResultSearches++;
          if (typeof data.query === "string") zeroResultQueries.push(data.query);
        }
        for (const id of ids) {
          seen.add(id);
          use?.searched.add(id);
        }
        break;
      }
      case "read":
        if (event.memoryId === null) break;
        reads.set(event.memoryId, (reads.get(event.memoryId) ?? 0) + 1);
        seen.add(event.memoryId);
        if (use) use.read.add(event.memoryId);
        else directReads++;
        break;
      case "saved":
        if (data.op === "create") {
          created++;
          if (numberField(data, "similarTop") >= DUPLICATE_SIMILARITY) duplicateSuspects++;
        } else {
          updated++;
        }
        break;
      case "forgotten":
        forgotten++;
        break;
    }
  }

  const readsBy: Record<MemoryLookupPath, number> = {
    recall: 0,
    browse: 0,
    search: 0,
    direct: directReads,
  };
  let adopted = 0;
  let adoptedRankSum = 0;
  let readsInRecallTurns = 0;
  let searchAdopted = 0;
  for (const use of turns.values()) {
    for (const id of use.read) {
      const path: MemoryLookupPath = use.recalled.has(id)
        ? "recall"
        : use.browsed.has(id)
          ? "browse"
          : use.searched.has(id)
            ? "search"
            : "direct";
      readsBy[path]++;
      if (use.recallRan) readsInRecallTurns++;
      if (use.searched.has(id)) searchAdopted++;
    }
    for (const [id, rank] of use.recalled) {
      if (!use.read.has(id)) continue;
      adopted++;
      adoptedRankSum += rank;
    }
  }

  const memories = snapshot.allMemories();
  const active = memories.filter((memory) => memory.status === "active");
  const keywords = snapshot.categories().flatMap((category) => snapshot.keywordsIn(category.id));
  const perHundred = (count: number) => Math.round((count / runs) * 10_000) / 100;

  return {
    days: period.days,
    since: period.since.toISOString(),
    recall: {
      runs,
      skipped,
      triggered,
      triggerRate: rate(triggered, runs - skipped),
      recalled,
      adopted,
      adoptionRate: rate(adopted, recalled),
      coverage: rate(readsBy.recall, readsInRecallTurns),
      meanAdoptedRank: adopted > 0 ? Math.round((adoptedRankSum / adopted) * 100) / 100 : null,
    },
    lookup: {
      reads: [...reads.values()].reduce((sum, count) => sum + count, 0),
      readsBy,
      searches,
      zeroResultSearches,
      zeroResultRate: rate(zeroResultSearches, searches),
      searchAdoptionRate: rate(searchAdopted, searchHits),
      browses,
      recentZeroResultQueries: zeroResultQueries.slice(-LIST_LIMIT).reverse(),
    },
    writes: {
      created,
      updated,
      forgotten,
      perHundredTurns:
        runs > 0
          ? {
              created: perHundred(created),
              updated: perHundred(updated),
              forgotten: perHundred(forgotten),
            }
          : null,
      duplicateSuspects,
      duplicateSuspectRate: rate(duplicateSuspects, created),
    },
    health: {
      categories: snapshot.categories().length,
      keywords: keywords.length,
      memories: { active: active.length, archived: memories.length - active.length },
      singleMemoryKeywordRate: rate(
        keywords.filter((keyword) => snapshot.memoriesUnder(keyword.id).length === 1).length,
        keywords.length,
      ),
      dormant: active
        .filter((memory) => !seen.has(memory.id))
        .slice(0, LIST_LIMIT)
        .map((memory) => snapshot.summary(memory)),
      noisy: active
        .filter(
          (memory) => (recalls.get(memory.id) ?? 0) >= NOISY_MIN_RECALLS && !reads.has(memory.id),
        )
        .sort((a, b) => (recalls.get(b.id) ?? 0) - (recalls.get(a.id) ?? 0))
        .slice(0, LIST_LIMIT)
        .map((memory) => ({ ...snapshot.summary(memory), recalled: recalls.get(memory.id) ?? 0 })),
    },
  };
}

function rate(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 1000 : null;
}

function numberField(data: Readonly<Record<string, unknown>>, key: string): number {
  const value = data[key];
  return typeof value === "number" ? value : 0;
}

function idsField(data: Readonly<Record<string, unknown>>): number[] {
  const value = data.memoryIds;
  return Array.isArray(value) ? value.filter((id): id is number => typeof id === "number") : [];
}
