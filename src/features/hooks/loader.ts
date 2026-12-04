import path from "node:path";
import { loadModules } from "../../core/modules/index.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import { HOOK_ID_RE, hookSpecSchema, isDefinedHook, type DefinedHook } from "./sdk.ts";

/** A hook loaded from a project, under the id it is served at. */
export interface LoadedHook extends DefinedHook {
  readonly id: string;
  readonly filePath: string;
}

/**
 * Loads the hooks in `projects/<id>/hooks/`, in file name order. A file that fails to load is
 * logged and skipped; when two files declare the same id, the first one is kept.
 */
export async function loadProjectHooks(
  projectDir: string,
  projectId: string,
  logger: Logger,
): Promise<Map<string, LoadedHook>> {
  const hooks = await loadModules(path.join(projectDir, "hooks"), {
    rootDir: projectDir,
    kind: "project hook",
    logger,
    logFields: { projectId },
    toItems: toLoadedHook,
    idOf: (hook) => hook.id,
  });
  return new Map(hooks.map((hook) => [hook.id, hook]));
}

function toLoadedHook(exported: unknown, filePath: string): LoadedHook {
  if (!isDefinedHook(exported)) {
    throw new Error("expected a default export created with defineHook(...)");
  }
  const parsed = hookSpecSchema.safeParse(exported);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => issue.message).join("; "));
  }
  const id = exported.id ?? path.basename(filePath, ".ts");
  if (!HOOK_ID_RE.test(id)) {
    throw new Error(`invalid hook id "${id}"; declare an id matching ${HOOK_ID_RE}`);
  }
  return { ...exported, id, filePath };
}
