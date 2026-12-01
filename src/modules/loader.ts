import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "../observability/logger.ts";

const DEFAULT_IMPORT_TIMEOUT_MS = 10_000;

/**
 * Whether a file in a project-code directory (`pipelines/`, `tools/`, `tasks/`, `hooks/`,
 * `listeners/`) is a module to load. Files starting with `_` are helpers the modules share;
 * declaration and test files are not modules either.
 */
export function isModuleFile(fileName: string): boolean {
  return (
    fileName.endsWith(".ts") &&
    !fileName.startsWith("_") &&
    !fileName.endsWith(".d.ts") &&
    !fileName.endsWith(".test.ts") &&
    !fileName.endsWith(".spec.ts")
  );
}

/** A missing directory defines no modules; other scan errors must reach the caller. */
export async function readModuleDirectory(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
}

/** The module files directly in `dir`, by file name; none when `dir` does not exist. */
export async function listModuleFiles(dir: string): Promise<string[]> {
  const entries = await readModuleDirectory(dir);
  return entries
    .filter((entry) => entry.isFile() && isModuleFile(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => path.join(dir, name));
}

/**
 * Imports a module file and returns its default export. A file changed since it was last
 * imported is imported anew; an unchanged one comes from the module cache. A module whose
 * top-level code takes longer than `timeoutMs` (10s by default) fails.
 */
export async function importDefault(
  filePath: string,
  options: { readonly timeoutMs?: number | undefined } = {},
): Promise<unknown> {
  const resolved = path.resolve(filePath);
  const { mtimeMs } = await stat(resolved);
  const timeoutMs = options.timeoutMs ?? DEFAULT_IMPORT_TIMEOUT_MS;
  // Bun keeps a query string on a filesystem path as part of the module's identity.
  const module = (await withTimeout(import(`${resolved}?v=${mtimeMs}`), timeoutMs, resolved)) as {
    default?: unknown;
  };
  return module.default;
}

export interface LoadModulesOptions<T> {
  /** What a module is, for log messages: "project hook", "listener", ... */
  readonly kind: string;
  readonly logger: Logger;
  /** Fields added to each log line, such as the project id. */
  readonly logFields?: Readonly<Record<string, unknown>> | undefined;
  readonly timeoutMs?: number | undefined;
  /** Turns a module's default export into what it defines, or throws why it cannot. */
  readonly toItems: (
    exported: unknown,
    filePath: string,
  ) => T | readonly T[] | Promise<T | readonly T[]>;
  /** What makes two items the same one. */
  readonly idOf: (item: T) => string;
}

/**
 * Loads the modules in `dir`, in file name order. A file that fails to load is logged and
 * skipped, and so is an item whose id an earlier file already defined; one broken or clashing
 * file never keeps the others from loading.
 */
export async function loadModules<T>(dir: string, options: LoadModulesOptions<T>): Promise<T[]> {
  const { kind, logger, logFields } = options;
  const items: T[] = [];
  const definedIn = new Map<string, string>();
  for (const filePath of await listModuleFiles(dir)) {
    let defined: readonly T[];
    try {
      const exported = await importDefault(filePath, { timeoutMs: options.timeoutMs });
      const result = await options.toItems(exported, filePath);
      defined = Array.isArray(result) ? result : [result as T];
    } catch (error) {
      logger.error(`failed to load ${kind}`, {
        ...logFields,
        filePath,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    for (const item of defined) {
      const id = options.idOf(item);
      const existingFile = definedIn.get(id);
      if (existingFile) {
        logger.warn(`duplicate ${kind} skipped`, {
          ...logFields,
          id,
          existingFile,
          skippedFile: filePath,
        });
        continue;
      }
      definedIn.set(id, filePath);
      items.push(item);
    }
  }
  return items;
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  filePath: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`loading ${filePath} timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
