import type { ProjectConfig } from "../domain/types.ts";
import type { AppConfig } from "../platform/config/config.ts";
import type { Logger } from "../platform/observability/logger.ts";
import type { RuntimeModelLister } from "./models.ts";
import type { AgentRuntime, RuntimeCapabilities } from "./runtime.ts";

/**
 * Context passed to a RuntimeFactory when instantiating an AgentRuntime for a project.
 */
export interface RuntimeFactoryContext {
  project: ProjectConfig;
  logger: Logger;
  config: AppConfig;
  globalProject?: ProjectConfig | undefined;
}

/**
 * Factory function for creating an AgentRuntime instance.
 */
export type RuntimeFactory = (context: RuntimeFactoryContext) => AgentRuntime;

/**
 * Adapter interface for object-based runtime registrations.
 */
export interface RuntimeAdapter {
  readonly name?: string | undefined;
  readonly type?: string | undefined;
  readonly description?: string | undefined;
  readonly capabilities?: RuntimeCapabilities | undefined;
  readonly defaultReasoningEfforts?: readonly string[] | undefined;
  readonly internal?: boolean | undefined;
  readonly listModels?: RuntimeModelLister | undefined;
  create(context: RuntimeFactoryContext): AgentRuntime;
}
