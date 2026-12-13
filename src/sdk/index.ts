/**
 * Everything project code imports from the orchestrator, as `agent-orchestrator/sdk`: the
 * service configuration, each project's `project.ts`, and its tasks, pipelines, tools, hooks,
 * listeners and extensions. Use its `z` rather than a zod of your own, so that schemas are made
 * by the same zod the orchestrator checks them with:
 *
 * ```ts
 * import { defineTask, z } from "agent-orchestrator/sdk";
 * ```
 *
 * Nothing inside `src/` imports this module.
 */
export { z } from "zod";

// Configuration: `orchestrator.config.ts` and `projects/<id>/project.ts`.
export {
  defineConfig,
  defineProject,
  type OrchestratorConfig,
  type ProjectDefinition,
  type ProjectDefinitionContext,
  type ProjectSettings,
} from "../platform/config/config.ts";

// What project code acts through.
export type {
  CreateArtifactParams,
  PipelineRunQuery,
  PipelineRunView,
  PipelineRunsFilter,
  ProjectArtifacts,
  ProjectContext,
  ProjectEvents,
  ProjectInfo,
  ProjectMcp,
  ProjectMemory,
  ProjectPipelines,
  ProjectSessions,
  StartSessionParams,
  StartedSession,
  StudioLinks,
  TaskState,
} from "../core/context/types.ts";
export type { McpToolCallOptions, McpToolInfo, McpToolResult } from "../platform/mcp/index.ts";
export { HttpError, type HttpClient, type HttpRequestInit } from "../platform/http/client.ts";
export type {
  MemoryBrowseResult,
  MemoryCategoryEntry,
  MemoryForgetInput,
  MemoryKeywordEntry,
  MemorySaveInput,
  MemorySaveResult,
  MemorySearchHit,
  MemorySearchOptions,
  MemoryStatus,
  MemorySummary,
  MemoryTree,
  MemoryView,
} from "../domain/memory.ts";
export type {
  NotificationField,
  NotificationLevel,
  NotificationLink,
  NotificationMessage,
  NotificationOptions,
  NotificationReceipt,
} from "../platform/notifications/types.ts";

// Agent tools: `projects/<id>/tools/`.
export { defineTool, type ToolContext, type ToolDefinition } from "../core/tools/types.ts";

// Extensions: `projects/<id>/extensions/`.
export {
  defineExtension,
  type AfterTurnContext,
  type BeforeTurnContext,
  type DefinedExtension,
  type ExtensionContext,
  type ExtensionSession,
  type ExtensionSpec,
  type TurnContribution,
} from "../core/extensions/sdk.ts";

// Tasks: `projects/<id>/tasks/`.
export {
  defineTask,
  type DefinedTask,
  type TaskContext,
  type TaskRun,
  type TaskSpec,
} from "../features/tasks/sdk.ts";

// Pipelines: `projects/<id>/pipelines/`.
export {
  defineCleanup,
  defineHandler,
  definePipeline,
  node,
  type AgentNodeSpec,
  type CodeNodeSpec,
  type DefinePipelineConfig,
  type HumanNodeSpec,
  type PipelineBlueprint,
  type PipelineNodeSpec,
  type TsHandlerSpec,
} from "../features/pipelines/sdk.ts";
export {
  field,
  type FieldBuilder,
  type FieldBuilderMap,
  type InferFieldValues,
} from "../features/pipelines/input-fields.ts";
export type {
  CleanupContext,
  NodeContext,
  PipelineCleanupSpec,
  PipelineTsHandler,
  PipelineTsResult,
} from "../features/pipelines/types.ts";

// HTTP hooks: `projects/<id>/hooks/`.
export {
  defineHook,
  type DefinedHook,
  type HookContext,
  type HookHandle,
  type HookSpec,
} from "../features/hooks/sdk.ts";

// Listeners: `projects/<id>/listeners/` and `projects/.listeners/`.
export {
  defineListener,
  type DefinedListener,
  type ListenerContext,
  type ListenerSpec,
} from "../features/listeners/sdk.ts";
export {
  pipelineStatusAlerts,
  turnFailureAlerts,
  type PipelineStatusAlertsOptions,
  type TurnFailureAlertsOptions,
} from "../features/listeners/presets.ts";
export type { DomainEvent, DomainEventType, EventWhere } from "../core/events/index.ts";
