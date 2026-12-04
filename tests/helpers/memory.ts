import { MemoryPool, projectMemory, type MemoryPoolDeps } from "../../src/core/memory/index.ts";
import type { ProjectMemory } from "../../src/core/context/index.ts";
import type { Origin } from "../../src/domain/origin.ts";
import { Logger } from "../../src/platform/observability/logger.ts";
import { MemoryAgentMemoryStore } from "../../src/platform/persistence/memory/agent-memory-store.ts";

/** A project memory pool over an in-memory store, and `ctx.memory` for any origin. */
export function testMemory(
  projectId = "demo",
  overrides: Partial<Omit<MemoryPoolDeps, "projectId">> = {},
): {
  readonly pool: MemoryPool;
  readonly store: MemoryAgentMemoryStore;
  readonly memory: (origin: Origin) => ProjectMemory;
} {
  const store = new MemoryAgentMemoryStore();
  const pool = new MemoryPool({
    projectId,
    store,
    logger: new Logger({ sink: () => {} }),
    ...overrides,
  });
  return { pool, store, memory: (origin) => projectMemory(pool, origin) };
}
