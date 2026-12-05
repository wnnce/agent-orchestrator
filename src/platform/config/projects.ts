import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { z } from "zod";
import { PROJECT_ID_RE, projectFileSchema } from "../../domain/schemas.ts";
import type { ProjectConfig } from "../../domain/types.ts";
import { loadDotenvFile } from "./dotenv.ts";

/** The file in a project's directory that declares the project. */
export const PROJECT_FILE = "project.ts";

/** What a project's `project.ts` declares. */
export type ProjectSettings = z.input<typeof projectFileSchema>;

export interface ProjectDefinitionContext {
  /** The variables of the project's `.env`. */
  readonly env: Readonly<Record<string, string>>;
}

/** The settings, or a function of the project's `.env` that gives them. */
export type ProjectDefinition =
  ProjectSettings | ((context: ProjectDefinitionContext) => ProjectSettings);

/** Declares a project in its `project.ts`. */
export function defineProject(definition: ProjectDefinition): ProjectDefinition {
  return definition;
}

export interface ProjectLoadFailure {
  readonly projectDir: string;
  readonly error: string;
}

export interface LoadedProjects {
  readonly projects: ProjectConfig[];
  /** Projects that could not be loaded; the others are loaded all the same. */
  readonly failures: ProjectLoadFailure[];
}

/**
 * Loads the projects under `dir`: every directory except those whose name starts with a dot
 * (shared `.skills`, `.listeners`, `.extensions`). Disabled projects are left out.
 */
export async function loadProjects(dir: string): Promise<LoadedProjects> {
  const projects: ProjectConfig[] = [];
  const failures: ProjectLoadFailure[] = [];
  if (!existsSync(dir)) return { projects, failures };
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const projectDir = path.join(dir, entry.name);
    try {
      const project = await loadProject(projectDir);
      if (project) projects.push(project);
    } catch (error) {
      failures.push({ projectDir, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { projects, failures };
}

/** The project in `projectDir`, or null when it is disabled. */
export async function loadProject(projectDir: string): Promise<ProjectConfig | null> {
  const id = path.basename(projectDir);
  if (!PROJECT_ID_RE.test(id)) {
    throw new Error(`"${id}" is not a project id: use letters, digits, ".", "_" and "-"`);
  }
  const file = path.join(projectDir, PROJECT_FILE);
  if (!existsSync(file)) throw new Error(`${projectDir} has no ${PROJECT_FILE}`);
  const env = await loadDotenvFile(path.join(projectDir, ".env"));
  const module = (await import(pathToFileURL(file).href)) as { default?: unknown };
  const definition = module.default;
  if (definition === undefined) {
    throw new Error(`${file} must export the project: export default defineProject({...})`);
  }
  const settings =
    typeof definition === "function"
      ? (definition as (context: ProjectDefinitionContext) => unknown)({ env })
      : definition;
  const parsed = projectFileSchema.safeParse(settings);
  if (!parsed.success) {
    // Issues name the fields only: values may be credentials.
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join(".") || "project"}: ${issue.message}`,
    );
    throw new Error(`invalid ${file}: ${issues.join("; ")}`);
  }
  const { enabled, ...project } = parsed.data;
  if (!enabled) return null;
  return { id, projectDir, ...project, ...(Object.keys(env).length > 0 ? { env } : {}) };
}
