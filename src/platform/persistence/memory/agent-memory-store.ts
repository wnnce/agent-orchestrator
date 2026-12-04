import type {
  MemoryEventRecord,
  MemoryNodeRecord,
  MemoryRecord,
  MemoryRevisionRecord,
} from "../../../domain/memory.ts";
import { NOT_DELETED } from "../../../domain/types.ts";
import type {
  AgentMemoryStore,
  AgentMemoryWriter,
  MemoryPoolData,
  NewMemory,
  NewMemoryNode,
  NewMemoryRevision,
} from "../types.ts";

type Stored<T> = T & { readonly deletedAt: number };

interface State {
  nodes: Map<number, Stored<MemoryNodeRecord>>;
  memories: Map<number, Stored<MemoryRecord>>;
  revisions: MemoryRevisionRecord[];
  nextId: number;
}

/**
 * In-memory repository for the agent memory tables. A transaction works on a copy of the tables
 * and replaces them when it succeeds; transactions run one at a time. The unique indexes of the
 * real tables are checked, so tests see the same conflicts.
 */
export class MemoryAgentMemoryStore implements AgentMemoryStore {
  private state: State = { nodes: new Map(), memories: new Map(), revisions: [], nextId: 1 };
  readonly events: MemoryEventRecord[] = [];
  private tail: Promise<unknown> = Promise.resolve();

  async loadPool(projectId: string): Promise<MemoryPoolData> {
    const { nodes, memories } = this.state;
    const live = <T extends { projectId: string; deletedAt: number }>(rows: Iterable<T>) =>
      [...rows].filter((row) => row.projectId === projectId && row.deletedAt === NOT_DELETED);
    return structuredClone({
      nodes: live(nodes.values()).map(withoutDeletedAt),
      memories: live(memories.values()).map(withoutDeletedAt),
      deletedHashes: [...memories.values()]
        .filter((row) => row.projectId === projectId && row.deletedAt !== NOT_DELETED)
        .map((row) => row.hash),
    });
  }

  transaction<T>(work: (writer: AgentMemoryWriter) => Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      const draft = structuredClone(this.state);
      const result = await work(new DraftWriter(draft));
      this.state = draft;
      return result;
    });
    this.tail = run.catch(() => {});
    return run;
  }

  async listRevisions(projectId: string, hash: string): Promise<MemoryRevisionRecord[]> {
    return structuredClone(
      this.state.revisions
        .filter((revision) => revision.projectId === projectId && revision.hash === hash)
        .sort((a, b) => b.id - a.id),
    );
  }

  async appendEvents(events: readonly MemoryEventRecord[]): Promise<void> {
    this.events.push(...structuredClone(events));
  }

  async listEvents(projectId: string, since: Date): Promise<MemoryEventRecord[]> {
    const from = since.toISOString();
    return structuredClone(
      this.events
        .filter((event) => event.projectId === projectId && event.createdAt >= from)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    );
  }

  async deleteEventsBefore(projectId: string, before: Date): Promise<void> {
    const cutoff = before.toISOString();
    const kept = this.events.filter(
      (event) => event.projectId !== projectId || event.createdAt >= cutoff,
    );
    this.events.splice(0, this.events.length, ...kept);
  }
}

class DraftWriter implements AgentMemoryWriter {
  constructor(private readonly draft: State) {}

  async insertNode(node: NewMemoryNode): Promise<number> {
    this.assertNameFree(node.projectId, node.name, undefined);
    const id = this.draft.nextId++;
    this.draft.nodes.set(id, { ...node, id, deletedAt: NOT_DELETED });
    return id;
  }

  async updateNode(node: MemoryNodeRecord): Promise<void> {
    const existing = this.draft.nodes.get(node.id);
    if (!existing) throw new Error(`memory node ${node.id} does not exist`);
    if (existing.deletedAt === NOT_DELETED) {
      this.assertNameFree(node.projectId, node.name, node.id);
    }
    this.draft.nodes.set(node.id, { ...node, deletedAt: existing.deletedAt });
  }

  async deleteNode(projectId: string, id: number, deletedAt: number): Promise<void> {
    const existing = this.draft.nodes.get(id);
    if (existing?.projectId === projectId) this.draft.nodes.set(id, { ...existing, deletedAt });
  }

  async insertMemory(memory: NewMemory): Promise<number> {
    for (const row of this.draft.memories.values()) {
      if (row.projectId === memory.projectId && row.hash === memory.hash) {
        throw new Error(`duplicate memory hash ${memory.hash}`);
      }
    }
    const id = this.draft.nextId++;
    this.draft.memories.set(id, { ...memory, id, deletedAt: NOT_DELETED });
    return id;
  }

  async updateMemory(memory: MemoryRecord): Promise<void> {
    const existing = this.draft.memories.get(memory.id);
    if (!existing) throw new Error(`memory ${memory.id} does not exist`);
    this.draft.memories.set(memory.id, { ...memory, deletedAt: existing.deletedAt });
  }

  async deleteMemory(projectId: string, id: number, deletedAt: number): Promise<void> {
    const existing = this.draft.memories.get(id);
    if (existing?.projectId === projectId) this.draft.memories.set(id, { ...existing, deletedAt });
  }

  async appendRevision(revision: NewMemoryRevision): Promise<void> {
    this.draft.revisions.push({ ...revision, id: this.draft.nextId++ });
  }

  /** The unique index on (project_id, name, deleted_at). */
  private assertNameFree(projectId: string, name: string, self: number | undefined): void {
    for (const row of this.draft.nodes.values()) {
      if (
        row.id !== self &&
        row.projectId === projectId &&
        row.name === name &&
        row.deletedAt === NOT_DELETED
      ) {
        throw new Error(`duplicate memory node name ${name}`);
      }
    }
  }
}

function withoutDeletedAt<T extends { deletedAt: number }>(row: T): Omit<T, "deletedAt"> {
  const { deletedAt: _deletedAt, ...record } = row;
  return record;
}
