import path from "node:path";
import { loadExtensions } from "../../core/extensions/loader.ts";
import { loadProjectTools } from "../../core/tools/loader.ts";
import { loadProjectHooks } from "../../features/hooks/loader.ts";
import { loadListeners } from "../../features/listeners/loader.ts";
import { loadProjectPipelines } from "../../features/pipelines/loader.ts";
import { TaskLoader } from "../../features/tasks/loader.ts";
import { loadProjects, type AppConfig } from "../../platform/config/config.ts";
import { Logger } from "../../platform/observability/logger.ts";

/** How many definitions of each kind a project has. */
export interface ProjectCheck {
  readonly id: string;
  readonly tasks: number;
  readonly pipelines: number;
  readonly tools: number;
  readonly hooks: number;
  readonly listeners: number;
  readonly extensions: number;
}

export interface CheckReport {
  readonly projects: readonly ProjectCheck[];
  readonly shared: { readonly listeners: number; readonly extensions: number };
  /** What failed to load, one line each. */
  readonly problems: readonly string[];
}

/**
 * Loads every project the configuration names and all of its code, the way starting the service
 * does, without starting anything: what fails is reported instead of only logged.
 */
export async function checkProjects(config: AppConfig): Promise<CheckReport> {
  const problems: string[] = [];
  // The loaders log what they skip; their errors are the problems.
  const logger = new Logger({
    level: "error",
    sink: (line) => problems.push(describeProblem(line)),
  });
  const { projectsDir } = config.storage;
  const loaded = await loadProjects(projectsDir);
  for (const failure of loaded.failures) problems.push(`${failure.projectDir}: ${failure.error}`);

  const projects: ProjectCheck[] = [];
  for (const project of loaded.projects) {
    const { id, projectDir, vars } = project;
    const tasks = await new TaskLoader(logger).loadProjectTasks(projectDir, id, { vars });
    const pipelines = await loadProjectPipelines({
      projectId: id,
      projectDir,
      projectVars: vars,
      logger,
    });
    const tools = await loadProjectTools(projectDir, id, logger);
    const hooks = await loadProjectHooks(projectDir, id, logger);
    const listeners = await loadListeners(path.join(projectDir, "listeners"), logger, projectDir);
    const extensions = await loadExtensions(
      path.join(projectDir, "extensions"),
      "project",
      logger,
      projectDir,
    );
    projects.push({
      id,
      tasks: tasks.length,
      pipelines: pipelines.length,
      tools: tools.length,
      hooks: hooks.size,
      listeners: listeners.length,
      extensions: extensions.length,
    });
  }
  const sharedListeners = await loadListeners(path.join(projectsDir, ".listeners"), logger);
  const sharedExtensions = await loadExtensions(
    path.join(projectsDir, ".extensions"),
    "shared",
    logger,
  );
  return {
    projects,
    shared: { listeners: sharedListeners.length, extensions: sharedExtensions.length },
    problems,
  };
}

/** A logged error as one line: what failed, where, and why. */
function describeProblem(line: string): string {
  const entry = JSON.parse(line) as Record<string, unknown>;
  const where = entry.filePath ?? entry.projectId;
  return [entry.message, where, entry.error].filter((part) => part !== undefined).join(": ");
}
