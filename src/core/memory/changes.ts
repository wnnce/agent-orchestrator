import type {
  MemoryChangeSource,
  MemoryNodeRecord,
  MemoryRecord,
  MemoryRevisionOp,
  MemoryStatus,
} from "../../domain/memory.ts";
import type { AgentMemoryStore, NewMemoryNode } from "../../platform/persistence/types.ts";
import type { MemorySnapshot } from "./snapshot.ts";

/** A node: one that exists, or one created by the same change, named by its name. */
export type NodeRef = { readonly id: number } | { readonly created: string };

export interface NodeToCreate {
  readonly name: string;
  readonly parent: NodeRef | null;
  readonly description: string | null;
}

/** A memory as a change leaves it, and the revision that records it. */
export interface MemoryWrite {
  readonly op: MemoryRevisionOp;
  /** Missing for a memory the change creates. */
  readonly id: number | null;
  readonly hash: string;
  readonly title: string;
  readonly body: string;
  readonly keywords: readonly NodeRef[];
  readonly status: MemoryStatus;
  readonly version: number;
  readonly createdAt: string;
  readonly reason?: string | undefined;
}

/**
 * What one write does to a pool, planned against the snapshot without changing it. Nodes are
 * created in order, so a category comes before the keywords in it.
 */
export interface MemoryChange {
  readonly createNodes?: readonly NodeToCreate[] | undefined;
  readonly updateNodes?: readonly MemoryNodeRecord[] | undefined;
  readonly deleteNodes?: readonly number[] | undefined;
  readonly memories?: readonly MemoryWrite[] | undefined;
}

/** A change as the database took it, with the ids it gave out. */
export interface CommittedChange {
  readonly nodes: readonly MemoryNodeRecord[];
  readonly deletedNodes: readonly number[];
  readonly memories: readonly MemoryRecord[];
  readonly deletedMemories: readonly string[];
}

/** Writes `change` to the database in one transaction, with a revision for every memory. */
export function commitChange(
  store: AgentMemoryStore,
  snapshot: MemorySnapshot,
  projectId: string,
  change: MemoryChange,
  source: MemoryChangeSource | null,
  now: Date,
): Promise<CommittedChange> {
  const at = now.toISOString();
  return store.transaction(async (writer) => {
    const createdIds = new Map<string, number>();
    const resolve = (ref: NodeRef): number => {
      if ("id" in ref) return ref.id;
      const id = createdIds.get(ref.created);
      if (id === undefined) throw new Error(`memory node "${ref.created}" is not created first`);
      return id;
    };

    const nodes: MemoryNodeRecord[] = [];
    for (const planned of change.createNodes ?? []) {
      const node: NewMemoryNode = {
        projectId,
        name: planned.name,
        parentId: planned.parent ? resolve(planned.parent) : null,
        description: planned.description,
        aliases: [],
        createdAt: at,
        updatedAt: at,
      };
      const id = await writer.insertNode(node);
      createdIds.set(planned.name, id);
      nodes.push({ ...node, id });
    }
    for (const node of change.updateNodes ?? []) {
      await writer.updateNode(node);
      nodes.push(node);
    }
    for (const id of change.deleteNodes ?? [])
      await writer.deleteNode(projectId, id, now.getTime());

    const changedNames = new Map(nodes.map((node) => [node.id, node.name]));
    const nameOf = (id: number) => changedNames.get(id) ?? snapshot.node(id)?.name ?? `#${id}`;
    const memories: MemoryRecord[] = [];
    const deletedMemories: string[] = [];
    for (const write of change.memories ?? []) {
      const fields = {
        projectId,
        hash: write.hash,
        title: write.title,
        body: write.body,
        keywordIds: write.keywords.map(resolve),
        status: write.status,
        version: write.version,
        createdAt: write.createdAt,
        updatedAt: at,
      };
      let id: number;
      if (write.id === null) {
        id = await writer.insertMemory(fields);
      } else {
        id = write.id;
        if (write.op === "delete") await writer.deleteMemory(projectId, id, now.getTime());
        else await writer.updateMemory({ ...fields, id });
      }
      await writer.appendRevision({
        projectId,
        memoryId: id,
        hash: write.hash,
        version: write.version,
        op: write.op,
        snapshot: {
          title: write.title,
          body: write.body,
          status: write.status,
          keywords: fields.keywordIds.map(nameOf),
        },
        reason: write.reason ?? null,
        source,
        createdAt: at,
      });
      if (write.op === "delete") deletedMemories.push(write.hash);
      else memories.push({ ...fields, id });
    }
    return { nodes, deletedNodes: change.deleteNodes ?? [], memories, deletedMemories };
  });
}

/**
 * Brings the snapshot up to a committed change. Memories go after the nodes they hang under and
 * before the nodes they left are removed.
 */
export function applyChange(snapshot: MemorySnapshot, committed: CommittedChange): void {
  for (const node of committed.nodes) snapshot.putNode(node);
  for (const memory of committed.memories) snapshot.putMemory(memory);
  for (const id of committed.deletedNodes) snapshot.removeNode(id);
  for (const hash of committed.deletedMemories) snapshot.removeMemory(hash);
}
