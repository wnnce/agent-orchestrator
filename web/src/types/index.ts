export type StudioView = "project" | "sessions" | "pipelines" | "tasks" | "jobs";
export type ThemeMode = "dark" | "light" | "cyber";

export interface ProjectSkillMetadata {
  name: string;
  description: string;
  version?: string;
}

export interface ProjectSkill {
  id: string;
  name: string;
  description: string;
  dirPath: string;
  skillFilePath: string;
  metadata?: ProjectSkillMetadata;
}

export interface ProjectTool {
  name: string;
  description: string;
  source: "builtin" | "project";
  overridesBuiltin: boolean;
  inputSchema: Record<string, unknown>;
}

export interface ProjectHook {
  id: string;
  name: string;
  description?: string;
  path: string;
}

export interface ProjectListener {
  id: string;
  name: string;
  description?: string;
  /** The domain event types it handles. */
  on: string[];
  where?: Record<string, string | string[]>;
  stats: {
    delivered: number;
    failed: number;
    dropped: number;
    skipped: number;
    lastDeliveredAt?: string;
    lastError?: { message: string; at: string };
  };
}

export interface RuntimeModelOption {
  id: string;
  displayName: string;
  reasoningEfforts: string[];
  defaultReasoningEffort?: string;
  contextWindow?: number;
}

export interface RuntimeInfo {
  name: string;
  type: string;
  description?: string;
  defaultReasoningEfforts?: string[];
  internal?: boolean;
  models: RuntimeModelOption[];
}

export interface ProjectRuntimeDefault {
  type: string;
  model?: string;
  reasoningEffort?: string;
}

export interface ProjectRouting {
  projectId: string;
  displayName?: string;
  summary?: string;
  /** The project's repository URL. */
  repository?: string;
  runtime?: ProjectRuntimeDefault;
  keywords?: string[];
  routingHints?: string[];
}

export type ProjectMetricsRange = "7d" | "14d" | "30d";

export interface ProjectOverviewSessionItem {
  sessionId: string;
  title?: string;
  status: SessionRoute["status"];
  source?: string;
  externalChannel?: string;
  runtime?: string;
  model?: string;
  lastActiveAt: string;
}

export interface ProjectOverviewPipelineRunItem {
  runId: string;
  pipelineId: string;
  pipelineVersion: number;
  title: string;
  currentNodeId: string;
  status: string;
  statusSummary?: string;
  updatedAt: string;
  createdAt: string;
}

export interface ProjectOverviewPipelineNodeItem {
  nodeRunId: string;
  runId: string;
  pipelineId: string;
  runTitle?: string;
  nodeId: string;
  executorType: string;
  status: string;
  startedAt?: string;
  nextPollAt?: string;
  updatedAt: string;
}

export interface ProjectOverviewTaskFailureItem {
  executionId: string;
  taskId: string;
  taskKey: string;
  status: string;
  errorMessage?: string;
  startedAt?: string;
  durationMs?: number;
}

export interface ProjectOverviewScheduledJobItem {
  jobId: string;
  sessionId: string;
  name: string;
  triggerAt: string;
  delayMinutes: number;
}

export interface ProjectOverviewData {
  generatedAt: string;
  sessions: {
    active: number;
    idle: number;
    suspended: number;
    archived: number;
    total: number;
  };
  pipelines: {
    running: number;
    waiting: number;
    waitingConfirmation: number;
    failed: number;
    completed: number;
    cancelled: number;
    total: number;
  };
  tasks: {
    total: number;
    enabled: number;
  };
  scheduledJobs: {
    pending: number;
  };
  attention: {
    waitingConfirmations: ProjectOverviewPipelineRunItem[];
    failedPipelineRuns: ProjectOverviewPipelineRunItem[];
    failedTaskExecutions: ProjectOverviewTaskFailureItem[];
  };
  live: {
    activeSessions: ProjectOverviewSessionItem[];
    activePipelineNodes: ProjectOverviewPipelineNodeItem[];
    upcomingJobs: ProjectOverviewScheduledJobItem[];
  };
}

export interface ProjectMetricsDailyPoint {
  date: string;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  cacheHitRate: number | null;
  turnCount: number;
  taskSuccess: number;
  taskFailed: number;
  pipelineCompleted: number;
  pipelineFailed: number;
}

export interface ProjectMetricsModelBreakdown {
  model: string;
  turnCount: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  cacheHitRate: number | null;
}

export interface ProjectMetricsSourceBreakdown {
  source: string;
  sessionCount: number;
  turnCount: number;
  totalTokens: number;
}

export interface ProjectMetricsData {
  generatedAt: string;
  range: ProjectMetricsRange;
  days: number;
  tz: string;
  since: string;
  summary: {
    turnCount: number;
    inputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    totalTokens: number;
    cacheHitRate: number | null;
    taskSuccess: number;
    taskFailed: number;
    taskTotal: number;
    taskSuccessRate: number | null;
    pipelineCompleted: number;
    pipelineFailed: number;
    pipelineTotal: number;
  };
  daily: ProjectMetricsDailyPoint[];
  byModel: ProjectMetricsModelBreakdown[];
  bySource: ProjectMetricsSourceBreakdown[];
}

export interface SessionRoute {
  sessionId: string;
  title?: string;
  projectId: string;
  projectRuntimeId?: string;
  runtimeSessionId?: string | null;
  runtime?: string;
  model?: string;
  reasoningEffort?: string;
  configRevision?: number;
  status: "active" | "idle" | "suspended" | "closing" | "closed" | "archived" | "failed";
  source?: string;
  externalChannel?: string;
  externalConversationId?: string;
  externalThreadId?: string;
  lastActiveAt: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: number;
  metadata?: Record<string, any>;
}

export interface TaskRuntimeConfig {
  type?: string;
  model?: string;
  reasoningEffort?: string;
}

export interface TaskDefinition {
  taskKey: string;
  projectId: string;
  taskId: string;
  name: string;
  cron: string;
  timezone?: string;
  enabled: boolean;
  description?: string;
  promptTemplate: string;
  filePath: string;
  sourceFormat?: "markdown" | "typescript";
  type?: string;
  command?: string;
  action?: string;
  actionParams?: Record<string, unknown>;
  timeoutMs?: number;
  runtime?: TaskRuntimeConfig;
  isScheduled?: boolean;
  nextRun?: string | null;
}

export interface TaskExecutionRecord {
  id?: number;
  executionId: string;
  taskKey: string;
  projectId: string;
  taskId: string;
  taskType: string;
  sessionId?: string;
  turnId?: string;
  status: "success" | "failed";
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  stateBefore?: Record<string, unknown>;
  stateAfter?: Record<string, unknown>;
  actionsSummary?: Record<string, unknown>;
  errorMessage?: string;
  createdAt?: string;
}

export type TaskExecutionLogLevel = "debug" | "info" | "warn" | "error";

export interface TaskExecutionLogRecord {
  id?: number;
  executionId: string;
  projectId: string;
  taskKey: string;
  sequence: number;
  level: TaskExecutionLogLevel;
  message: string;
  fields?: Record<string, unknown>;
  createdAt: string;
}

export type ScheduledJobStatusCode = 0 | 1 | 2 | 3 | 4;

export interface ScheduledJobRecord {
  id?: number;
  jobId: string;
  projectId: string;
  sessionId: string;
  name: string;
  delayMinutes: number;
  triggerAt: string;
  status: ScheduledJobStatusCode;
  prompt: string;
  metadata?: Record<string, unknown>;
  resultSummary?: string;
  finishedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RuntimeEvent {
  id?: string;
  sequence?: number;
  type: string;
  sessionId?: string;
  turnId?: string;
  payload?: any;
  createdAt?: string;
}

export interface ArtifactRecord {
  id: string;
  /** Who created it: a session, task execution, pipeline node run or hook delivery. */
  originKind: "session" | "task" | "pipeline" | "hook" | "listener";
  originId: string;
  projectId?: string;
  turnId?: string;
  kind?: string;
  path: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface CommandExecution {
  id: string;
  command: string;
  output: string;
  status: "running" | "completed" | "failed";
}

export type MessagePart =
  | {
      id: string;
      type: "reasoning";
      content: string;
      status?: "streaming" | "completed";
    }
  | {
      id: string;
      type: "command";
      command: string;
      output: string;
      status: "running" | "completed" | "failed";
    }
  | {
      id: string;
      type: "tool";
      toolName: string;
      serverName?: string;
      args?: Record<string, unknown>;
      result?: unknown;
      status: "running" | "completed" | "failed";
    }
  | {
      id: string;
      type: "text";
      content: string;
      status?: "streaming" | "completed";
    };

export interface TokenUsage {
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

export interface ModelTokenUsage extends TokenUsage {
  model: string;
  provider?: string;
}

export interface TurnUsage extends TokenUsage {
  model?: string;
  byModel?: ModelTokenUsage[];
  contextUsedTokens?: number;
  contextWindowTokens?: number;
}

export interface SessionUsageSummary extends TokenUsage {
  turnCount: number;
  lastModel?: string;
  contextUsedTokens?: number;
  contextWindowTokens?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  parts?: MessagePart[];
  thinking?: string;
  commands?: CommandExecution[];
  usage?: TurnUsage;
  error?: string;
  status?: "pending" | "streaming" | "completed" | "failed" | "interrupted";
  timestamp: number;
}

// =====================================================================
// Project Pipeline Workflow Types
// =====================================================================

export type PipelineNodeExecutorType = "agent" | "ts" | "human";
export type PipelineNodeGate = "auto" | "manual";

export type PipelineRunStatus =
  | "queued"
  | "running"
  | "waiting"
  | "waiting_confirmation"
  | "failed"
  | "settling"
  | "completed"
  | "cancelled";

export type PipelineNodeRunStatus =
  "queued" | "running" | "waiting" | "waiting_confirmation" | "completed" | "failed" | "cancelled";

export type PipelineWorkspaceStatus = "none" | "active" | "cleaned";

export type PipelineActionName =
  | "pipeline_next"
  | "pipeline_prev"
  | "pipeline_request_input"
  | "pipeline_fail"
  | "pipeline_finish"
  | "human_approve"
  | "human_respond"
  | "human_revise"
  | "human_reject"
  | "human_retry"
  | "human_finish"
  | "human_cancel"
  | "system_fallback"
  | "system_loop_breaker"
  | "system_settled";

export type PipelineInputField =
  | {
      name: string;
      label: string;
      description?: string;
      required?: boolean;
      type: "select";
      options: string[];
      allowOther?: boolean;
      defaultValue?: string;
    }
  | {
      name: string;
      label: string;
      description?: string;
      required?: boolean;
      type: "multi_select";
      options: string[];
      defaultValue?: string[];
    }
  | {
      name: string;
      label: string;
      description?: string;
      required?: boolean;
      type: "text";
      placeholder?: string;
      defaultValue?: string;
    }
  | {
      name: string;
      label: string;
      description?: string;
      required?: boolean;
      type: "textarea";
      placeholder?: string;
      defaultValue?: string;
    }
  | {
      name: string;
      label: string;
      description?: string;
      required?: boolean;
      type: "number";
      min?: number;
      max?: number;
      integer?: boolean;
      placeholder?: string;
      defaultValue?: number;
    }
  | {
      name: string;
      label: string;
      description?: string;
      required?: boolean;
      type: "boolean";
      defaultValue?: boolean;
    };

/** What approving a wait does: hand on to the next node, or carry out a stopped `pipeline_prev`. */
export type PipelineProposal =
  | {
      action: "next";
      /** The record whose context is handed on. */
      recordId?: string;
      /** Human nodes only: the form filled in on approval. */
      fields?: PipelineInputField[];
    }
  | {
      action: "prev";
      /** The record of the stopped `pipeline_prev`. */
      recordId: string;
      targetNodeId: string;
      loop: { edge: string; count: number; max: number };
    };

/** Why a node waits for a person, and so what the person can do. */
export type PipelineHumanWait =
  | { kind: "approval"; summary: string; proposal: PipelineProposal }
  | {
      kind: "input";
      summary: string;
      question: string;
      fields: PipelineInputField[];
      askKey?: string;
    };

export type PipelineActorType = "agent" | "ts" | "human" | "system";

export interface PipelineNodeSnapshot {
  id: string;
  name: string;
  executor: PipelineNodeExecutorType;
  gate: PipelineNodeGate;
  allowPrev: boolean;
  prevTargets: string[];
  maxLoops: number;
  allowFinish: boolean;
  /** Human nodes only: the form a person fills in when approving. */
  fields?: PipelineInputField[];
}

export interface PipelineRevisionRecord {
  id?: number;
  projectId: string;
  pipelineId: string;
  version: number;
  topologyHash: string;
  nodesSnapshot: PipelineNodeSnapshot[];
  createdAt: string;
}

export interface PipelineVersionSummary {
  version: number;
  activeRunCount: number;
  totalRunCount: number;
  nodes: PipelineNodeSnapshot[];
}

export interface PipelineSummaryWithVersions {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  currentVersion: number;
  currentTopologyHash: string;
  nodes: PipelineNodeSnapshot[];
  entryInputSchema?: Record<string, unknown>;
  activeVersions: PipelineVersionSummary[];
}

export interface PipelineNodeOutputSummary {
  nodeId: string;
  attempt: number;
  recordId: string;
  action: PipelineActionName;
  summary: string;
  createdAt: string;
}

export type PipelineOutcomeKind = "completed" | "finished" | "cancelled";

/** How a run's flow ended; set once it has ended. */
export interface PipelineRunOutcome {
  kind: PipelineOutcomeKind;
  nodeId: string;
  action: PipelineActionName;
  actorType: PipelineActorType;
  actorId?: string;
  summary: string;
  reason?: string;
  at: string;
}

export type PipelineCleanupStatus = "pending" | "done" | "failed";

export interface PipelineCleanupRecord {
  id?: number;
  runId: string;
  projectId: string;
  key: string;
  cleanupName: string;
  data: Record<string, unknown>;
  sequence: number;
  registeredBy: string;
  status: PipelineCleanupStatus;
  attempts: number;
  nextAttemptAt?: string;
  lastError?: string;
  logs: Array<{
    level: "debug" | "info" | "warn" | "error";
    message: string;
    fields?: Record<string, unknown>;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
}

export interface PipelineRunRecord {
  id?: number;
  runId: string;
  projectId: string;
  pipelineId: string;
  pipelineVersion: number;
  title: string;
  description?: string;
  externalKey?: string;
  externalUrl?: string;
  data: Record<string, unknown>;
  metadata: Record<string, unknown>;
  status: PipelineRunStatus;
  currentNodeId: string;
  activeNodeRunId?: string;
  workspacePath?: string;
  branchName?: string;
  workspaceStatus: PipelineWorkspaceStatus;
  loopCounts: Record<string, number>;
  latestNodeOutputs: Record<string, PipelineNodeOutputSummary>;
  outcome?: PipelineRunOutcome;
  statusSummary?: string;
  createdBy: string;
  stateVersion: number;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
}

export interface PipelineWaitStateEntry {
  status: "waiting" | "done";
  startedAt: string;
  completedAt?: string;
  value?: unknown;
  summary?: string;
}

export interface PipelineStepCacheEntry {
  value?: unknown;
}

/** A person's answer to `ctx.ask(key, ...)`. */
export interface PipelineAskAnswer {
  answeredAt: string;
  actorId?: string;
  values: Record<string, unknown>;
}

export interface PipelineStepState {
  steps?: Record<string, PipelineStepCacheEntry>;
  waits?: Record<string, PipelineWaitStateEntry>;
  asks?: Record<string, PipelineAskAnswer>;
}

export interface PipelineActionContextPayload {
  summary?: string;
  content?: string;
  reason?: string;
  feedback?: string;
  question?: string;
  fields?: PipelineInputField[];
  values?: Record<string, unknown>;
  targetNodeId?: string;
  artifacts?: string[];
  data?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  humanNote?: string;
}

export interface PipelineAgentDecision {
  action: PipelineActionName;
  context: PipelineActionContextPayload;
  turnId?: string;
}

export interface PipelineNodeRunRecord {
  nodeRunId: string;
  runId: string;
  projectId: string;
  pipelineId: string;
  nodeId: string;
  attempt: number;
  sequence: number;
  executorType: PipelineNodeExecutorType;
  triggeredByRecordId?: string;
  /** W3C traceparent of the operation that created this node run (when tracing is enabled). */
  traceparent?: string;
  status: PipelineNodeRunStatus;
  sessionId?: string;
  inputContext: Record<string, unknown>;
  stepState: PipelineStepState;
  nextPollAt?: string;
  pollCount: number;
  agentTurnId?: string;
  reminderSent: boolean;
  pendingDecision?: PipelineAgentDecision;
  humanWait?: PipelineHumanWait;
  outputSummary?: string;
  finalAction?: PipelineActionName;
  errorMessage?: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PipelineActionRecord {
  id?: number;
  recordId: string;
  runId: string;
  projectId: string;
  sequence: number;
  nodeRunId?: string;
  nodeId: string;
  attempt: number;
  action: PipelineActionName;
  actorType: PipelineActorType;
  actorId?: string;
  fromNodeId: string;
  toNodeId?: string;
  fromStatus: PipelineRunStatus;
  toStatus: PipelineRunStatus;
  context: PipelineActionContextPayload;
  result: Record<string, unknown>;
  createdAt: string;
}

export interface PipelineNodeLogRecord {
  id?: number;
  nodeRunId: string;
  runId: string;
  projectId: string;
  sequence: number;
  level: TaskExecutionLogLevel;
  message: string;
  fields?: Record<string, unknown>;
  createdAt: string;
}

export interface PipelineRunDetail {
  run: PipelineRunRecord;
  revision: PipelineRevisionRecord | null;
  nodeRuns: PipelineNodeRunRecord[];
  cleanups: PipelineCleanupRecord[];
  actionCount: number;
}

/** The domain events the pipeline SSE stream carries (see `src/events/types.ts`). */
export type PipelineStreamEventType =
  "pipeline.run.changed" | "pipeline.node.finished" | "pipeline.cleanup.failed";

export interface PipelineStreamEvent {
  id: string;
  type: PipelineStreamEventType;
  at: string;
  projectId: string;
  subject: { kind: "pipeline_run"; id: string };
  data: {
    run: {
      runId: string;
      pipelineId: string;
      pipelineName: string;
      title: string;
      status: PipelineRunStatus;
      currentNodeId: string;
    };
    previousStatus?: PipelineRunStatus;
    nodeId?: string;
    action?: string;
  };
}
