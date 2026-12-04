import { ErrorCode, NotFoundError, ValidationError } from "../../domain/errors.ts";
import {
  normalizeMemoryName,
  type MemoryBrowseResult,
  type MemoryCategoryEntry,
  type MemoryKeywordEntry,
  type MemoryNodeRecord,
  type MemoryRecord,
  type MemorySearchHit,
  type MemorySearchOptions,
  type MemoryStatus,
  type MemorySummary,
  type MemoryTree,
  type MemoryView,
} from "../../domain/memory.ts";
import type { MemoryPoolData } from "../../platform/persistence/types.ts";
import { SearchIndex, type IndexedFields } from "./search-index.ts";
import { closestNames, overlap } from "./similarity.ts";
import { tokenize } from "./tokenize.ts";

/** How many memories browsing a keyword lists. */
export const BROWSE_MEMORY_LIMIT = 30;
const RELATED_KEYWORD_LIMIT = 8;
const RELATED_MEMORY_LIMIT = 5;
/** What a memory gains for each of its keywords the query names. */
const KEYWORD_BONUS = 2;
const SNIPPET_RADIUS = 50;
/** How close a name must be to count as a suggestion for an unknown one. */
const SUGGESTION_MIN_SIMILARITY = 0.3;

export interface MemoryListFilter {
  readonly query?: string | undefined;
  /** A keyword, or a category for all of its keywords. */
  readonly keyword?: string | undefined;
  readonly status?: MemoryStatus | undefined;
  readonly limit: number;
  readonly offset: number;
}

/** A memory with how well it matches a query. */
interface RankedMemory {
  readonly memory: MemoryRecord;
  readonly score: number;
}

/**
 * A project's memory as committed to the database, with what searching and browsing it needs.
 * Readers only read it; the pool changes it after each committed write, synchronously, so a
 * reader never sees a change half applied.
 */
export class MemorySnapshot {
  private readonly memories = new Map<string, MemoryRecord>();
  private readonly hashes = new Map<number, string>();
  private readonly nodes = new Map<number, MemoryNodeRecord>();
  /** Every node's name and aliases, to the node. */
  private readonly names = new Map<string, number>();
  /** The search terms of each node's name and aliases, to spot a query naming a keyword. */
  private readonly nameTerms = new Map<number, readonly string[][]>();
  private readonly children = new Map<number, Set<number>>();
  /** The active memories under each keyword. */
  private readonly byKeyword = new Map<number, Set<string>>();
  private readonly deletedHashes = new Set<string>();
  private readonly index = new SearchIndex();

  constructor(data: MemoryPoolData) {
    for (const node of data.nodes) this.putNode(node);
    for (const memory of data.memories) this.putMemory(memory);
    for (const hash of data.deletedHashes) this.deletedHashes.add(hash);
  }

  // Lookups.

  memory(hash: string): MemoryRecord | undefined {
    return this.memories.get(hash);
  }

  requireMemory(hash: string): MemoryRecord {
    const memory = this.memories.get(hash);
    if (!memory) {
      throw new NotFoundError(`no memory ${hash}`, ErrorCode.MEMORY_NOT_FOUND);
    }
    return memory;
  }

  memoryById(id: number): MemoryRecord | undefined {
    const hash = this.hashes.get(id);
    return hash === undefined ? undefined : this.memories.get(hash);
  }

  /** Whether a memory has, or a deleted one had, this hash. */
  isHashTaken(hash: string): boolean {
    return this.memories.has(hash) || this.deletedHashes.has(hash);
  }

  node(id: number): MemoryNodeRecord | undefined {
    return this.nodes.get(id);
  }

  /** The node with this name or alias, compared in normalized form. */
  nodeNamed(name: string): MemoryNodeRecord | undefined {
    const id = this.names.get(normalizeMemoryName(name));
    return id === undefined ? undefined : this.nodes.get(id);
  }

  /** The node with this name or alias; an unknown name fails with the closest ones. */
  requireNode(name: string): MemoryNodeRecord {
    const node = this.nodeNamed(name);
    if (!node) {
      throw new NotFoundError(
        `no category or keyword named "${name}"${this.suggest(name)}`,
        ErrorCode.MEMORY_NOT_FOUND,
      );
    }
    return node;
  }

  /** The keyword with this name or alias; a category or an unknown name fails. */
  requireKeyword(name: string): MemoryNodeRecord {
    const node = this.requireNode(name);
    if (node.parentId === null) {
      const keywords = this.keywordsIn(node.id).map((keyword) => keyword.name);
      throw new ValidationError(
        `"${node.name}" is a category; use one of its keywords (${keywords.join(", ") || "none yet"})`,
      );
    }
    return node;
  }

  /** The names closest to `name`, among those `accept` takes. */
  closestNames(name: string, accept: (node: MemoryNodeRecord) => boolean = () => true): string[] {
    const candidates = [...this.nodes.values()].filter(accept).map((node) => node.name);
    return closestNames(normalizeMemoryName(name), candidates, {
      limit: 3,
      min: SUGGESTION_MIN_SIMILARITY,
    });
  }

  allNodes(): MemoryNodeRecord[] {
    return [...this.nodes.values()];
  }

  categories(): MemoryNodeRecord[] {
    return [...this.nodes.values()].filter((node) => node.parentId === null);
  }

  keywordsIn(categoryId: number): MemoryNodeRecord[] {
    return [...(this.children.get(categoryId) ?? [])].map((id) => this.nodes.get(id)!);
  }

  /** The active memories under a keyword. */
  memoriesUnder(keywordId: number): MemoryRecord[] {
    return [...(this.byKeyword.get(keywordId) ?? [])].map((hash) => this.memories.get(hash)!);
  }

  allMemories(): MemoryRecord[] {
    return [...this.memories.values()];
  }

  // Views.

  summary(memory: MemoryRecord): MemorySummary {
    return {
      hash: memory.hash,
      title: memory.title,
      keywords: memory.keywordIds.map((id) => this.nodes.get(id)?.name ?? `#${id}`),
      status: memory.status,
      updatedAt: memory.updatedAt,
    };
  }

  view(memory: MemoryRecord): MemoryView {
    const categories: Record<string, string> = {};
    for (const id of memory.keywordIds) {
      const keyword = this.nodes.get(id);
      const category = keyword?.parentId != null ? this.nodes.get(keyword.parentId) : undefined;
      if (keyword && category) categories[keyword.name] = category.name;
    }
    return {
      ...this.summary(memory),
      body: memory.body,
      version: memory.version,
      categories,
      createdAt: memory.createdAt,
      related: this.related(memory).map((other) => this.summary(other)),
    };
  }

  tree(): MemoryTree {
    const memories = this.allMemories();
    return {
      categories: this.categories().map((category) => ({
        ...this.categoryEntry(category),
        aliases: category.aliases,
        keywords: this.keywordsIn(category.id).map((keyword) => ({
          ...this.keywordEntry(keyword),
          aliases: keyword.aliases,
        })),
      })),
      memories: {
        active: memories.filter((memory) => memory.status === "active").length,
        archived: memories.filter((memory) => memory.status === "archived").length,
      },
    };
  }

  /** The categories; a category's keywords; or a keyword's memories and related keywords. */
  browse(name?: string): MemoryBrowseResult {
    if (name === undefined) {
      return {
        level: "root",
        categories: byCount(this.categories().map((category) => this.categoryEntry(category))),
      };
    }
    const node = this.requireNode(name);
    if (node.parentId === null) {
      return {
        level: "category",
        category: this.categoryEntry(node),
        keywords: byCount(this.keywordsIn(node.id).map((keyword) => this.keywordEntry(keyword))),
      };
    }
    const memories = this.memoriesUnder(node.id).sort(newestFirst);
    return {
      level: "keyword",
      keyword: this.keywordEntry(node),
      category: this.nodes.get(node.parentId)?.name ?? "",
      memories: memories.slice(0, BROWSE_MEMORY_LIMIT).map((memory) => this.summary(memory)),
      more: Math.max(0, memories.length - BROWSE_MEMORY_LIMIT),
      related: this.relatedKeywords(node.id, memories),
    };
  }

  /** The active memories matching `query`, best first; see `rank`. */
  search(query: string, options: MemorySearchOptions = {}): MemorySearchHit[] {
    const required = (options.keywords ?? []).map((name) => this.requireKeyword(name).id);
    const terms = tokenize(query);
    return this.rank(query)
      .filter(({ memory }) => required.every((id) => memory.keywordIds.includes(id)))
      .slice(0, options.limit)
      .map(({ memory, score }) => {
        const snippet = this.index.bodyMatches(memory.hash, terms)
          ? snippetOf(memory.body, terms)
          : undefined;
        return {
          hash: memory.hash,
          title: memory.title,
          keywords: this.summary(memory).keywords,
          score: round(score),
          ...(snippet ? { snippet } : {}),
        };
      });
  }

  /**
   * The active memories matching `query`, best first: their BM25 score, plus a bonus for each
   * of their keywords the query names.
   */
  private rank(query: string): RankedMemory[] {
    const terms = tokenize(query);
    const scores = this.index.score(terms);
    const queryTerms = new Set(terms);
    for (const [id, names] of this.nameTerms) {
      const named = names.some(
        (nameTerms) => nameTerms.length > 0 && nameTerms.every((term) => queryTerms.has(term)),
      );
      if (!named) continue;
      for (const hash of this.byKeyword.get(id) ?? []) {
        scores.set(hash, (scores.get(hash) ?? 0) + KEYWORD_BONUS);
      }
    }
    return [...scores]
      .map(([hash, score]) => ({ memory: this.memories.get(hash)!, score }))
      .sort((a, b) => b.score - a.score || newestFirst(a.memory, b.memory));
  }

  /** The active memories whose terms overlap most with `fields`, from 0 to 1. */
  similarMemories(
    fields: IndexedFields,
    options: { readonly limit: number; readonly min: number },
  ): { memory: MemoryRecord; similarity: number }[] {
    const terms = new Set([
      ...tokenize(fields.title),
      ...tokenize(fields.keywords),
      ...tokenize(fields.body),
    ]);
    return [...this.memories.values()]
      .filter((memory) => memory.status === "active")
      .map((memory) => ({
        memory,
        similarity: round(overlap(terms, this.index.termsOf(memory.hash))),
      }))
      .filter((entry) => entry.similarity >= options.min)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, options.limit);
  }

  /** Memories for people to look through, newest first or by relevance to a query. */
  list(filter: MemoryListFilter): { memories: MemorySummary[]; total: number } {
    let memories = filter.query
      ? this.rank(filter.query).map(({ memory }) => memory)
      : this.allMemories().sort(newestFirst);
    if (filter.keyword !== undefined) {
      const node = this.requireNode(filter.keyword);
      const keywordIds = new Set(
        node.parentId === null ? this.keywordsIn(node.id).map((keyword) => keyword.id) : [node.id],
      );
      memories = memories.filter((memory) => memory.keywordIds.some((id) => keywordIds.has(id)));
    }
    if (filter.status !== undefined) {
      memories = memories.filter((memory) => memory.status === filter.status);
    }
    return {
      memories: memories
        .slice(filter.offset, filter.offset + filter.limit)
        .map((memory) => this.summary(memory)),
      total: memories.length,
    };
  }

  /** The text of a memory's keywords that search looks at. */
  keywordText(keywordIds: readonly number[]): string {
    const names: string[] = [];
    for (const id of keywordIds) {
      const keyword = this.nodes.get(id);
      if (!keyword) continue;
      names.push(keyword.name, ...keyword.aliases);
      const category = keyword.parentId === null ? undefined : this.nodes.get(keyword.parentId);
      if (category) names.push(category.name);
    }
    return names.join(" ");
  }

  // Changes, applied by the pool once they are committed.

  putNode(node: MemoryNodeRecord): void {
    const previous = this.nodes.get(node.id);
    if (previous) this.forgetNames(previous);
    this.nodes.set(node.id, node);
    const names = [node.name, ...node.aliases];
    for (const name of names) this.names.set(name, node.id);
    this.nameTerms.set(node.id, names.map(tokenize));
    if (node.parentId !== null) {
      const siblings = this.children.get(node.parentId) ?? new Set<number>();
      siblings.add(node.id);
      this.children.set(node.parentId, siblings);
    }
    if (previous) this.reindexUnder(node);
  }

  removeNode(id: number): void {
    const node = this.nodes.get(id);
    if (!node) return;
    this.forgetNames(node);
    this.nodes.delete(id);
    this.nameTerms.delete(id);
    this.children.delete(id);
    this.byKeyword.delete(id);
  }

  putMemory(memory: MemoryRecord): void {
    const previous = this.memories.get(memory.hash);
    if (previous) {
      for (const id of previous.keywordIds) this.byKeyword.get(id)?.delete(memory.hash);
    }
    this.memories.set(memory.hash, memory);
    this.hashes.set(memory.id, memory.hash);
    if (memory.status !== "active") {
      this.index.delete(memory.hash);
      return;
    }
    for (const id of memory.keywordIds) {
      const hashes = this.byKeyword.get(id) ?? new Set<string>();
      hashes.add(memory.hash);
      this.byKeyword.set(id, hashes);
    }
    this.index.set(memory.hash, this.fieldsOf(memory));
  }

  removeMemory(hash: string): void {
    const memory = this.memories.get(hash);
    if (!memory) return;
    for (const id of memory.keywordIds) this.byKeyword.get(id)?.delete(hash);
    this.memories.delete(hash);
    this.hashes.delete(memory.id);
    this.index.delete(hash);
    this.deletedHashes.add(hash);
  }

  // Internals.

  private categoryEntry(category: MemoryNodeRecord): MemoryCategoryEntry {
    const keywords = this.keywordsIn(category.id);
    const memories = new Set(
      keywords.flatMap((keyword) => [...(this.byKeyword.get(keyword.id) ?? [])]),
    );
    return {
      name: category.name,
      description: category.description,
      keywordCount: keywords.length,
      memoryCount: memories.size,
    };
  }

  private keywordEntry(keyword: MemoryNodeRecord): MemoryKeywordEntry {
    return {
      name: keyword.name,
      description: keyword.description,
      memoryCount: this.byKeyword.get(keyword.id)?.size ?? 0,
    };
  }

  /** The other keywords on a keyword's memories, by how many memories they share. */
  private relatedKeywords(
    keywordId: number,
    memories: readonly MemoryRecord[],
  ): { name: string; shared: number }[] {
    const counts = new Map<number, number>();
    for (const memory of memories) {
      for (const id of memory.keywordIds) {
        if (id !== keywordId) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return [...counts]
      .map(([id, shared]) => ({ name: this.nodes.get(id)?.name ?? `#${id}`, shared }))
      .sort((a, b) => b.shared - a.shared || a.name.localeCompare(b.name))
      .slice(0, RELATED_KEYWORD_LIMIT);
  }

  /** The active memories sharing most keywords with `memory`. */
  private related(memory: MemoryRecord): MemoryRecord[] {
    const shared = new Map<string, number>();
    for (const id of memory.keywordIds) {
      for (const hash of this.byKeyword.get(id) ?? []) {
        if (hash !== memory.hash) shared.set(hash, (shared.get(hash) ?? 0) + 1);
      }
    }
    return [...shared]
      .map(([hash, count]) => ({ other: this.memories.get(hash)!, count }))
      .sort((a, b) => b.count - a.count || newestFirst(a.other, b.other))
      .slice(0, RELATED_MEMORY_LIMIT)
      .map(({ other }) => other);
  }

  private fieldsOf(memory: MemoryRecord): IndexedFields {
    return {
      title: memory.title,
      keywords: this.keywordText(memory.keywordIds),
      body: memory.body,
    };
  }

  private forgetNames(node: MemoryNodeRecord): void {
    for (const name of [node.name, ...node.aliases]) {
      if (this.names.get(name) === node.id) this.names.delete(name);
    }
    if (node.parentId !== null) this.children.get(node.parentId)?.delete(node.id);
  }

  /** Indexes again the memories under a renamed, moved or merged node. */
  private reindexUnder(node: MemoryNodeRecord): void {
    const keywordIds = node.parentId === null ? [...(this.children.get(node.id) ?? [])] : [node.id];
    for (const id of keywordIds) {
      for (const memory of this.memoriesUnder(id))
        this.index.set(memory.hash, this.fieldsOf(memory));
    }
  }

  private suggest(name: string): string {
    const closest = this.closestNames(name);
    return closest.length > 0 ? `; closest: ${closest.join(", ")}` : "";
  }
}

function newestFirst(a: MemoryRecord, b: MemoryRecord): number {
  return b.updatedAt.localeCompare(a.updatedAt);
}

function byCount<T extends { memoryCount: number; name: string }>(entries: T[]): T[] {
  return entries.sort((a, b) => b.memoryCount - a.memoryCount || a.name.localeCompare(b.name));
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The part of `body` around the first of `terms` it contains. */
function snippetOf(body: string, terms: readonly string[]): string | undefined {
  const lower = body.toLowerCase();
  const at = [...terms]
    .sort((a, b) => b.length - a.length)
    .map((term) => lower.indexOf(term))
    .find((index) => index >= 0);
  if (at === undefined) return undefined;
  const start = Math.max(0, at - SNIPPET_RADIUS);
  const end = Math.min(body.length, at + SNIPPET_RADIUS);
  return `${start > 0 ? "…" : ""}${body.slice(start, end).trim()}${end < body.length ? "…" : ""}`;
}
