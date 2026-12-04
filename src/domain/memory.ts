import type { OriginKind } from "./origin.ts";

/**
 * Project memory: what agents learn while working, kept for the project's later sessions. A
 * memory hangs under one or more keywords, and every keyword belongs to exactly one category, so
 * the directory has two levels and only keywords carry memories.
 */

/** A memory's public identifier: seven random lowercase hex digits, never reused in a project. */
export const MEMORY_HASH_RE = /^[0-9a-f]{7}$/;

export const MEMORY_LIMITS = {
  titleMin: 10,
  titleMax: 100,
  bodyMax: 2_000,
  keywordsMin: 1,
  keywordsMax: 5,
  nameMax: 32,
  descriptionMax: 200,
  reasonMax: 200,
} as const;

export type MemoryStatus = "active" | "archived";

export interface MemoryRecord {
  /** Database row id; used inside the orchestrator only. */
  readonly id: number;
  readonly projectId: string;
  readonly hash: string;
  readonly title: string;
  readonly body: string;
  /** The ids of the keywords the memory hangs under. */
  readonly keywordIds: readonly number[];
  readonly status: MemoryStatus;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** A category (no parent) or a keyword (whose parent is its category). */
export interface MemoryNodeRecord {
  readonly id: number;
  readonly projectId: string;
  readonly name: string;
  readonly parentId: number | null;
  readonly description: string | null;
  /** Names merged into this node; writing with one of them lands here. */
  readonly aliases: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type MemoryRevisionOp = "create" | "update" | "archive" | "restore" | "delete";

/** What a revision keeps of a memory: its content with keyword names, readable after merges. */
export interface MemoryContentSnapshot {
  readonly title: string;
  readonly body: string;
  readonly status: MemoryStatus;
  readonly keywords: readonly string[];
}

/** Who made a change: the origin's kind and id, and the turn it happened in. */
export interface MemoryChangeSource {
  readonly originKind: OriginKind;
  readonly originId: string;
  readonly turnId?: string | undefined;
}

export interface MemoryRevisionRecord {
  readonly id: number;
  readonly projectId: string;
  readonly memoryId: number;
  readonly hash: string;
  readonly version: number;
  readonly op: MemoryRevisionOp;
  readonly snapshot: MemoryContentSnapshot;
  readonly reason: string | null;
  /** Empty for changes made through the API. */
  readonly source: MemoryChangeSource | null;
  readonly createdAt: string;
}

export const MEMORY_EVENT_KINDS = [
  "recall",
  "recalled",
  "browse",
  "search",
  "read",
  "saved",
  "forgotten",
] as const;
export type MemoryEventKind = (typeof MEMORY_EVENT_KINDS)[number];

/** One use of the memory by an agent or project code, for the recall metrics. */
export interface MemoryEventRecord {
  readonly projectId: string;
  readonly kind: MemoryEventKind;
  readonly memoryId: number | null;
  readonly source: MemoryChangeSource;
  readonly rank: number | null;
  readonly score: number | null;
  readonly data: Readonly<Record<string, unknown>> | null;
  readonly createdAt: string;
}

/**
 * The form names of categories and keywords are compared and stored in: NFKC, trimmed,
 * lowercase, with runs of whitespace and underscores turned into one hyphen.
 */
export function normalizeMemoryName(raw: string): string {
  return raw
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

// What readers of a project's memory get back.

/** A memory as listed: enough to decide whether to read it. */
export interface MemorySummary {
  readonly hash: string;
  readonly title: string;
  readonly keywords: readonly string[];
  readonly status: MemoryStatus;
  readonly updatedAt: string;
}

/** A memory in full. */
export interface MemoryView extends MemorySummary {
  readonly body: string;
  readonly version: number;
  /** Each keyword with the category it belongs to. */
  readonly categories: Readonly<Record<string, string>>;
  readonly createdAt: string;
  /** The memories sharing most keywords with this one. */
  readonly related: readonly MemorySummary[];
}

export interface MemoryCategoryEntry {
  readonly name: string;
  readonly description: string | null;
  readonly keywordCount: number;
  readonly memoryCount: number;
}

export interface MemoryKeywordEntry {
  readonly name: string;
  readonly description: string | null;
  readonly memoryCount: number;
}

export type MemoryBrowseResult =
  | { readonly level: "root"; readonly categories: readonly MemoryCategoryEntry[] }
  | {
      readonly level: "category";
      readonly category: MemoryCategoryEntry;
      readonly keywords: readonly MemoryKeywordEntry[];
    }
  | {
      readonly level: "keyword";
      readonly keyword: MemoryKeywordEntry;
      readonly category: string;
      readonly memories: readonly MemorySummary[];
      /** How many more memories the keyword has than are listed. */
      readonly more: number;
      /** Other keywords on the same memories, by how many they share. */
      readonly related: readonly { readonly name: string; readonly shared: number }[];
    };

/** The whole directory: every category with its keywords. */
export interface MemoryTree {
  readonly categories: readonly (MemoryCategoryEntry & {
    readonly aliases: readonly string[];
    readonly keywords: readonly (MemoryKeywordEntry & { readonly aliases: readonly string[] })[];
  })[];
  readonly memories: { readonly active: number; readonly archived: number };
}

export interface MemorySearchOptions {
  /** Only memories under all of these keywords. */
  readonly keywords?: readonly string[] | undefined;
  readonly limit?: number | undefined;
}

export interface MemorySearchHit {
  readonly hash: string;
  readonly title: string;
  readonly keywords: readonly string[];
  readonly score: number;
  /** Part of the body around a match, when the body matched. */
  readonly snippet?: string | undefined;
}

export interface MemoryRecallOptions {
  readonly limit: number;
  /** Hashes not to recall again, e.g. those recalled earlier in the context epoch. */
  readonly exclude?: readonly string[] | undefined;
}

export interface MemoryRecallHit {
  readonly hash: string;
  readonly title: string;
  readonly keywords: readonly string[];
  readonly score: number;
}

export interface MemorySaveInput {
  /** The memory to update; a new memory is created without it. */
  readonly hash?: string | undefined;
  /** Required with `hash`: the version the update is based on. */
  readonly version?: number | undefined;
  readonly title?: string | undefined;
  readonly body?: string | undefined;
  /** Keyword names; on update, replaces the memory's keywords. */
  readonly keywords?: readonly string[] | undefined;
  /** Keywords to create, each in an existing category or one declared in `newCategories`. */
  readonly newKeywords?:
    readonly { readonly name: string; readonly category: string }[] | undefined;
  readonly newCategories?:
    readonly { readonly name: string; readonly description: string }[] | undefined;
}

export interface MemorySaveResult {
  readonly hash: string;
  readonly version: number;
  /** The categories and keywords this save created. */
  readonly created: {
    readonly categories: readonly string[];
    readonly keywords: readonly string[];
  };
  /** Existing names close to each one created, in case one of them was meant. */
  readonly similarNames: Readonly<Record<string, readonly string[]>>;
  /** On create: existing memories that look like the same thing, to update instead. */
  readonly similarMemories: readonly (MemorySummary & { readonly similarity: number })[];
}

export interface MemoryForgetInput {
  readonly hash: string;
  readonly version: number;
  readonly reason: string;
}
