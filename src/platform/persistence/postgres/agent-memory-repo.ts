import { and, asc, desc, eq, gte, lt, ne, sql } from "drizzle-orm";
import type {
  MemoryChangeSource,
  MemoryEventRecord,
  MemoryNodeRecord,
  MemoryRecord,
  MemoryRevisionRecord,
} from "../../../domain/memory.ts";
import { NOT_DELETED } from "../../../domain/types.ts";
import type { DrizzleDatabase, DrizzleExecutor } from "../db.ts";
import {
  agentMemories,
  agentMemoryEvents,
  agentMemoryKeywords,
  agentMemoryRevisions,
  type AgentMemoryEventRow,
  type AgentMemoryKeywordRow,
  type AgentMemoryRevisionRow,
  type AgentMemoryRow,
} from "../schema.ts";
import type {
  AgentMemoryStore,
  AgentMemoryWriter,
  MemoryPoolData,
  NewMemory,
  NewMemoryNode,
  NewMemoryRevision,
} from "../types.ts";

/** How long one statement of a memory change may take, so a stuck database fails the write. */
const STATEMENT_TIMEOUT_MS = 5_000;

/** Drizzle repository for the agent memory tables. */
export class PostgresAgentMemoryRepo implements AgentMemoryStore {
  constructor(private readonly db: DrizzleDatabase) {}

  async loadPool(projectId: string): Promise<MemoryPoolData> {
    const [nodes, memories, deleted] = await Promise.all([
      this.db
        .select()
        .from(agentMemoryKeywords)
        .where(
          and(
            eq(agentMemoryKeywords.projectId, projectId),
            eq(agentMemoryKeywords.deletedAt, NOT_DELETED),
          ),
        ),
      this.db
        .select()
        .from(agentMemories)
        .where(
          and(eq(agentMemories.projectId, projectId), eq(agentMemories.deletedAt, NOT_DELETED)),
        ),
      this.db
        .select({ hash: agentMemories.hash })
        .from(agentMemories)
        .where(
          and(eq(agentMemories.projectId, projectId), ne(agentMemories.deletedAt, NOT_DELETED)),
        ),
    ]);
    return {
      nodes: nodes.map(toNode),
      memories: memories.map(toMemory),
      deletedHashes: deleted.map((row) => row.hash),
    };
  }

  transaction<T>(work: (writer: AgentMemoryWriter) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`));
      return work(new PostgresMemoryWriter(tx));
    });
  }

  async listRevisions(projectId: string, hash: string): Promise<MemoryRevisionRecord[]> {
    const rows = await this.db
      .select()
      .from(agentMemoryRevisions)
      .where(
        and(eq(agentMemoryRevisions.projectId, projectId), eq(agentMemoryRevisions.hash, hash)),
      )
      .orderBy(desc(agentMemoryRevisions.id));
    return rows.map(toRevision);
  }

  async appendEvents(events: readonly MemoryEventRecord[]): Promise<void> {
    if (events.length === 0) return;
    await this.db.insert(agentMemoryEvents).values(
      events.map((event) => ({
        projectId: event.projectId,
        kind: event.kind,
        memoryId: event.memoryId,
        originKind: event.source.originKind,
        originId: event.source.originId,
        turnId: event.source.turnId ?? null,
        rank: event.rank,
        score: event.score,
        data: event.data ? { ...event.data } : null,
        createdAt: new Date(event.createdAt),
      })),
    );
  }

  async listEvents(projectId: string, since: Date): Promise<MemoryEventRecord[]> {
    const rows = await this.db
      .select()
      .from(agentMemoryEvents)
      .where(
        and(eq(agentMemoryEvents.projectId, projectId), gte(agentMemoryEvents.createdAt, since)),
      )
      .orderBy(asc(agentMemoryEvents.createdAt), asc(agentMemoryEvents.id));
    return rows.map(toEvent);
  }

  async deleteEventsBefore(projectId: string, before: Date): Promise<void> {
    await this.db
      .delete(agentMemoryEvents)
      .where(
        and(eq(agentMemoryEvents.projectId, projectId), lt(agentMemoryEvents.createdAt, before)),
      );
  }
}

class PostgresMemoryWriter implements AgentMemoryWriter {
  constructor(private readonly tx: DrizzleExecutor) {}

  async insertNode(node: NewMemoryNode): Promise<number> {
    const [row] = await this.tx
      .insert(agentMemoryKeywords)
      .values({
        projectId: node.projectId,
        name: node.name,
        parentId: node.parentId,
        description: node.description,
        aliases: [...node.aliases],
        createdAt: new Date(node.createdAt),
        updatedAt: new Date(node.updatedAt),
      })
      .returning({ id: agentMemoryKeywords.id });
    return row!.id;
  }

  async updateNode(node: MemoryNodeRecord): Promise<void> {
    await this.tx
      .update(agentMemoryKeywords)
      .set({
        name: node.name,
        parentId: node.parentId,
        description: node.description,
        aliases: [...node.aliases],
        updatedAt: new Date(node.updatedAt),
      })
      .where(
        and(eq(agentMemoryKeywords.id, node.id), eq(agentMemoryKeywords.projectId, node.projectId)),
      );
  }

  async deleteNode(projectId: string, id: number, deletedAt: number): Promise<void> {
    await this.tx
      .update(agentMemoryKeywords)
      .set({ deletedAt, updatedAt: new Date(deletedAt) })
      .where(and(eq(agentMemoryKeywords.id, id), eq(agentMemoryKeywords.projectId, projectId)));
  }

  async insertMemory(memory: NewMemory): Promise<number> {
    const [row] = await this.tx
      .insert(agentMemories)
      .values({
        projectId: memory.projectId,
        hash: memory.hash,
        title: memory.title,
        body: memory.body,
        keywordIds: [...memory.keywordIds],
        status: memory.status,
        version: memory.version,
        createdAt: new Date(memory.createdAt),
        updatedAt: new Date(memory.updatedAt),
      })
      .returning({ id: agentMemories.id });
    return row!.id;
  }

  async updateMemory(memory: MemoryRecord): Promise<void> {
    await this.tx
      .update(agentMemories)
      .set({
        title: memory.title,
        body: memory.body,
        keywordIds: [...memory.keywordIds],
        status: memory.status,
        version: memory.version,
        updatedAt: new Date(memory.updatedAt),
      })
      .where(and(eq(agentMemories.id, memory.id), eq(agentMemories.projectId, memory.projectId)));
  }

  async deleteMemory(projectId: string, id: number, deletedAt: number): Promise<void> {
    await this.tx
      .update(agentMemories)
      .set({ deletedAt, updatedAt: new Date(deletedAt) })
      .where(and(eq(agentMemories.id, id), eq(agentMemories.projectId, projectId)));
  }

  async appendRevision(revision: NewMemoryRevision): Promise<void> {
    await this.tx.insert(agentMemoryRevisions).values({
      projectId: revision.projectId,
      memoryId: revision.memoryId,
      hash: revision.hash,
      version: revision.version,
      op: revision.op,
      snapshot: revision.snapshot,
      reason: revision.reason,
      originKind: revision.source?.originKind ?? null,
      originId: revision.source?.originId ?? null,
      turnId: revision.source?.turnId ?? null,
      createdAt: new Date(revision.createdAt),
    });
  }
}

function toNode(row: AgentMemoryKeywordRow): MemoryNodeRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    parentId: row.parentId,
    description: row.description,
    aliases: row.aliases,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toMemory(row: AgentMemoryRow): MemoryRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    hash: row.hash,
    title: row.title,
    body: row.body,
    keywordIds: row.keywordIds,
    status: row.status,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toSource(
  originKind: AgentMemoryRevisionRow["originKind"],
  originId: string | null,
  turnId: string | null,
): MemoryChangeSource | null {
  if (!originKind || !originId) return null;
  return { originKind, originId, ...(turnId ? { turnId } : {}) };
}

function toRevision(row: AgentMemoryRevisionRow): MemoryRevisionRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    memoryId: row.memoryId,
    hash: row.hash,
    version: row.version,
    op: row.op,
    snapshot: row.snapshot,
    reason: row.reason,
    source: toSource(row.originKind, row.originId, row.turnId),
    createdAt: row.createdAt.toISOString(),
  };
}

function toEvent(row: AgentMemoryEventRow): MemoryEventRecord {
  return {
    projectId: row.projectId,
    kind: row.kind,
    memoryId: row.memoryId,
    source: {
      originKind: row.originKind,
      originId: row.originId,
      ...(row.turnId ? { turnId: row.turnId } : {}),
    },
    rank: row.rank,
    score: row.score,
    data: row.data,
    createdAt: row.createdAt.toISOString(),
  };
}
