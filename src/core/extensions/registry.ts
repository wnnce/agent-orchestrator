import path from "node:path";
import { z } from "zod";
import type { ProjectConfig } from "../../domain/types.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import type { ToolRegistry } from "../tools/registry.ts";
import { loadExtensions, toLoadedExtension, type LoadedExtension } from "./loader.ts";
import type { DefinedExtension } from "./sdk.ts";

/** An extension a project runs, with its settings from `project.yaml` already validated. */
export interface ActiveExtension extends LoadedExtension {
  readonly options: unknown;
}

export interface ProjectExtensionsDeps {
  readonly project: ProjectConfig;
  /** The framework's own extensions, ahead of all others. */
  readonly builtin: readonly DefinedExtension[];
  /** `projects/.extensions/`, the extensions every project runs. */
  readonly sharedDir?: string | undefined;
  /** The project's directory; its own extensions are in `extensions/` there. */
  readonly projectDir?: string | undefined;
  /** Where the extensions' tools are offered to the project's agents. */
  readonly tools: ToolRegistry;
  readonly logger: Logger;
}

/** What an extension without an options schema accepts in `project.yaml`: nothing. */
const NO_OPTIONS = z.object({}).strict();

/**
 * The extensions a project runs, in order: built-in, shared, then the project's own, each in file
 * name order. Loading replaces the whole set, and the tools of the extensions with it.
 */
export class ProjectExtensions {
  private current: readonly ActiveExtension[] = [];

  constructor(private readonly deps: ProjectExtensionsDeps) {}

  /** The extensions that run, in order. */
  active(): readonly ActiveExtension[] {
    return this.current;
  }

  /**
   * Loads the extensions again and returns how many run. One that fails to load, repeats an id,
   * has invalid settings or brings a tool whose name is taken is left out, with an error logged;
   * the others are not affected. The new set applies from the next turn on.
   */
  async load(): Promise<number> {
    const { project, logger } = this.deps;
    const settings = project.extensions ?? {};
    const active: ActiveExtension[] = [];
    const seen = new Set<string>();
    const toolNames = new Set<string>();
    for (const extension of await this.candidates()) {
      const fields = { projectId: project.id, extensionId: extension.id };
      if (seen.has(extension.id)) {
        logger.error("extension skipped: another extension has the same id", {
          ...fields,
          filePath: extension.filePath,
        });
        continue;
      }
      seen.add(extension.id);
      const { enabled, ...options } = settings[extension.id] ?? {};
      if (enabled === false) continue;
      const parsed = (extension.optionsSchema ?? NO_OPTIONS).safeParse(options);
      if (!parsed.success) {
        logger.error("extension skipped: invalid settings in project.yaml", {
          ...fields,
          error: parsed.error.issues.map((issue) => issue.message).join("; "),
        });
        continue;
      }
      const clash = extension.tools.find(
        (tool) =>
          toolNames.has(tool.name) ||
          (this.deps.tools.sourceOf(tool.name) ?? "extension") !== "extension",
      );
      if (clash) {
        logger.error("extension skipped: one of its tools has a name already taken", {
          ...fields,
          tool: clash.name,
        });
        continue;
      }
      for (const tool of extension.tools) toolNames.add(tool.name);
      active.push({ ...extension, options: parsed.data });
    }
    for (const id of Object.keys(settings)) {
      if (!seen.has(id)) {
        logger.error("project.yaml configures an extension that does not exist", {
          projectId: project.id,
          extensionId: id,
        });
      }
    }
    this.deps.tools.replaceSource(
      "extension",
      active.flatMap((extension) => extension.tools),
    );
    this.current = active;
    if (active.length > 0) {
      logger.info("extensions loaded", {
        projectId: project.id,
        extensions: active.map((extension) => extension.id),
      });
    }
    return active.length;
  }

  private async candidates(): Promise<LoadedExtension[]> {
    const { builtin, sharedDir, projectDir, logger } = this.deps;
    const loaded: LoadedExtension[] = [];
    for (const extension of builtin) {
      try {
        loaded.push(toLoadedExtension(extension, "builtin"));
      } catch (error) {
        logger.error("built-in extension is invalid", { error: (error as Error).message });
      }
    }
    if (sharedDir) loaded.push(...(await loadExtensions(sharedDir, "shared", logger)));
    if (projectDir) {
      const dir = path.join(projectDir, "extensions");
      loaded.push(...(await loadExtensions(dir, "project", logger, projectDir)));
    }
    return loaded;
  }
}
