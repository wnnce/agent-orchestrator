import type { z } from "zod";
import type { ProjectContext } from "../../core/context/types.ts";
import type { PipelineCleanupOrigin, PipelineOrigin } from "../../domain/origin.ts";
import type { FieldBuilderMap, InferFieldValues } from "./input-fields.ts";
import type {
  PipelineActionRecord,
  PipelineGlobalContextView,
  PipelineHistoryEntrySummary,
  PipelineHistoryFilter,
  PipelineInputField,
  PipelineNodeExecutorType,
  PipelineNodeGate,
  PipelineNodeRuntimeConfig,
  PipelineReworkInfo,
  PipelineRunOutcome,
  PipelineWaitUntilOptions,
} from "../../domain/pipeline.ts";

export type PipelineInputSchema = z.ZodObject<z.ZodRawShape>;

export type InferNodeData<TInput> =
  TInput extends z.ZodObject<z.ZodRawShape>
    ? Readonly<z.infer<TInput>>
    : Readonly<Record<string, never>>;

export interface PipelineNodeConfig {
  readonly id: string;
  readonly name: string;
  readonly executor: PipelineNodeExecutorType;
  readonly description?: string | undefined;
  readonly promptPath?: string | undefined;
  readonly promptTemplate?: string | undefined;
  /** Executable handler for `ts` (`node.code`) nodes, bound directly from the TS definition. */
  readonly handler?: PipelineTsHandler<Record<string, unknown>> | undefined;
  /** Explicit Zod input contract declared by this node. Absent means `data` is always `{}`. */
  readonly inputSchema?: PipelineInputSchema | undefined;
  /** Standard JSON Schema representation of `inputSchema` (included in topology snapshots). */
  readonly inputJsonSchema?: Record<string, unknown> | undefined;
  /** Human nodes only: the form a person fills in when approving, merged into the next `data`. */
  readonly fields?: readonly PipelineInputField[] | undefined;
  readonly runtime?: PipelineNodeRuntimeConfig | undefined;
  readonly concurrency: number;
  readonly gate: PipelineNodeGate;
  readonly allowPrev: boolean;
  readonly prevTargets: readonly string[];
  readonly maxLoops: number;
  /** Whether the node may end the run with `finish`. */
  readonly allowFinish: boolean;
  readonly timeoutMs?: number | undefined;
}

export interface PipelineDefinition {
  readonly projectId: string;
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly enabled: boolean;
  readonly nodes: readonly PipelineNodeConfig[];
  /** The cleanups code nodes may register, by name. */
  readonly cleanups: Readonly<Record<string, PipelineCleanupSpec>>;
  readonly filePath: string;
  readonly topologyHash: string;
}

export type PipelineTsResult =
  | {
      readonly action: "next";
      readonly summary: string;
      readonly content: string;
      readonly artifacts?: readonly string[] | undefined;
      readonly data?: Record<string, unknown> | undefined;
      readonly metadata?: Record<string, unknown> | undefined;
    }
  | {
      readonly action: "prev";
      readonly reason: string;
      readonly feedback: string;
      readonly targetNodeId?: string | undefined;
      readonly data?: Record<string, unknown> | undefined;
      readonly metadata?: Record<string, unknown> | undefined;
    }
  | {
      readonly action: "fail";
      readonly reason: string;
      readonly summary?: string | undefined;
      readonly data?: Record<string, unknown> | undefined;
      readonly metadata?: Record<string, unknown> | undefined;
    }
  | {
      /** Ends the run here: there is no point in going on. Needs the node's `allowFinish`. */
      readonly action: "finish";
      readonly summary: string;
      readonly reason?: string | undefined;
      readonly content?: string | undefined;
      readonly metadata?: Record<string, unknown> | undefined;
    };

/**
 * What a pipeline code node's handler receives: the project context acting as this node run, the
 * node's typed input, and durable steps and waits that survive suspension and restarts.
 */
export interface NodeContext<TData = Readonly<Record<string, unknown>>> extends ProjectContext {
  readonly origin: PipelineOrigin;
  readonly run: {
    readonly id: string;
    readonly pipelineId: string;
    readonly branchName?: string | undefined;
  };
  readonly node: {
    readonly id: string;
    readonly runId: string;
    readonly attempt: number;
  };
  /** Validated strong-typed `data` for this node (strictly `{}` if no `input` schema declared). */
  readonly data: TData;
  /** Free-form metadata passed into this node (from upstream handoff or initial run metadata). */
  readonly metadata: Readonly<Record<string, unknown>>;
  /** Present when this attempt was triggered by an upstream rejection/rework. */
  readonly rework?: PipelineReworkInfo | undefined;
  /** The run's Git worktree. */
  readonly workspace: string;

  /** Durable step cache: runs `fn` once, persists result in `stepState.steps[key]`, returns cached value on replay. */
  step<T>(key: string, fn: () => Promise<T> | T): Promise<T>;

  /**
   * Durable asynchronous wait: returns cached value once completed; otherwise runs `check()`.
   * Returning `false` suspends the node (`status = "waiting"`), releases concurrency slot, and schedules wakeup.
   * Returning `true` or any non-false truthy value persists and continues linearly.
   */
  waitUntil<T = true>(
    key: string,
    options: PipelineWaitUntilOptions,
    check: () => Promise<T | false> | T | false,
  ): Promise<T>;

  /**
   * Durable human input request: returns cached validated values once answered; otherwise suspends
   * the node in `waiting_human` (an `input` wait) and renders the declared fields in Studio.
   */
  ask<TFields extends FieldBuilderMap>(
    key: string,
    spec: {
      readonly summary?: string | undefined;
      readonly question: string;
      readonly fields: TFields;
    },
  ): Promise<InferFieldValues<TFields>>;
  ask(
    key: string,
    spec: {
      readonly summary?: string | undefined;
      readonly question: string;
      readonly fields?: readonly PipelineInputField[] | undefined;
    },
  ): Promise<Record<string, unknown>>;

  /**
   * Registers a cleanup to run once the flow ends (completed, finished or cancelled), last
   * registered first. `cleanup` must be one of the pipeline's `cleanups`. Registering the same key
   * again (by default the cleanup's name) replaces its data and keeps its place.
   */
  defer<TInput extends PipelineInputSchema | undefined>(
    cleanup: PipelineCleanupSpec<TInput>,
    data: InferNodeData<TInput>,
    options?: { readonly key?: string | undefined },
  ): Promise<void>;

  /** Withdraws a registered cleanup, e.g. after the resource was released another way. */
  undefer(key: string): Promise<void>;

  /** What happened in this run so far. Reads only. */
  readonly history: {
    /** Global pipeline overview, upstream handoff and latest node summaries. */
    context(): Promise<PipelineGlobalContextView>;
    /** Historical action records for this run. */
    list(filter?: PipelineHistoryFilter): Promise<readonly PipelineHistoryEntrySummary[]>;
    /** Complete saved context and engine result for one historical record. */
    get(query: {
      readonly recordId?: string | undefined;
      readonly sequence?: number | undefined;
      readonly nodeId?: string | undefined;
      readonly attempt?: number | undefined;
    }): Promise<PipelineActionRecord | null>;
  };
}

export type PipelineTsHandler<TData = Readonly<Record<string, unknown>>> = (
  ctx: NodeContext<TData>,
) => Promise<PipelineTsResult> | PipelineTsResult;

// =====================================================================
// Cleanups (`defineCleanup`, `ctx.defer`)
// =====================================================================

/** A named function a run executes once its flow ends; see `defineCleanup`. */
export interface PipelineCleanupSpec<
  TInput extends PipelineInputSchema | undefined = PipelineInputSchema | undefined,
> {
  readonly __brand: "PipelineCleanupSpec";
  readonly input?: TInput;
  /** Per attempt. */
  readonly timeoutMs: number;
  /** Attempts before the cleanup is marked failed. */
  readonly maxAttempts: number;
  readonly run: (ctx: CleanupContext, data: InferNodeData<TInput>) => Promise<void> | void;
}

/** What a cleanup receives: the project context acting for it, and how the run ended. */
export interface CleanupContext extends ProjectContext {
  readonly origin: PipelineCleanupOrigin;
  readonly run: {
    readonly id: string;
    readonly pipelineId: string;
    readonly title: string;
    readonly externalKey?: string | undefined;
    readonly metadata: Readonly<Record<string, unknown>>;
  };
  readonly outcome: PipelineRunOutcome;
  /** The run's workspace; it is removed only after every cleanup has run. */
  readonly workspace?: string | undefined;
  readonly key: string;
  readonly attempt: number;
}
