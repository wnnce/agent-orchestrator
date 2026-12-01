import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import type { ProjectConfig, ProjectVars } from "../domain/types.ts";
import {
  createModuleImporter,
  importDefault,
  isModuleFile,
  readModuleDirectory,
  type ModuleImporter,
} from "../modules/index.ts";
import { Logger } from "../observability/logger.ts";
import { findMissingProjectVars } from "../prompt/template.ts";
import { isDefinedTask, type TaskRun, taskSpecSchema } from "./sdk.ts";
import { taskFrontmatterSchema, type TaskDefinition } from "./types.ts";

export interface LoadTasksOptions {
  /** Project vars, to warn about prompts that reference undefined ones. */
  readonly vars?: ProjectVars | undefined;
  readonly initTimeoutMs?: number | undefined;
}

interface LoadedTsModule {
  readonly tasks: TaskDefinition[];
  readonly handlers: ReadonlyMap<TaskDefinition, TaskRun>;
}

/**
 * Parses markdown file content and YAML frontmatter into a TaskDefinition.
 */
export function parseTaskMarkdown(
  content: string,
  filePath: string,
  projectId: string,
): TaskDefinition {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    throw new Error(
      `Invalid task markdown format in ${filePath}: Missing YAML frontmatter block (--- ... ---)`,
    );
  }

  const rawYaml = match[1] ?? "";
  const promptTemplate = match[2]?.trim() ?? "";

  let parsedYaml: unknown;
  try {
    parsedYaml = parseYaml(rawYaml);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse YAML frontmatter in ${filePath}: ${msg}`);
  }

  const result = taskFrontmatterSchema.safeParse(parsedYaml);
  if (!result.success) {
    throw new Error(`Frontmatter validation failed in ${filePath}: ${result.error.message}`);
  }

  const baseName = path.basename(filePath, ".md");
  const taskId = result.data.id || baseName;
  const taskKey = `${projectId}:${taskId}`;
  const rawRuntime = result.data.runtime;
  const taskRuntime =
    rawRuntime && (rawRuntime.type || rawRuntime.model || rawRuntime.reasoningEffort)
      ? {
          ...(rawRuntime.type ? { type: rawRuntime.type } : {}),
          ...(rawRuntime.model ? { model: rawRuntime.model } : {}),
          ...(rawRuntime.reasoningEffort ? { reasoningEffort: rawRuntime.reasoningEffort } : {}),
        }
      : undefined;

  return {
    taskKey,
    projectId,
    taskId,
    name: result.data.name,
    cron: result.data.cron,
    timezone: result.data.timezone,
    enabled: result.data.enabled,
    description: result.data.description,
    promptTemplate,
    filePath,
    sourceFormat: "markdown",
    type: "agent",
    ...(result.data.timeoutMs !== undefined ? { timeoutMs: result.data.timeoutMs } : {}),
    ...(taskRuntime ? { runtime: taskRuntime } : {}),
  };
}

/**
 * Imports a TypeScript task module: its default export is a `defineTask(...)` task, or an array
 * of them that each have an `id`.
 */
export async function loadTsTaskModule(
  filePath: string,
  projectId: string,
  load: ModuleImporter = importDefault,
): Promise<LoadedTsModule> {
  const absPath = path.resolve(filePath);
  let defaultExport: unknown;
  try {
    defaultExport = await load(absPath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to import TS task module ${absPath}: ${msg}`);
  }

  const exported = Array.isArray(defaultExport) ? defaultExport : [defaultExport];
  if (exported.length === 0 || !exported.every(isDefinedTask)) {
    throw new Error(
      `Invalid TS task module ${absPath}: must default-export defineTask(...) or an array of them`,
    );
  }

  const baseName = path.basename(absPath, ".ts");
  const isMultiTask = exported.length > 1;
  const tasks: TaskDefinition[] = [];
  const handlers = new Map<TaskDefinition, TaskRun>();
  const fileTaskIds = new Set<string>();

  for (let idx = 0; idx < exported.length; idx++) {
    const parsed = taskSpecSchema.safeParse(exported[idx]);
    if (!parsed.success) {
      throw new Error(`Invalid task #${idx + 1} in ${absPath}: ${parsed.error.message}`);
    }

    const data = parsed.data;
    if (isMultiTask && !data.id) {
      throw new Error(
        `Invalid TS task module ${absPath}: it exports ${exported.length} tasks, so every task must specify an explicit "id"`,
      );
    }

    const taskId = data.id ?? baseName;
    if (fileTaskIds.has(taskId)) {
      throw new Error(`Duplicate task id "${taskId}" in ${absPath}`);
    }
    fileTaskIds.add(taskId);

    const taskKey = `${projectId}:${taskId}`;
    const task: TaskDefinition = {
      taskKey,
      projectId,
      taskId,
      name: data.name,
      cron: data.cron,
      timezone: data.timezone,
      enabled: data.enabled,
      description: data.description,
      promptTemplate: "",
      filePath: absPath,
      sourceFormat: "typescript",
      type: "ts",
      ...(data.timeoutMs !== undefined ? { timeoutMs: data.timeoutMs } : {}),
    };
    tasks.push(task);
    handlers.set(task, data.run);
  }

  return { tasks, handlers };
}

export class TaskLoader {
  // Queued tasks hold their definition (and thus its handler) across future reloads.
  private readonly tsHandlers = new WeakMap<TaskDefinition, TaskRun>();

  constructor(private readonly logger = new Logger()) {}

  /**
   * Scans and loads all tasks/*.md and tasks/*.ts files under the specified project directory.
   */
  async loadProjectTasks(
    projectDir: string,
    projectId: string,
    options: LoadTasksOptions = {},
  ): Promise<TaskDefinition[]> {
    const tasksDir = path.resolve(projectDir, "tasks");

    const entries = await readModuleDirectory(tasksDir);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const loadTs = entries.some((entry) => entry.isFile() && isModuleFile(entry.name))
      ? await createModuleImporter(projectDir, options.initTimeoutMs)
      : undefined;

    const tasks: TaskDefinition[] = [];
    const seenTaskKeys = new Set<string>();

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = path.join(tasksDir, entry.name);

      if (entry.name.endsWith(".md")) {
        try {
          const content = await readFile(filePath, "utf8");
          const task = parseTaskMarkdown(content, filePath, projectId);
          if (seenTaskKeys.has(task.taskKey)) {
            this.logger.error("duplicate task id detected; skipping task", {
              taskKey: task.taskKey,
              filePath,
            });
            continue;
          }
          seenTaskKeys.add(task.taskKey);
          if (task.promptTemplate) {
            const missingVars = findMissingProjectVars(task.promptTemplate, options.vars);
            if (missingVars.length > 0) {
              this.logger.warn("task prompt references undefined project vars", {
                taskKey: task.taskKey,
                filePath,
                missingVars,
              });
            }
          }
          tasks.push(task);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.error("failed to load task markdown", { filePath, error: msg });
        }
        continue;
      }

      if (loadTs && isModuleFile(entry.name)) {
        try {
          const loaded = await loadTsTaskModule(filePath, projectId, loadTs);
          for (const [task, handler] of loaded.handlers) {
            if (seenTaskKeys.has(task.taskKey)) {
              this.logger.error("duplicate task id detected; skipping ts task", {
                taskKey: task.taskKey,
                filePath,
              });
              continue;
            }
            seenTaskKeys.add(task.taskKey);
            tasks.push(task);
            this.tsHandlers.set(task, handler);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.error("failed to load ts task module", { filePath, error: msg });
        }
      }
    }

    return tasks;
  }

  /** Returns the handler belonging to a published TypeScript task definition. */
  resolveTsHandler(task: TaskDefinition): TaskRun {
    const handler = this.tsHandlers.get(task);
    if (!handler) throw new Error(`TS task "${task.taskKey}" has no loaded handler`);
    return handler;
  }

  /**
   * Scans and loads tasks across all configured projects.
   */
  async loadAllTasks(projects: readonly ProjectConfig[]): Promise<TaskDefinition[]> {
    const allTasks: TaskDefinition[] = [];
    for (const project of projects) {
      if (!project.projectDir) continue;
      const tasks = await this.loadProjectTasks(project.projectDir, project.id, {
        vars: project.vars,
      });
      allTasks.push(...tasks);
    }
    return allTasks;
  }
}
