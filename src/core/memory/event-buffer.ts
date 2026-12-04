import type { MemoryEventRecord } from "../../domain/memory.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import type { AgentMemoryStore } from "../../platform/persistence/types.ts";

export interface MemoryEventBufferOptions {
  /** Write as soon as this many events are waiting. */
  readonly batchSize?: number | undefined;
  /** Write at the latest this long after the first waiting event came in. */
  readonly maxDelayMs?: number | undefined;
  /** The most events kept waiting; beyond it the oldest are dropped. */
  readonly capacity?: number | undefined;
  /** How long stored events are kept. */
  readonly retentionDays?: number | undefined;
}

export interface MemoryEventBufferDeps extends MemoryEventBufferOptions {
  readonly projectId: string;
  readonly store: AgentMemoryStore;
  readonly logger: Logger;
  readonly now: () => Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const STOP_TIMEOUT_MS = 5_000;

/**
 * Collects a pool's memory events and appends them to the database in batches. The events only
 * feed the recall metrics, so losing the last few seconds of them in a crash is acceptable; a
 * failed write keeps them and tries again with the next batch. Once a day, a write also deletes
 * the events past their retention.
 */
export class MemoryEventBuffer {
  private readonly waiting: MemoryEventRecord[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writing: Promise<void> | undefined;
  private dropped = 0;
  private lastCleanupAt = 0;
  private readonly batchSize: number;
  private readonly maxDelayMs: number;
  private readonly capacity: number;
  private readonly retentionDays: number;

  constructor(private readonly deps: MemoryEventBufferDeps) {
    this.batchSize = deps.batchSize ?? 100;
    this.maxDelayMs = deps.maxDelayMs ?? 5_000;
    this.capacity = deps.capacity ?? 5_000;
    this.retentionDays = deps.retentionDays ?? 90;
  }

  get pending(): number {
    return this.waiting.length;
  }

  push(event: MemoryEventRecord): void {
    this.waiting.push(event);
    this.trim();
    if (this.waiting.length >= this.batchSize) this.writeNow();
    else this.schedule();
  }

  /** Writes what is waiting, and waits for it. */
  async flush(): Promise<void> {
    while (this.writing) await this.writing;
    if (this.waiting.length > 0) {
      this.writeNow();
      await this.writing;
    }
  }

  /** Writes what is still waiting, giving up after a few seconds. */
  async stop(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const deadline = Date.now() + STOP_TIMEOUT_MS;
    while (this.waiting.length > 0 && Date.now() < deadline) {
      const before = this.waiting.length;
      await this.flush();
      if (this.waiting.length >= before) break;
    }
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.waiting.length > 0) {
      this.deps.logger.warn("memory events lost at shutdown", {
        projectId: this.deps.projectId,
        count: this.waiting.length,
      });
    }
  }

  private schedule(): void {
    if (this.timer || this.writing) return;
    this.timer = setTimeout(() => this.writeNow(), this.maxDelayMs);
  }

  private writeNow(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.writing) return;
    this.writing = this.write().finally(() => {
      this.writing = undefined;
      if (this.waiting.length > 0) this.schedule();
    });
  }

  /** Appends one batch; never throws. */
  private async write(): Promise<void> {
    const { projectId, store, logger } = this.deps;
    const batch = this.waiting.splice(0, this.waiting.length);
    try {
      await store.appendEvents(batch);
    } catch (error) {
      this.waiting.unshift(...batch);
      this.trim();
      logger.error("could not store memory events", {
        projectId,
        pending: this.waiting.length,
        error: (error as Error).message,
      });
      return;
    }
    if (this.dropped > 0) {
      logger.warn("memory events dropped: too many waiting to be stored", {
        projectId,
        count: this.dropped,
      });
      this.dropped = 0;
    }
    await this.cleanup();
  }

  private async cleanup(): Promise<void> {
    const now = this.deps.now().getTime();
    if (now - this.lastCleanupAt < DAY_MS) return;
    this.lastCleanupAt = now;
    try {
      await this.deps.store.deleteEventsBefore(
        this.deps.projectId,
        new Date(now - this.retentionDays * DAY_MS),
      );
    } catch (error) {
      this.deps.logger.warn("could not delete old memory events", {
        projectId: this.deps.projectId,
        error: (error as Error).message,
      });
    }
  }

  private trim(): void {
    const excess = this.waiting.length - this.capacity;
    if (excess <= 0) return;
    this.waiting.splice(0, excess);
    this.dropped += excess;
  }
}
