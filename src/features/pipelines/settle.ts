import { execute, type ContextOptions, type ScopedContext } from "../../core/context/index.ts";
import type { PipelineCleanupOrigin } from "../../domain/origin.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import type { PipelineStore } from "../../platform/persistence/types.ts";
import { PipelineConflictError, PipelineNotFoundError } from "./errors.ts";
import { validateCleanupData } from "./sdk.ts";
import { type CleanupContext, type PipelineCleanupSpec, type PipelineDefinition } from "./types.ts";
import {
  isFinal,
  type PipelineCleanupLogEntry,
  type PipelineCleanupRecord,
  type PipelineRunOutcome,
  type PipelineRunRecord,
} from "../../domain/pipeline.ts";

/** Logs kept of one cleanup attempt. */
const MAX_CLEANUP_LOGS = 200;
/** A failed attempt is retried after 30s by default, then twice as long each time, up to 30min. */
const DEFAULT_RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 30 * 60_000;

export interface PipelineSettlerDeps {
  readonly projectId: string;
  readonly store: PipelineStore;
  readonly logger: Logger;
  /** The named cleanup in the definition this run uses. */
  readonly cleanupSpec: (run: PipelineRunRecord, name: string) => PipelineCleanupSpec | undefined;
  /** The project's capabilities acting as one cleanup. */
  readonly createContext: (origin: PipelineCleanupOrigin, options: ContextOptions) => ScopedContext;
  /** Removes the run's workspace; a failure is logged and does not hold the run up. */
  readonly removeWorkspace: (run: PipelineRunRecord) => Promise<void>;
  /** Moves a settling run, whose cleanups have all run, to its final status. */
  readonly settled: (
    runId: string,
    cleanups: { readonly done: number; readonly failed: number },
  ) => Promise<void>;
  /** A cleanup gave up after its last attempt. */
  readonly cleanupFailed: (run: PipelineRunRecord, cleanup: PipelineCleanupRecord) => void;
  /**
   * A cleanup retry was scheduled. Nothing else changes when that happens, so the scheduler is
   * told to set its alarm for it.
   */
  readonly retryScheduled: () => void;
  /** The delay before the first retry; it doubles with each further one. Default 30s. */
  readonly retryBaseMs?: number | undefined;
}

interface CleanupRetryResult {
  readonly retried: number;
  readonly run: PipelineRunRecord;
}

/**
 * Settles runs whose flow has ended: runs their registered cleanups last registered first,
 * retries the failed ones later, removes the workspace and moves the run to its final status.
 * Everything it needs is in the store, so a restart or a missed call only delays it: the engine
 * settles every `settling` run on start and the scheduler comes back for due retries.
 */
export class PipelineSettler {
  private readonly passes = new Map<string, Promise<void>>();
  private readonly again = new Set<string>();
  private readonly resets = new Map<string, Promise<CleanupRetryResult>>();
  private readonly stateUpdates = new Map<string, Promise<unknown>>();
  /** Each cleanup can have been retried under a different definition. */
  private readonly retrySpecs = new Map<string, Map<string, PipelineCleanupSpec | undefined>>();
  private readonly stopping = new AbortController();

  constructor(private readonly deps: PipelineSettlerDeps) {}

  /**
   * Runs what is due for the run now. A call made while the run is being settled is folded into
   * one more pass, so a run's cleanups never run concurrently within this process.
   */
  settle(runId: string): Promise<void> {
    if (this.stopping.signal.aborted) return Promise.resolve();
    const current = this.passes.get(runId);
    if (current) {
      this.again.add(runId);
      return current;
    }
    const pass = (async () => {
      try {
        do {
          this.again.delete(runId);
          await this.settleOnce(runId);
        } while (this.again.has(runId) && !this.stopping.signal.aborted);
      } finally {
        this.passes.delete(runId);
        // A failed pass may have received another request before it stopped.
        if (this.again.delete(runId) && !this.stopping.signal.aborted) {
          void this.settle(runId).catch((error) => this.warnSettle(runId, error));
        }
      }
    })();
    this.passes.set(runId, pass);
    return pass;
  }

  /** Settles every run that has a cleanup due by `asOf`. */
  async settleDue(asOf: Date = new Date()): Promise<void> {
    const runIds = await this.deps.store.listRunsWithDueCleanups(this.deps.projectId, asOf);
    for (const runId of runIds) {
      if (this.stopping.signal.aborted) return;
      await this.settle(runId).catch((error) => this.warnSettle(runId, error));
    }
  }

  /**
   * Gives the currently failed cleanups of an ended run a fresh set of attempts and schedules
   * them in the background. Concurrent resets share one result until admission finishes.
   */
  retryFailed(
    runId: string,
    publishedSpecs: (pipelineId: string) => PipelineDefinition["cleanups"] | undefined,
  ): Promise<CleanupRetryResult> {
    const current = this.resets.get(runId);
    if (current) return current;
    let retried = 0;
    const reset = this.withCleanupState(runId, async () => {
      const { store, projectId } = this.deps;
      const run = await store.getRun(runId);
      if (run?.projectId !== projectId) {
        throw new PipelineNotFoundError(`pipeline run not found: ${runId}`);
      }
      if (!run.outcome) {
        throw new PipelineConflictError(`pipeline run ${runId} has not ended; its cleanups wait`);
      }
      const bindings = isFinal(run.status)
        ? (this.retrySpecs.get(runId) ?? new Map<string, PipelineCleanupSpec | undefined>())
        : undefined;
      const specs = bindings && publishedSpecs(run.pipelineId);
      for (const cleanup of await store.listCleanups(runId)) {
        if (cleanup.status !== "failed") continue;
        await store.updateCleanup(runId, cleanup.key, {
          status: "pending",
          attempts: 0,
          clearNextAttemptAt: true,
          clearFinishedAt: true,
        });
        if (bindings) {
          bindings.set(cleanup.key, specs?.[cleanup.cleanupName]);
          this.retrySpecs.set(runId, bindings);
        }
        retried += 1;
      }
      return { retried, run };
    }).finally(() => {
      this.resets.delete(runId);
      // Run even a partially successful reset. It does not need to wait for the alarm.
      if (retried > 0) void this.settle(runId).catch((error) => this.warnSettle(runId, error));
    });
    this.resets.set(runId, reset);
    return reset;
  }

  /** Interrupts running cleanups (their attempt does not count) and waits for them. */
  async stop(): Promise<void> {
    this.stopping.abort(new Error("pipeline engine stopping"));
    await Promise.allSettled([...this.resets.values(), ...this.passes.values()]);
  }

  /** Serializes persisted cleanup state with its bindings. Handlers run outside this queue. */
  private withCleanupState<T>(runId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.stateUpdates.get(runId) ?? Promise.resolve();
    const update = previous.then(operation, operation).finally(() => {
      if (this.stateUpdates.get(runId) === update) this.stateUpdates.delete(runId);
    });
    this.stateUpdates.set(runId, update);
    return update;
  }

  private async settleOnce(runId: string): Promise<void> {
    const { store } = this.deps;
    const run = await store.getRun(runId);
    // Cleanups of a run still in flow wait until it ends; a final run only reruns retried ones.
    if (!run?.outcome || (run.status !== "settling" && !isFinal(run.status))) return;

    const due = await this.withCleanupState(runId, async () => {
      const now = Date.now();
      return (await store.listCleanups(runId))
        .filter(
          (c) => c.status === "pending" && (!c.nextAttemptAt || Date.parse(c.nextAttemptAt) <= now),
        )
        .reverse();
    });
    for (const cleanup of due) {
      if (this.stopping.signal.aborted) return;
      await this.runCleanup(run, run.outcome, cleanup);
    }

    if (!isFinal(run.status)) {
      // A retry must either see the final run or be counted as pending before workspace removal.
      await this.withCleanupState(runId, () => this.finalize(run));
    }
  }

  private async finalize(run: PipelineRunRecord): Promise<void> {
    if (this.stopping.signal.aborted) return;
    const { store } = this.deps;
    const { runId } = run;
    const cleanups = await store.listCleanups(runId);
    if (cleanups.some((c) => c.status === "pending")) return;
    // The workspace is the orchestrator's own: a failure to remove it needs a person, and is no
    // reason to keep the run from its final status. It stays recorded as active.
    try {
      await this.deps.removeWorkspace((await store.getRun(runId)) ?? run);
    } catch (error) {
      this.deps.logger.warn("failed to remove pipeline workspace", {
        projectId: run.projectId,
        runId,
        workspacePath: run.workspacePath,
        error: (error as Error).message,
      });
    }
    await this.deps.settled(runId, {
      done: cleanups.filter((c) => c.status === "done").length,
      failed: cleanups.filter((c) => c.status === "failed").length,
    });
  }

  private async runCleanup(
    run: PipelineRunRecord,
    outcome: PipelineRunOutcome,
    cleanup: PipelineCleanupRecord,
  ): Promise<void> {
    const attempt = cleanup.attempts + 1;
    const bindings = this.retrySpecs.get(run.runId);
    const spec = bindings?.has(cleanup.key)
      ? bindings.get(cleanup.key)
      : this.deps.cleanupSpec(run, cleanup.cleanupName);
    const logs: PipelineCleanupLogEntry[] = [];
    const origin: PipelineCleanupOrigin = {
      kind: "pipeline_cleanup",
      pipelineId: run.pipelineId,
      runId: run.runId,
      cleanup: cleanup.cleanupName,
      key: cleanup.key,
    };
    // Cleanups run after the flow has ended, possibly after a restart: each is a trace of its own.
    const error = spec
      ? await execute(
          origin,
          {
            projectId: run.projectId,
            parent: null,
            attributes: { "pipeline.cleanup.attempt": attempt },
          },
          async (execution) => {
            const failure = await this.runSpec(origin, run, outcome, cleanup, spec, attempt, logs);
            if (failure !== undefined) execution.fail(new Error(failure));
            return failure;
          },
        )
      : `cleanup "${cleanup.cleanupName}" is not defined in pipeline "${run.pipelineId}"`;
    await this.withCleanupState(run.runId, async () => {
      // Stopped halfway: the attempt does not count, it runs again after the restart.
      if (this.stopping.signal.aborted) return;

      const finishedAt = new Date().toISOString();
      if (error === undefined) {
        await this.deps.store.updateCleanup(run.runId, cleanup.key, {
          status: "done",
          attempts: attempt,
          logs,
          finishedAt,
          clearNextAttemptAt: true,
          clearLastError: true,
        });
        this.releaseRetrySpec(run.runId, cleanup.key);
        return;
      }

      this.deps.logger.warn("pipeline cleanup failed", {
        projectId: run.projectId,
        runId: run.runId,
        cleanupKey: cleanup.key,
        attempt,
        error,
      });
      // An undefined cleanup cannot succeed by retrying.
      if (spec && attempt < spec.maxAttempts) {
        const base = this.deps.retryBaseMs ?? DEFAULT_RETRY_BASE_MS;
        const delay = Math.min(base * 2 ** (attempt - 1), RETRY_MAX_MS);
        await this.deps.store.updateCleanup(run.runId, cleanup.key, {
          attempts: attempt,
          lastError: error,
          logs,
          nextAttemptAt: new Date(Date.now() + delay).toISOString(),
        });
        this.deps.retryScheduled();
        return;
      }
      await this.deps.store.updateCleanup(run.runId, cleanup.key, {
        status: "failed",
        attempts: attempt,
        lastError: error,
        logs,
        finishedAt,
        clearNextAttemptAt: true,
      });
      this.releaseRetrySpec(run.runId, cleanup.key);
      this.deps.cleanupFailed(run, {
        ...cleanup,
        status: "failed",
        attempts: attempt,
        lastError: error,
        logs,
        finishedAt,
      });
    });
  }

  private releaseRetrySpec(runId: string, key: string): void {
    const bindings = this.retrySpecs.get(runId);
    if (!bindings) return;
    bindings.delete(key);
    if (bindings.size === 0) this.retrySpecs.delete(runId);
  }

  private warnSettle(runId: string, error: unknown): void {
    this.deps.logger.warn("failed to settle pipeline run", {
      projectId: this.deps.projectId,
      runId,
      error: (error as Error).message,
    });
  }

  /** Runs one attempt; returns why it failed, or undefined when it succeeded. */
  private async runSpec(
    origin: PipelineCleanupOrigin,
    run: PipelineRunRecord,
    outcome: PipelineRunOutcome,
    cleanup: PipelineCleanupRecord,
    spec: PipelineCleanupSpec,
    attempt: number,
    logs: PipelineCleanupLogEntry[],
  ): Promise<string | undefined> {
    const controller = new AbortController();
    const stop = () => controller.abort(this.stopping.signal.reason);
    this.stopping.signal.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(
      () => controller.abort(new Error(`timed out after ${spec.timeoutMs}ms`)),
      spec.timeoutMs,
    );

    const logger = this.deps.logger.withListener(
      { projectId: run.projectId, runId: run.runId, cleanupKey: cleanup.key },
      (entry) => {
        if (logs.length >= MAX_CLEANUP_LOGS) return;
        logs.push({
          level: entry.level,
          message: entry.message,
          ...(entry.fields !== undefined ? { fields: entry.fields } : {}),
          createdAt: entry.timestamp,
        });
      },
      { captureAllLevels: true },
    );
    const scoped = this.deps.createContext(origin, { signal: controller.signal, logger });
    const ctx: CleanupContext = {
      ...scoped.context,
      origin,
      run: {
        id: run.runId,
        pipelineId: run.pipelineId,
        title: run.title,
        ...(run.externalKey !== undefined ? { externalKey: run.externalKey } : {}),
        metadata: run.metadata,
      },
      outcome,
      ...(run.workspaceStatus === "active" && run.workspacePath
        ? { workspace: run.workspacePath }
        : {}),
      key: cleanup.key,
      attempt,
    };

    try {
      const data = validateCleanupData(cleanup.cleanupName, spec.input, cleanup.data);
      // A cleanup that ignores its signal still cannot hold the run up past its timeout.
      await Promise.race([spec.run(ctx, data as never), rejectOnAbort(controller.signal)]);
      return undefined;
    } catch (error) {
      if (controller.signal.aborted) return reasonOf(controller.signal.reason);
      return reasonOf(error);
    } finally {
      clearTimeout(timer);
      this.stopping.signal.removeEventListener("abort", stop);
      await scoped.dispose();
    }
  }
}

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
