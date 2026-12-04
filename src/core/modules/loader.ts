import type { Dirent } from "node:fs";
import { mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Logger } from "../../platform/observability/logger.ts";

const DEFAULT_IMPORT_TIMEOUT_MS = 10_000;

/**
 * Whether a file in a project-code directory (`pipelines/`, `tools/`, `tasks/`, `hooks/`,
 * `listeners/`, `extensions/`) is a module to load. Files starting with `_` are helpers the modules share;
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
  /** The boundary for bundling local imports. Defaults to the entry's directory. */
  readonly rootDir?: string | undefined;
  readonly timeoutMs?: number | undefined;
}

/** Loads a fresh snapshot of a module and its local imports, within a single time budget. */
export async function importDefault(
  filePath: string,
  options: ImportModuleOptions = {},
): Promise<unknown> {
  const directory = await mkdtemp(path.join(tmpdir(), "ao-module-"));
  const snapshot = path.join(directory, "module.mjs");
  const timeoutMs = options.timeoutMs ?? DEFAULT_IMPORT_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`loading ${filePath} timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
  });
  try {
    const contents = await Promise.race([buildSnapshot(filePath, options.rootDir), deadline]);
    await Promise.race([writeFile(snapshot, contents), deadline]);
    const module: { default?: unknown } = await Promise.race([
      import(pathToFileURL(snapshot).href),
      deadline,
    ]);
    return module.default;
  } finally {
    clearTimeout(timer);
    await rm(directory, { recursive: true, force: true });
  }
}

async function buildSnapshot(filePath: string, rootDir?: string): Promise<string> {
  const entry = await realpath(filePath);
  const root = rootDir === undefined ? path.dirname(entry) : await realpath(rootDir);
  const built = await Bun.build({
    entrypoints: [entry],
    target: "bun",
    format: "esm",
    packages: "external",
    throw: false,
    plugins: [
      {
        name: "project module snapshot",
        setup(build) {
          build.onResolve({ filter: /.*/ }, (args) => resolveSnapshotImport(root, args));
          build.onLoad({ filter: /\.(?:[cm]?[jt]s|[jt]sx)$/ }, preserveSourceLocation);
        },
      },
    ],
  });
  const output = built.outputs.find((artifact) => artifact.kind === "entry-point");
  if (!built.success || !output) {
    throw new Error(`failed to build ${entry}: ${built.logs.map((log) => log.message).join("\n")}`);
  }
  return output.text();
}

async function resolveSnapshotImport(
  root: string,
  { path: specifier, importer, resolveDir }: Bun.OnResolveArgs,
): Promise<Bun.OnResolveResult | undefined> {
  if (!importer) return;
  const resolved = Bun.resolveSync(specifier, resolveDir);
  if (!path.isAbsolute(resolved)) return { path: resolved, external: true };
  const target = await realpath(resolved);
  const relative = path.relative(root, target);
  const isInside =
    relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  const isFileImport = specifier.startsWith(".") || path.isAbsolute(specifier);
  // Absolute paths keep external imports resolvable from the temporary directory.
  return { path: target, external: !(isFileImport && isInside) };
}

async function preserveSourceLocation(source: Bun.OnLoadArgs): Promise<Bun.OnLoadResult> {
  const { loader } = source;
  if (loader !== "js" && loader !== "jsx" && loader !== "ts" && loader !== "tsx") return;
  const contents = await Bun.file(source.path).text();
  if (!/\bimport\s*\.\s*meta\b/.test(contents)) return { contents, loader };
  // Each helper also needs its own location for reads relative to its source file.
  const transpiler = new Bun.Transpiler({
    loader,
    define: {
      "import.meta.url": JSON.stringify(pathToFileURL(source.path).href),
      "import.meta.dir": JSON.stringify(path.dirname(source.path)),
      "import.meta.path": JSON.stringify(source.path),
      "import.meta.dirname": JSON.stringify(path.dirname(source.path)),
      "import.meta.filename": JSON.stringify(source.path),
    },
  });
  return { contents: transpiler.transformSync(contents), loader: "js" };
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
  for (const filePath of await listModuleFiles(dir)) {
    let defined: readonly T[];
    try {
      const exported = await importDefault(filePath, options);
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
