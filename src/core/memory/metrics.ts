import type { MemoryEventRecord, MemorySummary } from "../../domain/memory.ts";
import type { MemorySnapshot } from "./snapshot.ts";

/** A new memory this alike an existing one (0 to 1) counts as a likely duplicate. */
export const DUPLICATE_SIMILARITY = 0.6;
/** A memory searches found this often without it ever being read is probably badly titled. */
const NOISY_MIN_FINDS = 5;
const LIST_LIMIT = 20;

/** How a memory an agent read was found. */
export type MemoryLookupPath = "browse" | "search" | "direct";

/** How well the memory served the project's agents over a period. Rates are null without data. */
export interface MemoryMetrics {
  readonly days: number;
  readonly since: string;
  readonly lookup: {
    /** Turns that browsed, searched or read the memory. */
    readonly turns: number;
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
    readonly duplicateSuspects: number;
    readonly duplicateSuspectRate: number | null;
  };
  readonly health: {
    readonly categories: number;
    readonly keywords: number;
    readonly memories: { readonly active: number; readonly archived: number };
    /** The share of keywords with a single active memory. */
    readonly singleMemoryKeywordRate: number | null;
    /** Active memories nothing listed, found or read in the period. */
    readonly dormant: readonly MemorySummary[];
    /** Memories searches found again and again but nobody read. */
    readonly noisy: readonly (MemorySummary & { readonly found: number })[];
  };
}

/** What one turn did with the memory. */
interface TurnUse {
  readonly browsed: Set<number>;
  readonly searched: Set<number>;
  readonly read: Set<number>;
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
      use = { browsed: new Set(), searched: new Set(), read: new Set() };
      turns.set(turnId, use);
    }
    return use;
  };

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
  const finds = new Map<number, number>();
  const reads = new Map<number, number>();
  const seen = new Set<number>();

  for (const event of events) {
    const data = event.data ?? {};
    switch (event.kind) {
      case "browse": {
        const use = turnOf(event);
        const level = data.level;
        if (level === "root" || level === "category" || level === "keyword") browses[level]++;
        for (const id of idsField(data)) {
          seen.add(id);
          use?.browsed.add(id);
        }
        break;
      }
      case "search": {
        const use = turnOf(event);
        searches++;
        const ids = idsField(data);
        searchHits += ids.length;
        if (ids.length === 0) {
          zeroResultSearches++;
          if (typeof data.query === "string") zeroResultQueries.push(data.query);
        }
        for (const id of ids) {
          seen.add(id);
          finds.set(id, (finds.get(id) ?? 0) + 1);
          use?.searched.add(id);
        }
        break;
      }
      case "read": {
        if (event.memoryId === null) break;
        const use = turnOf(event);
        reads.set(event.memoryId, (reads.get(event.memoryId) ?? 0) + 1);
        seen.add(event.memoryId);
        if (use) use.read.add(event.memoryId);
        else directReads++;
        break;
      }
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

  const readsBy: Record<MemoryLookupPath, number> = { browse: 0, search: 0, direct: directReads };
  let searchAdopted = 0;
  for (const use of turns.values()) {
    for (const id of use.read) {
      const path: MemoryLookupPath = use.browsed.has(id)
        ? "browse"
        : use.searched.has(id)
          ? "search"
          : "direct";
      readsBy[path]++;
      if (use.searched.has(id)) searchAdopted++;
    }
  }

  const memories = snapshot.allMemories();
  const active = memories.filter((memory) => memory.status === "active");
  const keywords = snapshot.categories().flatMap((category) => snapshot.keywordsIn(category.id));

  return {
    days: period.days,
    since: period.since.toISOString(),
    lookup: {
      turns: turns.size,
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
        .filter((memory) => (finds.get(memory.id) ?? 0) >= NOISY_MIN_FINDS && !reads.has(memory.id))
        .sort((a, b) => (finds.get(b.id) ?? 0) - (finds.get(a.id) ?? 0))
        .slice(0, LIST_LIMIT)
        .map((memory) => ({ ...snapshot.summary(memory), found: finds.get(memory.id) ?? 0 })),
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
