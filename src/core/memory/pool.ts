import { randomBytes } from "node:crypto";
import { ConflictError, ErrorCode, ValidationError } from "../../domain/errors.ts";
import {
  MEMORY_LIMITS,
  normalizeMemoryName,
  type MemoryBrowseResult,
  type MemoryChangeSource,
  type MemoryEventRecord,
  type MemoryForgetInput,
  type MemoryNodeRecord,
  type MemoryRecallHit,
  type MemoryRecallOptions,
  type MemoryRecord,
  type MemoryRevisionRecord,
  type MemorySaveInput,
  type MemorySaveResult,
  type MemorySearchHit,
  type MemorySearchOptions,
  type MemoryStatus,
  type MemorySummary,
  type MemoryTree,
  type MemoryView,
} from "../../domain/memory.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import type { AgentMemoryStore } from "../../platform/persistence/types.ts";
import {
  applyChange,
  commitChange,
  type MemoryChange,
  type MemoryWrite,
  type NodeRef,
  type NodeToCreate,
} from "./changes.ts";
import { MemoryEventBuffer, type MemoryEventBufferOptions } from "./event-buffer.ts";
import { computeMemoryMetrics, type MemoryMetrics } from "./metrics.ts";
import { MemorySnapshot, type MemoryListFilter } from "./snapshot.ts";
import { closestNames } from "./similarity.ts";
import { tokenize } from "./tokenize.ts";

/** Recall reads at most this much of a turn's input. */
const RECALL_QUERY_MAX = 2_000;
/** An input with fewer distinct terms, such as "continue", is not worth recalling for. */
export const RECALL_MIN_TERMS = 3;
/** The least score a recalled memory needs. */
export const RECALL_MIN_SCORE = 1.5;
/** A recalled memory scores at least this share of the best one. */
export const RECALL_RELATIVE_SCORE = 0.5;
/** How alike (0 to 1) an existing memory must be to be offered as one to update instead. */
const SIMILAR_MEMORY_MIN = 0.35;
/** How alike an existing name must be to be pointed out next to a new one. */
const SIMILAR_NAME_MIN = 0.5;
const MAX_METRICS_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface MemoryPoolDeps {
  readonly projectId: string;
  readonly store: AgentMemoryStore;
  readonly logger: Logger;
  readonly events?: MemoryEventBufferOptions | undefined;
  readonly now?: (() => Date) | undefined;
  /** Makes the hash of a new memory (tests). */
  readonly newHash?: (() => string) | undefined;
}

/** The result of looking for memories to recall. */
export interface MemoryRecall {
  readonly hits: readonly MemoryRecallHit[];
  /** Why nothing was searched for. */
  readonly skipped?: "short_input" | undefined;
}

/** A change people make to a memory through the API. */
export interface MemoryEdit {
  readonly version: number;
  readonly title?: string | undefined;
  readonly body?: string | undefined;
  readonly keywords?: readonly string[] | undefined;
  readonly status?: MemoryStatus | undefined;
}

/** A change people make to a category or keyword through the API. */
export interface MemoryNodeEdit {
  readonly name?: string | undefined;
  /** `null` clears a keyword's description; a category must keep one. */
  readonly description?: string | null | undefined;
  /** Moves a keyword to another category. */
  readonly category?: string | undefined;
}

/** A category or keyword as the API shows it. */
export interface MemoryNodeView {
  readonly name: string;
  readonly category: string | null;
  readonly description: string | null;
  readonly aliases: readonly string[];
}

/**
 * One project's memory. The database holds it; the pool keeps a snapshot of it for reading and
 * searching, which is loaded when the project starts. Writes run one at a time: each is checked
 * against the snapshot, committed to the database in one transaction, and only then applied to
 * the snapshot, so readers only ever see committed data.
 */
export class MemoryPool {
  private snapshot: MemorySnapshot;
  private writes: Promise<unknown> = Promise.resolve();
  private readonly buffer: MemoryEventBuffer;
  private readonly now: () => Date;
  private readonly newHash: () => string;

  constructor(private readonly deps: MemoryPoolDeps) {
    this.snapshot = new MemorySnapshot({ nodes: [], memories: [], deletedHashes: [] });
    this.now = deps.now ?? (() => new Date());
    this.newHash = deps.newHash ?? (() => randomBytes(4).toString("hex").slice(0, 7));
    this.buffer = new MemoryEventBuffer({
      ...deps.events,
      projectId: deps.projectId,
      store: deps.store,
      logger: deps.logger,
      now: this.now,
    });
  }

  /** Loads the pool from the database; done once, when the project starts. */
  async open(): Promise<void> {
    this.snapshot = new MemorySnapshot(await this.deps.store.loadPool(this.deps.projectId));
    this.deps.logger.info("project memory loaded", {
      projectId: this.deps.projectId,
      memories: this.snapshot.allMemories().length,
    });
  }

  /**
   * Builds the snapshot again from the database, after the writes before it; for when someone
   * changed the tables directly. Returns how many memories there are.
   */
  reload(): Promise<number> {
    return this.enqueue(async () => {
      await this.open();
      return this.snapshot.allMemories().length;
    });
  }

  /** Waits for the writes under way and stores the events still waiting. */
  async stop(): Promise<void> {
    await this.writes;
    await this.buffer.stop();
  }

  // Reading.

  tree(): MemoryTree {
    return this.snapshot.tree();
  }

  browse(name?: string): MemoryBrowseResult {
    return this.snapshot.browse(name);
  }

  search(query: string, options: MemorySearchOptions = {}): MemorySearchHit[] {
    return this.snapshot.search(query, options);
  }

  /** Active memories in full; an unknown or archived hash fails. */
  read(hashes: readonly string[]): MemoryView[] {
    return hashes.map((hash) => {
      const memory = this.snapshot.requireMemory(hash);
      if (memory.status !== "active") {
        throw new ValidationError(`memory ${hash} is archived`);
      }
      return this.snapshot.view(memory);
    });
  }

  /** A memory in full, archived or not. */
  get(hash: string): MemoryView {
    return this.snapshot.view(this.snapshot.requireMemory(hash));
  }

  list(filter: MemoryListFilter): { memories: MemorySummary[]; total: number } {
    return this.snapshot.list(filter);
  }

  /**
   * The memories that look relevant to a turn's input: those scoring at least the minimum and
   * at least half of the best match, leaving out `exclude`.
   */
  recall(query: string, options: MemoryRecallOptions): MemoryRecall {
    const text = query.slice(0, RECALL_QUERY_MAX);
    if (new Set(tokenize(text)).size < RECALL_MIN_TERMS)
      return { hits: [], skipped: "short_input" };
    const exclude = new Set(options.exclude ?? []);
    const ranked = this.snapshot.rank(text);
    // Measured against the best match overall: what is left once it is excluded is no better.
    const best = ranked[0]?.score ?? 0;
    const hits = ranked
      .filter(({ memory }) => !exclude.has(memory.hash))
      .filter(({ score }) => score >= RECALL_MIN_SCORE && score >= best * RECALL_RELATIVE_SCORE)
      .slice(0, options.limit)
      .map(({ memory, score }) => ({
        hash: memory.hash,
        title: memory.title,
        keywords: this.snapshot.summary(memory).keywords,
        score: Math.round(score * 100) / 100,
      }));
    return { hits };
  }

  /** The id events refer to a memory by. */
  memoryId(hash: string): number | undefined {
    return this.snapshot.memory(hash)?.id;
  }

  revisions(hash: string): Promise<MemoryRevisionRecord[]> {
    return this.deps.store.listRevisions(this.deps.projectId, hash);
  }

  async metrics(days: number): Promise<MemoryMetrics> {
    const period = Math.min(Math.max(1, Math.trunc(days)), MAX_METRICS_DAYS);
    const since = new Date(this.now().getTime() - period * DAY_MS);
    const events = await this.deps.store.listEvents(this.deps.projectId, since);
    return computeMemoryMetrics(events, this.snapshot, { days: period, since });
  }

  /** Keeps an event for the metrics; it is stored with the next batch. */
  record(event: Omit<MemoryEventRecord, "projectId" | "createdAt">): void {
    this.buffer.push({
      ...event,
      projectId: this.deps.projectId,
      createdAt: this.now().toISOString(),
    });
  }

  /** Stores the events waiting to be stored (tests). */
  flushEvents(): Promise<void> {
    return this.buffer.flush();
  }

  // Writing, as agents and project code do it.

  /** Creates a memory, or updates the one `input.hash` names. */
  save(input: MemorySaveInput, source: MemoryChangeSource | null): Promise<MemorySaveResult> {
    return this.enqueue(() =>
      input.hash === undefined ? this.create(input, source) : this.update(input, source),
    );
  }

  /** Archives a memory: it leaves search and recall but stays for people to look at. */
  forget(input: MemoryForgetInput, source: MemoryChangeSource | null): Promise<MemoryView> {
    return this.enqueue(async () => {
      const memory = this.currentVersion(input.hash, input.version);
      if (memory.status === "archived") {
        throw new ValidationError(`memory ${memory.hash} is already archived`);
      }
      const reason = requireText("reason", input.reason, 1, MEMORY_LIMITS.reasonMax);
      await this.change(
        { memories: [this.rewrite(memory, { status: "archived" }, "archive", reason)] },
        source,
      );
      return this.get(memory.hash);
    });
  }

  // Writing, as people do it through the API.

  /** Changes a memory's content, keywords (existing ones only) or status. */
  edit(hash: string, edit: MemoryEdit): Promise<MemoryView> {
    return this.enqueue(async () => {
      const memory = this.currentVersion(hash, edit.version);
      const keywords = edit.keywords && resolveKeywords(this.snapshot, edit.keywords, {});
      const status = edit.status ?? memory.status;
      const op =
        status === memory.status ? "update" : status === "archived" ? "archive" : "restore";
      const write = this.rewrite(
        memory,
        {
          ...(edit.title !== undefined
            ? {
                title: requireText(
                  "title",
                  edit.title,
                  MEMORY_LIMITS.titleMin,
                  MEMORY_LIMITS.titleMax,
                ),
              }
            : {}),
          ...(edit.body !== undefined
            ? { body: requireText("body", edit.body, 1, MEMORY_LIMITS.bodyMax) }
            : {}),
          ...(keywords ? { keywords: keywords.refs } : {}),
          status,
        },
        op,
      );
      await this.change({ memories: [write] }, null);
      return this.get(hash);
    });
  }

  /** Deletes a memory for good; its hash is never used again and its revisions stay. */
  delete(hash: string, version: number): Promise<void> {
    return this.enqueue(async () => {
      const memory = this.currentVersion(hash, version);
      await this.change({ memories: [{ ...this.unchanged(memory), op: "delete" }] }, null);
    });
  }

  createCategory(name: string, description: string): Promise<MemoryNodeView> {
    return this.enqueue(async () => {
      const normalized = this.freeName(name);
      const text = requireText("description", description, 1, MEMORY_LIMITS.descriptionMax);
      await this.change(
        { createNodes: [{ name: normalized, parent: null, description: text }] },
        null,
      );
      return this.nodeView(this.snapshot.requireNode(normalized));
    });
  }

  /** Renames a category or keyword, changes its description, or moves a keyword. */
  updateNode(name: string, edit: MemoryNodeEdit): Promise<MemoryNodeView> {
    return this.enqueue(async () => {
      const node = this.snapshot.requireNode(name);
      const newName = edit.name === undefined ? node.name : this.freeName(edit.name, node.id);
      let description = node.description;
      if (edit.description !== undefined) {
        description =
          edit.description === null
            ? null
            : requireText("description", edit.description, 1, MEMORY_LIMITS.descriptionMax);
        if (description === null && node.parentId === null) {
          throw new ValidationError("a category needs a description");
        }
      }
      let parentId = node.parentId;
      if (edit.category !== undefined) {
        if (node.parentId === null) throw new ValidationError("a category cannot be moved");
        const category = this.snapshot.requireNode(edit.category);
        if (category.parentId !== null) {
          throw new ValidationError(`"${category.name}" is a keyword, not a category`);
        }
        parentId = category.id;
      }
      const updated = { ...node, name: newName, description, parentId, updatedAt: this.stamp() };
      await this.change({ updateNodes: [updated] }, null);
      return this.nodeView(this.snapshot.requireNode(newName));
    });
  }

  /**
   * Merges a node into another of the same level. A keyword's memories move to the target; a
   * category's keywords do. The merged node's names become aliases of the target.
   */
  mergeNode(name: string, into: string): Promise<MemoryNodeView> {
    return this.enqueue(async () => {
      const source = this.snapshot.requireNode(name);
      const target = this.snapshot.requireNode(into);
      if (source.id === target.id) throw new ValidationError("a node cannot be merged into itself");
      if ((source.parentId === null) !== (target.parentId === null)) {
        throw new ValidationError("only nodes of the same level can be merged");
      }
      const at = this.stamp();
      const updateNodes: MemoryNodeRecord[] = [
        {
          ...target,
          aliases: [...new Set([...target.aliases, source.name, ...source.aliases])],
          updatedAt: at,
        },
      ];
      const memories: MemoryWrite[] = [];
      if (source.parentId === null) {
        for (const keyword of this.snapshot.keywordsIn(source.id)) {
          updateNodes.push({ ...keyword, parentId: target.id, updatedAt: at });
        }
      } else {
        for (const memory of this.memoriesUnder(source.id)) {
          const ids = memory.keywordIds.map((id) => (id === source.id ? target.id : id));
          memories.push(
            this.rewrite(
              memory,
              { keywords: [...new Set(ids)].map((id) => ({ id })) },
              "update",
              `merged keyword ${source.name} into ${target.name}`,
            ),
          );
        }
      }
      await this.change({ updateNodes, deleteNodes: [source.id], memories }, null);
      return this.nodeView(this.snapshot.requireNode(target.name));
    });
  }

  /** Deletes a category without keywords or a keyword without memories. */
  deleteNode(name: string): Promise<void> {
    return this.enqueue(async () => {
      const node = this.snapshot.requireNode(name);
      if (node.parentId === null) {
        const keywords = this.snapshot.keywordsIn(node.id).length;
        if (keywords > 0) {
          throw new ConflictError(`category ${node.name} still has ${keywords} keywords`);
        }
      } else {
        const memories = this.memoriesUnder(node.id).length;
        if (memories > 0) {
          throw new ConflictError(`keyword ${node.name} still has ${memories} memories`);
        }
      }
      await this.change({ deleteNodes: [node.id] }, null);
    });
  }

  // Internals.

  private async create(
    input: MemorySaveInput,
    source: MemoryChangeSource | null,
  ): Promise<MemorySaveResult> {
    const title = requireText("title", input.title, MEMORY_LIMITS.titleMin, MEMORY_LIMITS.titleMax);
    const body = requireText("body", input.body, 1, MEMORY_LIMITS.bodyMax);
    if (!input.keywords) throw new ValidationError("keywords are required for a new memory");
    const keywords = resolveKeywords(this.snapshot, input.keywords, input);
    const similar = this.snapshot.similarMemories(
      { title, keywords: keywords.names.join(" "), body },
      { limit: 3, min: SIMILAR_MEMORY_MIN },
    );
    const hash = this.uniqueHash();
    const write: MemoryWrite = {
      op: "create",
      id: null,
      hash,
      title,
      body,
      keywords: keywords.refs,
      status: "active",
      version: 1,
      createdAt: this.stamp(),
    };
    const similarNames = this.similarNames(keywords.created);
    await this.change({ createNodes: keywords.createNodes, memories: [write] }, source);
    return {
      hash,
      version: 1,
      created: keywords.created,
      similarNames,
      similarMemories: similar.map(({ memory, similarity }) => ({
        ...this.snapshot.summary(memory),
        similarity,
      })),
    };
  }

  private async update(
    input: MemorySaveInput,
    source: MemoryChangeSource | null,
  ): Promise<MemorySaveResult> {
    const hash = input.hash!;
    if (input.version === undefined) {
      throw new ValidationError(`memory ${hash} exists; read it and pass its version to update it`);
    }
    const memory = this.currentVersion(hash, input.version);
    if (memory.status === "archived") {
      throw new ValidationError(`memory ${hash} is archived; only people can restore it`);
    }
    const keywords = input.keywords && resolveKeywords(this.snapshot, input.keywords, input);
    const write = this.rewrite(
      memory,
      {
        ...(input.title !== undefined
          ? {
              title: requireText(
                "title",
                input.title,
                MEMORY_LIMITS.titleMin,
                MEMORY_LIMITS.titleMax,
              ),
            }
          : {}),
        ...(input.body !== undefined
          ? { body: requireText("body", input.body, 1, MEMORY_LIMITS.bodyMax) }
          : {}),
        ...(keywords ? { keywords: keywords.refs } : {}),
      },
      "update",
    );
    const created = keywords?.created ?? { categories: [], keywords: [] };
    const similarNames = this.similarNames(created);
    await this.change({ createNodes: keywords?.createNodes, memories: [write] }, source);
    return { hash, version: write.version, created, similarNames, similarMemories: [] };
  }

  /** Commits a change and applies it to the snapshot; a failed commit changes nothing. */
  private async change(change: MemoryChange, source: MemoryChangeSource | null): Promise<void> {
    const committed = await commitChange(
      this.deps.store,
      this.snapshot,
      this.deps.projectId,
      change,
      source,
      this.now(),
    );
    try {
      applyChange(this.snapshot, committed);
    } catch (error) {
      // The database has the change but the snapshot does not: build it again from there.
      this.deps.logger.error("project memory snapshot out of step; loading it again", {
        projectId: this.deps.projectId,
        error: (error as Error).message,
      });
      await this.open();
    }
  }

  /** Runs `work` after the writes before it; one failing does not stop the next. */
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.writes.then(work);
    this.writes = run.catch(() => {});
    return run;
  }

  /** The memory, when `version` is its current version. */
  private currentVersion(hash: string, version: number): MemoryRecord {
    const memory = this.snapshot.requireMemory(hash);
    if (memory.version !== version) {
      throw new ConflictError(
        `memory ${hash} is at version ${memory.version}, not ${version}; it now reads: ${JSON.stringify(this.snapshot.view(memory))}`,
        ErrorCode.MEMORY_VERSION_CONFLICT,
      );
    }
    return memory;
  }

  /** A write keeping the memory as it is, for a change that only records something. */
  private unchanged(memory: MemoryRecord): MemoryWrite {
    return {
      op: "update",
      id: memory.id,
      hash: memory.hash,
      title: memory.title,
      body: memory.body,
      keywords: memory.keywordIds.map((id) => ({ id })),
      status: memory.status,
      version: memory.version,
      createdAt: memory.createdAt,
    };
  }

  /** A write giving the memory a new version with `fields` changed. */
  private rewrite(
    memory: MemoryRecord,
    fields: Partial<Pick<MemoryWrite, "title" | "body" | "keywords" | "status">>,
    op: MemoryWrite["op"],
    reason?: string,
  ): MemoryWrite {
    return {
      ...this.unchanged(memory),
      ...fields,
      op,
      version: memory.version + 1,
      ...(reason !== undefined ? { reason } : {}),
    };
  }

  /** Every memory under a keyword, archived ones included. */
  private memoriesUnder(keywordId: number): MemoryRecord[] {
    return this.snapshot.allMemories().filter((memory) => memory.keywordIds.includes(keywordId));
  }

  /** `name` normalized, when no other node has it as a name or alias. */
  private freeName(name: string, self?: number): string {
    const normalized = requireName(name);
    const existing = this.snapshot.nodeNamed(normalized);
    if (existing && existing.id !== self) {
      throw new ConflictError(`the name "${normalized}" is taken by ${existing.name}`);
    }
    return normalized;
  }

  private uniqueHash(): string {
    for (;;) {
      const hash = this.newHash();
      if (!this.snapshot.isHashTaken(hash)) return hash;
    }
  }

  /** For each name created, the existing ones of the same level close to it. */
  private similarNames(created: {
    readonly categories: readonly string[];
    readonly keywords: readonly string[];
  }): Record<string, string[]> {
    const similar: Record<string, string[]> = {};
    const add = (names: readonly string[], categories: boolean) => {
      const existing = this.snapshot
        .allNodes()
        .filter((node) => (node.parentId === null) === categories)
        .map((node) => node.name);
      for (const name of names) {
        const close = closestNames(name, existing, { limit: 3, min: SIMILAR_NAME_MIN });
        if (close.length > 0) similar[name] = close;
      }
    };
    add(created.categories, true);
    add(created.keywords, false);
    return similar;
  }

  private nodeView(node: MemoryNodeRecord): MemoryNodeView {
    const category = node.parentId === null ? undefined : this.snapshot.node(node.parentId);
    return {
      name: node.name,
      category: category?.name ?? null,
      description: node.description,
      aliases: node.aliases,
    };
  }

  private stamp(): string {
    return this.now().toISOString();
  }
}

/** The nodes a list of keyword names comes to, with those the write declares to create. */
interface ResolvedKeywords {
  readonly refs: readonly NodeRef[];
  /** The keyword names, normalized, as written. */
  readonly names: readonly string[];
  readonly createNodes: readonly NodeToCreate[];
  readonly created: { readonly categories: string[]; readonly keywords: string[] };
}

/**
 * Resolves keyword names to existing keywords, or to keywords `declared` to be created, in an
 * existing category or a declared one. A category, or a name neither known nor declared, fails
 * with the closest existing names.
 */
function resolveKeywords(
  snapshot: MemorySnapshot,
  names: readonly string[],
  declared: Pick<MemorySaveInput, "newKeywords" | "newCategories">,
): ResolvedKeywords {
  const normalized = [...new Set(names.map(requireName))];
  if (
    normalized.length < MEMORY_LIMITS.keywordsMin ||
    normalized.length > MEMORY_LIMITS.keywordsMax
  ) {
    throw new ValidationError(
      `a memory has ${MEMORY_LIMITS.keywordsMin} to ${MEMORY_LIMITS.keywordsMax} keywords`,
    );
  }
  const newKeywords = new Map(
    (declared.newKeywords ?? []).map((entry) => [requireName(entry.name), entry.category]),
  );
  const newCategories = new Map(
    (declared.newCategories ?? []).map((entry) => [requireName(entry.name), entry.description]),
  );
  const createNodes: NodeToCreate[] = [];
  const created = { categories: [] as string[], keywords: [] as string[] };

  const categoryRef = (raw: string): NodeRef => {
    const name = requireName(raw);
    const existing = snapshot.nodeNamed(name);
    if (existing) {
      if (existing.parentId !== null) {
        throw new ValidationError(`"${existing.name}" is a keyword, not a category`);
      }
      return { id: existing.id };
    }
    if (created.categories.includes(name)) return { created: name };
    const description = newCategories.get(name);
    if (description === undefined) {
      const closest = snapshot.closestNames(name, (node) => node.parentId === null);
      throw new ValidationError(
        `category "${name}" does not exist; use an existing one${closest.length > 0 ? ` (closest: ${closest.join(", ")})` : ""} or declare it in newCategories with a description`,
      );
    }
    const text = requireText(
      `description of ${name}`,
      description,
      1,
      MEMORY_LIMITS.descriptionMax,
    );
    createNodes.push({ name, parent: null, description: text });
    created.categories.push(name);
    return { created: name };
  };

  const refs = new Map<string, NodeRef>();
  for (const name of normalized) {
    const existing = snapshot.nodeNamed(name);
    if (existing) {
      const keyword = snapshot.requireKeyword(existing.name);
      refs.set(`id:${keyword.id}`, { id: keyword.id });
      continue;
    }
    const category = newKeywords.get(name);
    if (category === undefined) {
      const closest = snapshot.closestNames(name, (node) => node.parentId !== null);
      throw new ValidationError(
        `keyword "${name}" does not exist; use an existing one${closest.length > 0 ? ` (closest: ${closest.join(", ")})` : ""} or declare it in newKeywords with its category`,
      );
    }
    const parent = categoryRef(category);
    createNodes.push({ name, parent, description: null });
    created.keywords.push(name);
    refs.set(`new:${name}`, { created: name });
  }
  return { refs: [...refs.values()], names: normalized, createNodes, created };
}

function requireName(raw: string): string {
  const name = normalizeMemoryName(raw);
  if (name.length === 0 || name.length > MEMORY_LIMITS.nameMax) {
    throw new ValidationError(`a name has 1 to ${MEMORY_LIMITS.nameMax} characters: "${raw}"`);
  }
  return name;
}

function requireText(field: string, value: string | undefined, min: number, max: number): string {
  const text = value?.trim() ?? "";
  if (text.length < min || text.length > max) {
    throw new ValidationError(`${field} has ${min} to ${max} characters, not ${text.length}`);
  }
  return text;
}
