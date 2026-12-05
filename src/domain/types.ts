export * from "./events.ts";
export * from "./origin.ts";
import type { z } from "zod";
import type { OriginKind, SessionOwner } from "./origin.ts";
import type {
  gitIdentitySchema,
  mcpServerConfigSchema,
  notificationConfigSchema,
  projectFileSchema,
  repoAuthConfigSchema,
  repositoryConfigSchema,
} from "./schemas.ts";

export type SessionStatus =
  "active" | "idle" | "suspended" | "closing" | "closed" | "archived" | "failed";
export type TurnStatus = "queued" | "in_progress" | "completed" | "failed" | "interrupted";

export type GitIdentity = z.output<typeof gitIdentitySchema>;
/** SSH with a private key (PEM text or its base64) or a key file; or an HTTP token. */
export type RepoAuthConfig = z.output<typeof repoAuthConfigSchema>;
/** A project's repository: each session works in its own git worktree of it. */
export type RepositoryConfig = z.output<typeof repositoryConfigSchema>;
export type McpServerConfig = z.output<typeof mcpServerConfigSchema>;

export const REASONING_EFFORTS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/** Per-session runtime overrides supplied at session creation time. */
export interface SessionRuntimeOverride {
  readonly runtime?: string | undefined;
  readonly model?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

type ProjectSettings = z.output<typeof projectFileSchema>;

/**
 * What a project chooses about its agent. Everything else (login, providers, default model,
 * permissions, global MCP servers) comes from the runtime's own configuration.
 */
export type ProjectRuntimeConfig = NonNullable<ProjectSettings["runtime"]>;
/** How long a project's sessions stay open. */
export type ProjectSessionConfig = NonNullable<ProjectSettings["session"]>;
export type ProjectVarValue = string | number | boolean;
export type ProjectVars = Record<string, ProjectVarValue>;
/**
 * How a project sets up one extension: `enabled: false` turns it off, and every other field is
 * an option the extension validates with its own schema.
 */
export type ExtensionSettings = NonNullable<ProjectSettings["extensions"]>[string];
export type NotificationConfig = z.output<typeof notificationConfigSchema>;

/** A loaded project: what its `project.ts` declares, plus where it lives. */
export interface ProjectConfig extends Omit<ProjectSettings, "enabled" | "routing"> {
  /** The name of the project's directory. */
  id: string;
  /** Where the project's code and `.env` are. */
  projectDir: string;
  routing?: ProjectRouting | undefined;
  /** The project's `.env`: given to its configuration, its lifecycle scripts and `ctx.project.env`. */
  env?: Readonly<Record<string, string>> | undefined;
}

/** How the router finds a project besides its id, name and description. */
export interface ProjectRouting {
  /** Words that route a message straight to this project. */
  keywords?: readonly string[] | undefined;
  /** More guidance for the model that picks a project. */
  hints?: readonly string[] | undefined;
}

/** Sentinel value stored in `deletedAt` for active (non-deleted) entities. */
export const NOT_DELETED = 0;

/**
 * Base entity interface with full lifecycle tracking (auto-increment ID, timestamps, soft delete).
 * Applied to core business entities such as projects, sessions, scheduled_jobs.
 */
export interface BaseEntity {
  readonly id?: number | undefined;
  readonly createdAt?: string | undefined;
  readonly updatedAt?: string | undefined;
  readonly deletedAt?: number | undefined; // NOT_DELETED (0) for active, >0 timestamp in ms when soft-deleted
}

/**
 * Base record interface for append-only audit and log tables.
 * Applied to turns, events, artifacts, task_executions.
 */
export interface BaseLogRecord<TId = number> {
  readonly id?: TId | undefined;
  readonly createdAt?: string | undefined;
}

export interface NotificationDeliveryDetail {
  name: string;
  type: string;
  success: boolean;
  error?: string | undefined;
}

export interface NotificationDelivery {
  id: string;
  projectId: string;
  /** Who sent it; absent for notifications the system sends on its own. */
  originKind?: OriginKind | undefined;
  originId?: string | undefined;
  configs: NotificationConfig[];
  message: {
    title: string;
    text: string;
    markdown?: string | undefined;
    level?: "info" | "success" | "warning" | "error" | undefined;
    metadata?: Record<string, unknown> | undefined;
  };
  status: "sent" | "partial" | "failed";
  details: NotificationDeliveryDetail[];
  createdAt: string;
}

export interface SessionRoute extends BaseEntity {
  sessionId: string;
  title?: string;
  projectId: string;
  projectRuntimeId: string;
  runtimeSessionId: string | null;
  runtime?: string;
  model?: string;
  reasoningEffort?: string;
  /** Absolute path of the session's working directory, fixed when the session is created. */
  workspacePath?: string;
  status: SessionStatus;
  source?: string;
  /** The task execution or pipeline node this session works for; fixed at creation. */
  owner?: SessionOwner;
  externalChannel?: string;
  externalConversationId?: string;
  externalThreadId?: string;
  lastActiveAt: string;
  /**
   * Checkpoint sequences consumed by different sources (e.g. feishu, web, cli).
   */
  cursors?: Record<string, number>;
  /**
   * Session scratchpad or custom context metadata.
   */
  metadata?: Record<string, unknown>;
}

/**
 * Canonical normalized token breakdown using strictly exclusive input buckets.
 *
 * Invariants:
 * - `totalTokens === inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens`
 * - `reasoningTokens` is a subset of `outputTokens` (0 when not reported separately)
 * - Cache hit rate: `cacheReadTokens / (inputTokens + cacheReadTokens + cacheWriteTokens)`
 */
export interface TokenUsage {
  /** Uncached new input tokens (strictly excludes cacheReadTokens and cacheWriteTokens). */
  readonly inputTokens: number;
  /** Input tokens served from prompt cache. */
  readonly cacheReadTokens: number;
  /** Input tokens written into prompt cache. */
  readonly cacheWriteTokens: number;
  /** Output tokens generated by the model (includes reasoningTokens). */
  readonly outputTokens: number;
  /** Reasoning/thinking tokens within outputTokens (0 if unreported). */
  readonly reasoningTokens: number;
  /** Total tokens = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens. */
  readonly totalTokens: number;
}

/** Per-model token breakdown for turns that invoke multiple models (e.g., subagents). */
export interface ModelTokenUsage extends TokenUsage {
  readonly model: string;
  readonly provider?: string | undefined;
}

/** Structured extension details stored in `turns.usage_details` JSONB. */
export interface TurnUsageDetails {
  readonly byModel?: readonly ModelTokenUsage[] | undefined;
  /** Context window occupancy at the last LLM call of the turn (high-water level, not summed). */
  readonly contextUsedTokens?: number | undefined;
  /** Model context window size limit. */
  readonly contextWindowTokens?: number | undefined;
}

/** Unified per-turn model usage reported by every runtime adapter. */
export interface TurnUsage extends TokenUsage, TurnUsageDetails {
  /** Primary model identifier for this turn. */
  readonly model?: string | undefined;
}

/** Session-level aggregated usage computed from `turns`. */
export interface SessionUsageSummary extends TokenUsage {
  /** Number of turns with recorded usage. */
  readonly turnCount: number;
  /** Primary model used by the most recent turn with usage. */
  readonly lastModel?: string | undefined;
  /** Context window occupancy reported by the most recent turn. */
  readonly contextUsedTokens?: number | undefined;
  /** Context window limit reported by the most recent turn. */
  readonly contextWindowTokens?: number | undefined;
}

export interface TurnRecord extends BaseLogRecord<string> {
  id: string;
  sessionId: string;
  input: string;
  status: TurnStatus;
  runtimeTurnId?: string;
  output?: string;
  error?: string;
  usage?: TurnUsage | undefined;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface InboundMessageRecord {
  readonly id?: number | undefined;
  messageId: string;
  channel: string;
  conversationId: string;
  threadId?: string;
  sessionId?: string;
  receivedAt: string;
  createdAt?: string | undefined;
}

export interface ArtifactRecord extends BaseLogRecord<string> {
  id: string;
  projectId: string;
  /** Who created it: a session, task execution, pipeline node run or hook delivery. */
  originKind: OriginKind;
  originId: string;
  turnId?: string;
  kind: string;
  path: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export type TaskExecutionStatus = "success" | "failed" | "skipped_overlapping" | "timeout";

export interface ListTaskExecutionsOptions {
  readonly beforeId?: number | undefined;
  readonly status?: TaskExecutionStatus | undefined;
}

export interface TaskExecutionRecord extends BaseLogRecord {
  readonly executionId: string;
  readonly taskKey: string;
  readonly projectId: string;
  readonly taskId: string;
  readonly taskType: "project_task" | "scheduled_job";
  readonly sessionId?: string | undefined;
  readonly turnId?: string | undefined;
  readonly status: TaskExecutionStatus;
  readonly startedAt?: string | undefined;
  readonly finishedAt?: string | undefined;
  readonly durationMs?: number | undefined;
  readonly stateBefore?: Record<string, unknown> | undefined;
  readonly stateAfter?: Record<string, unknown> | undefined;
  readonly actionsSummary?: Record<string, unknown> | undefined;
  readonly errorMessage?: string | undefined;
}

export type TaskExecutionLogLevel = "debug" | "info" | "warn" | "error";

export interface TaskExecutionLogRecord extends BaseLogRecord {
  readonly executionId: string;
  readonly projectId: string;
  readonly taskKey: string;
  readonly sequence: number;
  readonly level: TaskExecutionLogLevel;
  readonly message: string;
  readonly fields?: Record<string, unknown> | undefined;
  readonly createdAt: string;
}

export interface ListTaskExecutionLogsFilter {
  readonly afterSequence?: number | undefined;
  readonly level?: TaskExecutionLogLevel | undefined;
  readonly limit?: number | undefined;
}

export const ScheduledJobStatus = {
  COMPLETED: 0,
  PENDING: 1,
  RUNNING: 2,
  CANCELLED: 3,
  ABANDONED: 4,
} as const;

export type ScheduledJobStatusCode = (typeof ScheduledJobStatus)[keyof typeof ScheduledJobStatus];

export interface ScheduledJobRecord extends BaseEntity {
  readonly jobId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly name: string;
  readonly delayMinutes: number;
  readonly triggerAt: string;
  readonly status: ScheduledJobStatusCode;
  readonly prompt: string;
  readonly metadata: Record<string, unknown>;
  readonly resultSummary?: string | undefined;
  readonly finishedAt?: string | undefined;
  /** The span that scheduled the job (a W3C traceparent); the wake-up's trace links to it. */
  readonly traceparent?: string | undefined;
}

/** One call an agent made to an orchestrator tool. */
export interface ToolExecutionRecord {
  readonly id?: string | number | undefined;
  readonly executionId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly turnId?: string | undefined;
  /** The task execution or pipeline node run the session works for, if any. */
  readonly ownerKind?: OriginKind | undefined;
  readonly ownerId?: string | undefined;
  readonly toolName: string;
  readonly parameters: Record<string, unknown>;
  readonly status: "success" | "failure";
  readonly result?: unknown | undefined;
  readonly errorMessage?: string | undefined;
  readonly durationMs: number;
  readonly createdAt?: string | undefined;
}

export interface ToolExecutionFilter {
  readonly projectId?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly toolName?: string | undefined;
  readonly ownerKind?: OriginKind | undefined;
  readonly ownerId?: string | undefined;
  readonly limit?: number | undefined;
}
