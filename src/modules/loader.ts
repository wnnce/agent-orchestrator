import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "../observability/logger.ts";
import { ProjectModuleSnapshot } from "./project-modules.ts";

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

interface ImportModuleOptions {
  /** The boundary for reloading local imports. Defaults to the entry's directory. */
  readonly rootDir?: string | undefined;
  readonly timeoutMs?: number | undefined;
}

/** Loads one module with a fresh snapshot of its local imports. */
export async function importDefault(
  filePath: string,
  options: ImportModuleOptions = {},
): Promise<unknown> {
  const load = await createModuleImporter(
    options.rootDir ?? path.dirname(path.resolve(filePath)),
    options.timeoutMs,
  );
  return load(filePath);
}

export type ModuleImporter = (filePath: string) => Promise<unknown>;

/** Captures one version to share across a set of module entries. */
export async function createModuleImporter(
  rootDir: string,
  timeoutMs = DEFAULT_IMPORT_TIMEOUT_MS,
): Promise<ModuleImporter> {
  const snapshot = await ProjectModuleSnapshot.capture(rootDir);
  return (filePath) => importEntry(snapshot.entry(filePath), filePath, timeoutMs);
}

async function importEntry(entry: string, filePath: string, timeoutMs: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`loading ${filePath} timed out after ${timeoutMs}ms`)),
        timeoutMs,
      );
    });
    const module: { default?: unknown } = await Promise.race([import(entry), deadline]);
    return module.default;
  } finally {
    clearTimeout(timer);
  }
}

export interface LoadModulesOptions<T> extends ImportModuleOptions {
  /** What a module is, for log messages: "project hook", "listener", ... */
  readonly kind: string;
  readonly logger: Logger;
  /** Fields added to each log line, such as the project id. */
  readonly logFields?: Readonly<Record<string, unknown>> | undefined;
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
  const files = await listModuleFiles(dir);
  if (files.length === 0) return items;
  const load = await createModuleImporter(options.rootDir ?? dir, options.timeoutMs);
  for (const filePath of files) {
    let defined: readonly T[];
    try {
      const exported = await load(filePath);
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
