import type { components, paths } from "./schema.gen";

type Schemas = components["schemas"];
type Json<
  P extends keyof paths,
  M extends "get" | "post" | "delete",
  S extends number = 200,
> = paths[P][M] extends { responses: infer R }
  ? R extends Record<S, { content: { "application/json": infer B } }>
    ? B
    : never
  : never;

export type ProjectSummary = Schemas["ProjectSummary"];
export type ProjectOverview = Schemas["ProjectOverview"];
export type ProjectMetrics = Schemas["ProjectMetrics"];
export type ProjectMetricsRange = ProjectMetrics["range"];
export type ProjectSkill = Schemas["ProjectSkill"];
export type ProjectTool = Schemas["ProjectTool"];
export type ProjectHook = Schemas["ProjectHook"];
export type ProjectListener = Schemas["ProjectListener"];
export type ReloadKind =
  paths["/api/v1/projects/{projectId}/reload/{kind}"]["post"]["parameters"]["path"]["kind"];

export type RuntimeCatalogEntry = Schemas["RuntimeCatalogEntry"];
export type RuntimeModel = Schemas["RuntimeModel"];

export type SessionRoute = Schemas["SessionRoute"];
export type SessionStatus = SessionRoute["status"];
export type SessionUsageSummary = NonNullable<Schemas["SessionUsageSummary"]>;
export type SessionDetail = Json<"/api/v1/sessions/{sessionId}", "get">;
export type ArtifactRecord = Schemas["ArtifactRecord"];
export type EventRecord = Schemas["EventRecord"];
export type CreateSessionBody = NonNullable<
  paths["/api/v1/sessions"]["post"]["requestBody"]
>["content"]["application/json"];
export type ReasoningEffort = NonNullable<CreateSessionBody["reasoningEffort"]>;

export type ScheduledJobRecord = Schemas["ScheduledJobRecord"];

export type PipelineSummary = Schemas["PipelineSummaryWithVersions"];
export type PipelineNodeSnapshot = Schemas["PipelineNodeSnapshot"];
export type PipelineRunRecord = Schemas["PipelineRunRecord"];
export type PipelineRunStatus = PipelineRunRecord["status"];
export type PipelineRunDetail = Json<"/api/v1/pipeline-runs/{runId}", "get">;
export type PipelineNodeRunRecord = Schemas["PipelineNodeRunRecord"];
export type PipelineNodeRunStatus = PipelineNodeRunRecord["status"];
export type PipelineActionRecord = Schemas["PipelineActionRecord"];
export type PipelineActionName = PipelineActionRecord["action"];
export type PipelineCleanupRecord = Schemas["PipelineCleanupRecord"];
export type PipelineNodeLogRecord = Schemas["PipelineNodeLogRecord"];
export type PipelineHumanWait = Schemas["PipelineHumanWait"];
export type PipelineProposal = Schemas["PipelineProposal"];
export type PipelineRunOutcome = Schemas["PipelineRunOutcome"];
export type InputField = NonNullable<PipelineNodeSnapshot["fields"]>[number];
export type StartRunBody = NonNullable<
  paths["/api/v1/projects/{projectId}/pipelines/{pipelineId}/runs"]["post"]["requestBody"]
>["content"]["application/json"];

export type TaskDefinition = Schemas["TaskWithSchedule"];
export type TaskExecutionRecord = Schemas["TaskExecutionRecord"];
export type TaskExecutionStatus = TaskExecutionRecord["status"];
export type TaskExecutionLogRecord = Schemas["TaskExecutionLogRecord"];
export type LogLevel = TaskExecutionLogRecord["level"];

export type MemorySummary = Schemas["MemorySummary"];
export type MemoryStatus = MemorySummary["status"];
export type MemoryView = Schemas["MemoryView"];
export type MemoryTree = Schemas["MemoryTree"];
export type MemoryCategoryEntry = MemoryTree["categories"][number];
export type MemoryKeywordEntry = MemoryCategoryEntry["keywords"][number];
export type MemoryNode = Schemas["MemoryNode"];
export type MemoryRevision = Schemas["MemoryRevision"];
export type MemoryRevisionOp = MemoryRevision["op"];
export type MemoryMetrics = Schemas["MemoryMetrics"];
export type CreateMemoryCategoryBody = NonNullable<
  paths["/api/v1/projects/{projectId}/memory/categories"]["post"]["requestBody"]
>["content"]["application/json"];
export type UpdateMemoryNodeBody = NonNullable<
  paths["/api/v1/projects/{projectId}/memory/keywords/{name}"]["patch"]["requestBody"]
>["content"]["application/json"];
export type UpdateMemoryBody = NonNullable<
  paths["/api/v1/projects/{projectId}/memory/memories/{hash}"]["patch"]["requestBody"]
>["content"]["application/json"];
