/**
 * Everything project code imports from the orchestrator. Files under `projects/<id>/` (tasks,
 * pipelines, tools, hooks, listeners, extensions) import from this module only, so the
 * orchestrator's own layout can change without breaking them:
 *
 * ```ts
 * import { defineTask, z } from "../../../src/sdk/index.ts";
 * ```
 *
 * Nothing inside `src/` imports this module.
 */
export { z } from "zod";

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
  TaskState,
} from "../core/context/types.ts";
export type { McpToolCallOptions, McpToolInfo, McpToolResult } from "../platform/mcp/index.ts";
export type {
  MemoryBrowseResult,
  MemoryCategoryEntry,
  MemoryForgetInput,
  MemoryKeywordEntry,
  MemoryRecallHit,
  MemoryRecallOptions,
  MemorySaveInput,
  MemorySaveResult,
  MemorySearchHit,
  MemorySearchOptions,
  MemoryStatus,
  MemorySummary,
  MemoryTree,
  MemoryView,
} from "../domain/memory.ts";
export type { NotificationMessage, NotificationOptions } from "../platform/notifications/types.ts";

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
