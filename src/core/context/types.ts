import type { ArtifactRecord, ProjectVarValue } from "../../domain/types.ts";
import type { Origin } from "../../domain/origin.ts";
import type { CustomEventType } from "../events/types.ts";
import type { McpToolCallOptions, McpToolInfo, McpToolResult } from "../../platform/mcp/index.ts";
import type {
  NotificationMessage,
  NotificationOptions,
  NotificationReceipt,
} from "../../platform/notifications/index.ts";
import type { HttpClient } from "../../platform/http/client.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import type {
  MemoryBrowseResult,
  MemoryForgetInput,
  MemorySaveInput,
  MemorySaveResult,
  MemorySearchHit,
  MemorySearchOptions,
  MemoryTree,
  MemoryView,
} from "../../domain/memory.ts";
import type {
  PipelineCleanupRecord,
  PipelineHistoryEntrySummary,
  PipelineRunRecord,
  PipelineRunStatus,
  PipelineSummaryWithVersions,
  StartPipelineRunParams,
  StartPipelineRunResult,
} from "../../domain/pipeline.ts";

/**
 * What code acting for a project can do. Tasks, pipeline code nodes, agent tools and hooks all
 * receive a `ProjectContext`, extended with what is specific to them; `origin` says which of them
 * is acting and decides attribution.
 */
export interface ProjectContext {
  readonly project: ProjectInfo;
  readonly origin: Origin;
  /** Carries the project and origin fields and the active trace. */
  readonly logger: Logger;
  /** Aborts when the work is canceled or times out; capabilities refuse to start after that. */
  readonly signal: AbortSignal;

  /**
   * Sends a notification to the project's channels, once and in the background; the receipt
   * names the channels it is on its way to.
   */
  notify(message: NotificationMessage, options?: NotificationOptions): Promise<NotificationReceipt>;
  /** Links into the Web Studio, for notifications; unset when the service has no `publicUrl`. */
  readonly studio: StudioLinks;
  /**
   * Outbound HTTP: each request is part of this work's trace and aborts with `signal`. Plain
   * `fetch` still works, but is not traced.
   */
  readonly http: HttpClient;
  readonly artifacts: ProjectArtifacts;
  readonly mcp: ProjectMcp;
  readonly sessions: ProjectSessions;
  readonly pipelines: ProjectPipelines;
  readonly events: ProjectEvents;
  readonly memory: ProjectMemory;

  /** Renders a prompt template with `project`, `vars`, `now` and the origin's own variables. */
  render(template: string, extra?: Readonly<Record<string, unknown>>): string;
}

/**
 * The project's memory: what agents learned while working, under a two-level directory of
 * categories and keywords. Reading is served from memory and returns at once; saving and
 * forgetting are written to the database first. What this context reads, finds and saves is
 * recorded for the memory's usage metrics, attributed to its origin.
 */
export interface ProjectMemory {
  /** The whole directory, for showing it to an agent; not recorded as a use. */
  tree(): MemoryTree;
  /** The categories; a category's keywords; or a keyword's memories and related keywords. */
  browse(name?: string): MemoryBrowseResult;
  /** Active memories matching `query` (BM25 over title, keywords and body), best first. */
  search(query: string, options?: MemorySearchOptions): MemorySearchHit[];
  /** Active memories in full, by hash. */
  read(hashes: readonly string[]): MemoryView[];
  /** Creates a memory, or updates the one `input.hash` names at `input.version`. */
  save(input: MemorySaveInput): Promise<MemorySaveResult>;
  /** Archives a memory that no longer holds; it leaves search. */
  forget(input: MemoryForgetInput): Promise<MemoryView>;
}

/** A task's persistent state, carried from one execution to the next. */
export interface TaskState<S extends object = Record<string, unknown>> {
  get(): Readonly<S>;
  /** Replaces the state. */
  set(next: S): void;
  /** Shallow-merges `patch` into the state. */
  merge(patch: Partial<S>): void;
}

export interface ProjectEvents {
  /**
   * Publishes one of the project's own events (`x.*`) for its listeners, and for global ones.
   * Events of the same `subject` are handled in order; without one, each event stands alone.
   *
   * Events are not stored: one still unhandled when the service stops is lost. Something that
   * must happen should not depend on an event alone.
   */
  publish(type: CustomEventType, data: unknown, subject?: { readonly id: string }): void;
}

export interface StudioLinks {
  pipelineRunUrl(pipelineId: string, runId: string): string | undefined;
  sessionUrl(sessionId: string): string | undefined;
}

export interface ProjectInfo {
  readonly id: string;
  /** The project's configuration directory (`projects/<id>/`), not its code repository. */
  readonly dir: string;
  readonly env: Readonly<Record<string, string>>;
  readonly vars: Readonly<Record<string, ProjectVarValue>>;
}

export interface CreateArtifactParams {
  readonly kind: string;
  readonly content: string | Uint8Array;
  readonly contentType?: string | undefined;
}

export interface ProjectArtifacts {
  create(params: CreateArtifactParams): Promise<ArtifactRecord>;
}

export interface ProjectMcp {
  /** Calls a tool on one of the project's MCP servers (`project.ts` `runtime.mcpServers`). */
  call<T = unknown>(
    server: string,
    tool: string,
    args?: Record<string, unknown>,
    options?: McpToolCallOptions,
  ): Promise<McpToolResult<T>>;
  list(server: string, options?: McpToolCallOptions): Promise<readonly McpToolInfo[]>;
}

export interface StartSessionParams {
  readonly title: string;
  readonly prompt: string;
  /** Defaults to the project's runtime, model and reasoning effort. */
  readonly runtime?: string | undefined;
  readonly model?: string | undefined;
  readonly reasoningEffort?: string | undefined;
  readonly metadata?: Record<string, unknown> | undefined;
}

export interface StartedSession {
  readonly sessionId: string;
  readonly turnId: string;
}

export interface ProjectSessions {
  /** Creates an agent session and submits its first turn. */
  start(params: StartSessionParams): Promise<StartedSession>;
}

export type PipelineRunQuery =
  { readonly runId: string } | { readonly pipelineId: string; readonly externalKey: string };

export interface PipelineRunsFilter {
  readonly pipelineId?: string | undefined;
  readonly status?: PipelineRunStatus | undefined;
  readonly limit?: number | undefined;
}

/** A run, the actions recorded on it (oldest first) and the cleanups registered on it. */
export interface PipelineRunView {
  readonly run: PipelineRunRecord;
  readonly history: readonly PipelineHistoryEntrySummary[];
  readonly cleanups: readonly PipelineCleanupRecord[];
}

export interface ProjectPipelines {
  /** Starts a run, or returns the existing one with the same `externalKey`. */
  start(params: StartPipelineRunParams): Promise<StartPipelineRunResult>;
  find(query: { pipelineId: string; externalKey: string }): Promise<PipelineRunRecord | null>;
  /** One of the project's runs with its history; throws when the project has no such run. */
  get(runId: string): Promise<PipelineRunView>;
  /** The project's runs, newest first. */
  listRuns(filter?: PipelineRunsFilter): Promise<PipelineRunRecord[]>;
  /** The project's pipelines with their versions and entry input schemas. */
  list(): Promise<PipelineSummaryWithVersions[]>;
  /** Wakes the run's waiting node so it checks its `waitUntil` condition now. */
  signal(query: PipelineRunQuery): Promise<{ woken: boolean }>;
}
