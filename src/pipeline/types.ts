import type { z } from "zod";
import type { ProjectContext } from "../context/types.ts";
import type { PipelineCleanupOrigin, PipelineOrigin } from "../domain/origin.ts";
import type { ReasoningEffort, TaskExecutionLogLevel } from "../domain/types.ts";
import type { FieldBuilderMap, InferFieldValues, PipelineInputField } from "./input-fields.ts";

export type PipelineInputSchema = z.ZodObject<z.ZodRawShape>;

export type InferNodeData<TInput> =
  TInput extends z.ZodObject<z.ZodRawShape>
    ? Readonly<z.infer<TInput>>
    : Readonly<Record<string, never>>;

export type PipelineNodeExecutorType = "agent" | "ts" | "human";
export type PipelineNodeGate = "auto" | "manual";

/**
 * A run's lifecycle: the flow statuses while its nodes work, `settling` while its cleanups run
 * once the flow has ended, then a final status.
 */
export const PIPELINE_RUN_STATUSES = [
  "queued",
  "running",
  "waiting",
  "waiting_confirmation",
  "failed",
  "settling",
  "completed",
  "cancelled",
] as const;
export type PipelineRunStatus = (typeof PIPELINE_RUN_STATUSES)[number];

export type PipelineNodeRunStatus =
  "queued" | "running" | "waiting" | "waiting_confirmation" | "completed" | "failed" | "cancelled";

/** The flow has not ended: nodes may still act, and people may approve, retry, finish or cancel. */
export function isFlowOpen(status: PipelineRunStatus): boolean {
  return status !== "settling" && status !== "completed" && status !== "cancelled";
}

/** Nothing about the run will change any more. */
export function isFinal(status: PipelineRunStatus): boolean {
  return status === "completed" || status === "cancelled";
}

export type PipelineWorkspaceStatus = "none" | "active" | "cleaned";

export const PIPELINE_ACTION_NAMES = [
  "pipeline_next",
  "pipeline_prev",
  "pipeline_request_input",
  "pipeline_fail",
  "pipeline_finish",
  "human_approve",
  "human_respond",
  "human_revise",
  "human_reject",
  "human_retry",
  "human_finish",
  "human_cancel",
  "system_fallback",
  "system_loop_breaker",
  "system_settled",
] as const;
export type PipelineActionName = (typeof PIPELINE_ACTION_NAMES)[number];

/**
 * What approving a wait does: hand the node's work on to the next node, or carry out the
 * `pipeline_prev` the loop breaker stopped.
 */
export type PipelineProposal =
  | {
      readonly action: "next";
      /**
       * The record whose context is handed on: the node's own `pipeline_next` at a manual gate, or
       * what a human node was handed. Absent when a human node starts the run.
       */
      readonly recordId?: string | undefined;
      /** Human nodes only: the form filled in on approval, merged into the next `data`. */
      readonly fields?: readonly PipelineInputField[] | undefined;
    }
  | {
      readonly action: "prev";
      /** The record of the stopped `pipeline_prev`. */
      readonly recordId: string;
      readonly targetNodeId: string;
      readonly loop: { readonly edge: string; readonly count: number; readonly max: number };
    };

/** Why a node waits for a person (`waiting_confirmation`), and so what the person can do. */
export type PipelineHumanWait =
  /** The node proposes how to go on; a person approves it, or revises or rejects it. */
  | {
      readonly kind: "approval";
      readonly summary: string;
      readonly proposal: PipelineProposal;
    }
  /** The node cannot go on without an answer; a person fills in the form. */
  | {
      readonly kind: "input";
      readonly summary: string;
      readonly question: string;
      readonly fields: readonly PipelineInputField[];
      /** Set when a code node asked with `ctx.ask(key, ...)`. */
      readonly askKey?: string | undefined;
    };

/** What a person sends back to a waiting agent, which resumes the node. */
export type PipelineHumanReply =
  | {
      readonly kind: "input";
      readonly question: string;
      readonly values: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: "revise";
      readonly proposal: PipelineProposal;
      readonly feedback: string;
    };

export const PIPELINE_OUTCOME_KINDS = ["completed", "finished", "cancelled"] as const;
export type PipelineOutcomeKind = (typeof PIPELINE_OUTCOME_KINDS)[number];

/**
 * How a run's flow ended: `completed` (its last node went on), `finished` (a node or a person ended
 * it early) or `cancelled` (a person gave it up).
 */
export interface PipelineRunOutcome {
  readonly kind: PipelineOutcomeKind;
  /** The node the flow ended at. */
  readonly nodeId: string;
  readonly action: PipelineActionName;
  readonly actorType: PipelineActorType;
  readonly actorId?: string | undefined;
  readonly summary: string;
  readonly reason?: string | undefined;
  readonly at: string;
}

export type PipelineActorType = "agent" | "ts" | "human" | "system";

export interface PipelineNodeRuntimeConfig {
  readonly type?: string | undefined;
  readonly model?: string | undefined;
  readonly reasoningEffort?: ReasoningEffort | undefined;
}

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

/**
 * The part of a node that a PipelineRun is bound to for its whole life. Every field here takes
 * part in the topology hash, so editing any of them creates a new revision instead of silently
 * changing the rules of runs already in flight. The engine binds executable fields in memory
 * and falls back to the startup definition for runs restored from storage.
 */
export interface PipelineNodeSnapshot {
  readonly id: string;
  readonly name: string;
  readonly executor: PipelineNodeExecutorType;
  readonly gate: PipelineNodeGate;
  readonly allowPrev: boolean;
  readonly prevTargets: readonly string[];
  readonly maxLoops: number;
  readonly allowFinish: boolean;
  /** Human nodes only: the form a person fills in when approving. */
  readonly fields?: readonly PipelineInputField[] | undefined;
}

export interface PipelineRevisionRecord {
  readonly id?: number | undefined;
  readonly projectId: string;
  readonly pipelineId: string;
  readonly version: number;
  readonly topologyHash: string;
  readonly nodesSnapshot: readonly PipelineNodeSnapshot[];
  readonly createdAt: string;
}

export interface PipelineNodeOutputSummary {
  readonly nodeId: string;
  readonly attempt: number;
  readonly recordId: string;
  readonly action: PipelineActionName;
  readonly summary: string;
  readonly createdAt: string;
}

export interface PipelineRunRecord {
  readonly id?: number | undefined;
  readonly runId: string;
  readonly projectId: string;
  readonly pipelineId: string;
  readonly pipelineVersion: number;
  readonly externalKey?: string | undefined;
  readonly externalUrl?: string | undefined;
  readonly title: string;
  readonly description?: string | undefined;
  /** Validated entry `data` bound to the pipeline's first node (`{}` if first node declares no input). */
  readonly data: Record<string, unknown>;
  /** Free-form arbitrary run-level metadata passed at start time. */
  readonly metadata: Record<string, unknown>;
  readonly currentNodeId: string;
  readonly status: PipelineRunStatus;
  readonly workspacePath?: string | undefined;
  readonly branchName?: string | undefined;
  readonly workspaceStatus: PipelineWorkspaceStatus;
  readonly loopCounts: Record<string, number>;
  readonly statusSummary?: string | undefined;
  readonly activeNodeRunId?: string | undefined;
  readonly latestNodeOutputs: Record<string, PipelineNodeOutputSummary>;
  /** Set when the flow ends; absent while it is open. */
  readonly outcome?: PipelineRunOutcome | undefined;
  readonly createdBy: string;
  /** Incremented by every state transition; transitions commit only against the version they read. */
  readonly stateVersion: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly finishedAt?: string | undefined;
}

export interface PipelineWaitStateEntry {
  readonly status: "waiting" | "done";
  readonly startedAt: string;
  readonly completedAt?: string | undefined;
  readonly value?: unknown;
  readonly summary?: string | undefined;
}

/**
 * A completed `ctx.step`. The value is wrapped so that a step returning `undefined` is still
 * recorded as done after a JSON round trip, which drops `undefined` properties.
 */
export interface PipelineStepCacheEntry {
  readonly value?: unknown;
}

/** A person's answer to `ctx.ask(key, ...)`, returned when the handler replays. */
export interface PipelineAskAnswer {
  readonly answeredAt: string;
  readonly actorId?: string | undefined;
  readonly values: Record<string, unknown>;
}

export interface PipelineStepState {
  readonly steps?: Record<string, PipelineStepCacheEntry> | undefined;
  readonly waits?: Record<string, PipelineWaitStateEntry> | undefined;
  readonly asks?: Record<string, PipelineAskAnswer> | undefined;
}

/** The flow actions a node takes: an agent through its tools, a code node through its result. */
export type PipelineFlowActionName =
  | "pipeline_next"
  | "pipeline_prev"
  | "pipeline_request_input"
  | "pipeline_fail"
  | "pipeline_finish";

/** A flow action an agent called during a turn; it takes effect when that turn finishes. */
export interface PipelineAgentDecision {
  readonly action: PipelineFlowActionName;
  readonly context: PipelineActionContextPayload;
  readonly turnId?: string | undefined;
}

export interface PipelineNodeRunRecord {
  readonly id?: number | undefined;
  readonly nodeRunId: string;
  readonly runId: string;
  readonly projectId: string;
  readonly pipelineId: string;
  readonly nodeId: string;
  readonly attempt: number;
  readonly sequence: number;
  readonly executorType: PipelineNodeExecutorType;
  readonly sessionId?: string | undefined;
  readonly triggeredByRecordId?: string | undefined;
  /** W3C `traceparent` of the operation that created this node run; its launches link to it. */
  readonly traceparent?: string | undefined;
  readonly status: PipelineNodeRunStatus;
  /** Validated strong-typed `data` for this node attempt (`{}` if node declares no input). */
  readonly inputContext: Record<string, unknown>;
  readonly finalAction?: PipelineActionName | undefined;
  readonly outputSummary?: string | undefined;
  readonly errorMessage?: string | undefined;
  readonly stepState: PipelineStepState;
  readonly nextPollAt?: string | undefined;
  readonly pollCount: number;
  /** The turn the engine itself started on the node's session (the node prompt or the reminder). */
  readonly agentTurnId?: string | undefined;
  /** Whether the agent was already reminded once to call a flow action. */
  readonly reminderSent: boolean;
  /** The flow action registered during the current turn, applied when the turn finishes. */
  readonly pendingDecision?: PipelineAgentDecision | undefined;
  /** Structured wait reason while the node is parked in `waiting_confirmation`. */
  readonly humanWait?: PipelineHumanWait | undefined;
  readonly startedAt?: string | undefined;
  readonly finishedAt?: string | undefined;
  readonly durationMs?: number | undefined;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PipelineActionContextPayload {
  readonly summary?: string | undefined;
  readonly content?: string | undefined;
  readonly reason?: string | undefined;
  readonly feedback?: string | undefined;
  readonly question?: string | undefined;
  readonly fields?: readonly PipelineInputField[] | undefined;
  readonly values?: Record<string, unknown> | undefined;
  readonly targetNodeId?: string | undefined;
  readonly artifacts?: readonly string[] | undefined;
  /** Structured strong-typed handoff data for the target node's declared `input` schema. */
  readonly data?: Record<string, unknown> | undefined;
  /** Free-form arbitrary metadata passed alongside this action (never schema-restricted). */
  readonly metadata?: Record<string, unknown> | undefined;
  readonly humanNote?: string | undefined;
}

export interface PipelineActionRecord {
  readonly id?: number | undefined;
  readonly recordId: string;
  readonly runId: string;
  readonly projectId: string;
  readonly sequence: number;
  readonly nodeRunId?: string | undefined;
  readonly nodeId: string;
  readonly attempt: number;
  readonly action: PipelineActionName;
  readonly actorType: PipelineActorType;
  readonly actorId?: string | undefined;
  readonly fromNodeId: string;
  readonly toNodeId?: string | undefined;
  readonly fromStatus: PipelineRunStatus;
  readonly toStatus: PipelineRunStatus;
  readonly context: PipelineActionContextPayload;
  readonly result: Record<string, unknown>;
  readonly createdAt: string;
}

export interface PipelineNodeLogRecord {
  readonly id?: number | undefined;
  readonly nodeRunId: string;
  readonly runId: string;
  readonly projectId: string;
  readonly sequence: number;
  readonly level: TaskExecutionLogLevel;
  readonly message: string;
  readonly fields?: Record<string, unknown> | undefined;
  readonly createdAt: string;
}

// =====================================================================
// Query Filters & Patches
// =====================================================================

export interface ListPipelineRunsFilter {
  readonly projectId?: string | undefined;
  readonly pipelineId?: string | undefined;
  readonly version?: number | undefined;
  readonly nodeId?: string | undefined;
  readonly status?: PipelineRunStatus | undefined;
  readonly beforeId?: number | undefined;
  readonly limit?: number | undefined;
}

export interface ListPipelineActionsFilter {
  readonly afterSequence?: number | undefined;
  readonly nodeId?: string | undefined;
  readonly action?: PipelineActionName | undefined;
  readonly limit?: number | undefined;
}

export interface ListPipelineNodeLogsFilter {
  readonly afterSequence?: number | undefined;
  readonly level?: TaskExecutionLogLevel | undefined;
  readonly limit?: number | undefined;
}

export interface PipelineVersionRunCounts {
  readonly version: number;
  readonly activeRunCount: number;
  readonly totalRunCount: number;
}

/** Fields of a run that change only through a state transition. */
export type PipelineRunStatePatch = Partial<
  Pick<
    PipelineRunRecord,
    | "currentNodeId"
    | "status"
    | "loopCounts"
    | "statusSummary"
    | "activeNodeRunId"
    | "latestNodeOutputs"
    | "outcome"
    | "finishedAt"
  >
> & {
  readonly clearStatusSummary?: boolean | undefined;
};

/** Bookkeeping fields of a run that effects record after a transition, outside the state machine. */
export type PipelineRunWorkspacePatch = Partial<
  Pick<PipelineRunRecord, "workspacePath" | "branchName" | "workspaceStatus">
>;

export type PipelineNodeRunPatch = Partial<
  Pick<
    PipelineNodeRunRecord,
    | "sessionId"
    | "status"
    | "finalAction"
    | "outputSummary"
    | "errorMessage"
    | "stepState"
    | "nextPollAt"
    | "pollCount"
    | "agentTurnId"
    | "reminderSent"
    | "pendingDecision"
    | "humanWait"
    | "startedAt"
    | "finishedAt"
    | "durationMs"
  >
> & {
  readonly clearNextPollAt?: boolean | undefined;
  readonly clearPendingDecision?: boolean | undefined;
  readonly clearHumanWait?: boolean | undefined;
};

export type NewPipelineNodeRun = Omit<PipelineNodeRunRecord, "id" | "attempt" | "sequence">;
export type NewPipelineActionRecord = Omit<PipelineActionRecord, "id" | "sequence">;

/**
 * Everything one state transition writes. The store applies it atomically and only when the run
 * is still at `expectedStateVersion`; it assigns the action record's sequence and the new node
 * run's sequence and attempt itself.
 */
export interface PipelineTransitionWrite {
  readonly runId: string;
  readonly expectedStateVersion: number;
  readonly runPatch: PipelineRunStatePatch;
  readonly nodeRunPatch?: { readonly nodeRunId: string; readonly patch: PipelineNodeRunPatch };
  readonly newNodeRun?: NewPipelineNodeRun | undefined;
  readonly record?: NewPipelineActionRecord | undefined;
  /** Commit only while fewer than `limit` node runs of this node are running. */
  readonly capacity?:
    | {
        readonly projectId: string;
        readonly pipelineId: string;
        readonly nodeId: string;
        readonly limit: number;
      }
    | undefined;
}

export type PipelineTransitionResult =
  | {
      readonly status: "committed";
      readonly run: PipelineRunRecord;
      readonly record?: PipelineActionRecord | undefined;
    }
  | { readonly status: "conflict" }
  | { readonly status: "no_capacity" };

// =====================================================================
// Code (`node.code`) Pipeline Handler SDK Types
// =====================================================================

export interface PipelineWaitUntilOptions {
  readonly intervalMs: number;
  readonly timeoutMs?: number | undefined;
  readonly summary?: string | undefined;
}

export interface PipelineHistoryEntrySummary {
  readonly recordId: string;
  readonly sequence: number;
  readonly nodeId: string;
  readonly attempt: number;
  readonly action: PipelineActionName;
  readonly actorType: PipelineActorType;
  readonly fromNodeId: string;
  readonly toNodeId?: string | undefined;
  readonly summary?: string | undefined;
  readonly reason?: string | undefined;
  readonly createdAt: string;
}

export interface PipelineReworkInfo {
  readonly fromNodeId: string;
  readonly reason: string;
  readonly feedback: string;
}

export interface PipelineHistoryFilter {
  readonly nodeId?: string | undefined;
  readonly action?: PipelineActionName | undefined;
}

export interface PipelineGlobalContextView {
  readonly runId: string;
  readonly projectId: string;
  readonly pipelineId: string;
  readonly pipelineVersion: number;
  readonly title: string;
  readonly description?: string | undefined;
  readonly externalKey?: string | undefined;
  readonly externalUrl?: string | undefined;
  readonly data: Record<string, unknown>;
  readonly metadata: Record<string, unknown>;
  readonly branchName?: string | undefined;
  readonly workspacePath?: string | undefined;
  readonly currentNodeId: string;
  readonly currentAttempt: number;
  readonly status: PipelineRunStatus;
  readonly nodes: readonly PipelineNodeSnapshot[];
  readonly upstreamContext?: PipelineActionRecord | undefined;
  readonly latestNodeOutputs: Record<string, PipelineNodeOutputSummary>;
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
   * the node in `waiting_confirmation` (an `input` wait) and renders the declared fields in Studio.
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

export type PipelineCleanupStatus = "pending" | "done" | "failed";

export interface PipelineCleanupRecord {
  readonly id?: number | undefined;
  readonly runId: string;
  readonly projectId: string;
  readonly key: string;
  readonly cleanupName: string;
  readonly data: Record<string, unknown>;
  /** Order of first registration; cleanups run last registered first. */
  readonly sequence: number;
  /** The node run that registered (or last re-registered) it. */
  readonly registeredBy: string;
  readonly status: PipelineCleanupStatus;
  readonly attempts: number;
  readonly nextAttemptAt?: string | undefined;
  readonly lastError?: string | undefined;
  /** Logs of the latest attempt. */
  readonly logs: readonly PipelineCleanupLogEntry[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly finishedAt?: string | undefined;
}

export interface PipelineCleanupLogEntry {
  readonly level: TaskExecutionLogLevel;
  readonly message: string;
  readonly fields?: Record<string, unknown> | undefined;
  readonly createdAt: string;
}

export interface NewPipelineCleanup {
  readonly runId: string;
  readonly projectId: string;
  readonly key: string;
  readonly cleanupName: string;
  readonly data: Record<string, unknown>;
  readonly registeredBy: string;
}

export type PipelineCleanupPatch = Partial<
  Pick<
    PipelineCleanupRecord,
    "status" | "attempts" | "nextAttemptAt" | "lastError" | "logs" | "finishedAt"
  >
> & {
  readonly clearNextAttemptAt?: boolean | undefined;
  readonly clearLastError?: boolean | undefined;
  readonly clearFinishedAt?: boolean | undefined;
};

// =====================================================================
// Start / Human Operation Inputs & SSE Stream Events
// =====================================================================

export interface StartPipelineRunParams {
  readonly pipelineId: string;
  readonly title: string;
  readonly description?: string | undefined;
  readonly externalKey?: string | undefined;
  readonly externalUrl?: string | undefined;
  /** Structured entry `data` validated against the first node's declared `input` schema. */
  readonly data?: Record<string, unknown> | undefined;
  /** Free-form arbitrary run-level metadata (not schema-restricted). */
  readonly metadata?: Record<string, unknown> | undefined;
  readonly createdBy?: string | undefined;
}

export interface StartPipelineRunResult {
  readonly created: boolean;
  readonly run: PipelineRunRecord;
}

export interface PipelineSummaryWithVersions {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly enabled: boolean;
  readonly currentVersion: number;
  readonly currentTopologyHash: string;
  readonly nodes: readonly PipelineNodeSnapshot[];
  /** Live JSON Schema of the entry node's declared `input` contract, if any. */
  readonly entryInputSchema?: Record<string, unknown> | undefined;
  readonly activeVersions: readonly {
    readonly version: number;
    readonly activeRunCount: number;
    readonly totalRunCount: number;
    readonly nodes: readonly PipelineNodeSnapshot[];
  }[];
}
