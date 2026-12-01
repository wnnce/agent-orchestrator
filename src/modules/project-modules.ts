import { constants, mkdtempSync, realpathSync, rmSync } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "es-module-lexer/js";

const SCRIPT_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"]);
const DATA_EXTENSIONS = new Set([
  ".json",
  ".jsonc",
  ".json5",
  ".toml",
  ".txt",
  ".text",
  ".yaml",
  ".yml",
  ".xml",
  ".md",
  ".markdown",
  ".css",
  ".html",
  ".wasm",
]);
const SHARED_ENTRIES = new Set(["node_modules", ".git", ".data"]);
const FILE_SPECIFIER = /^(?:file:|\/|\.{1,2}\/)/;
const RESOLVER_MODULE = "ao-module-snapshot:resolve";

let snapshotStore: string | undefined;

/** Releases snapshots when the module loader's process is done with all versions. */
export function removeProjectModuleSnapshots(): void {
  if (snapshotStore === undefined) return;
  rmSync(snapshotStore, { recursive: true, force: true });
  snapshotStore = undefined;
}

function storeDirectory(): string {
  if (snapshotStore === undefined) {
    snapshotStore = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ao-project-modules-")));
    process.once("exit", removeProjectModuleSnapshots);
  }
  return snapshotStore;
}

Bun.plugin({
  name: "project module snapshots",
  setup(build) {
    build.module(RESOLVER_MODULE, () => ({
      loader: "object",
      exports: { resolveImport },
    }));
    // Keep require() on Bun's native loader, including its package export conditions.
    build.onResolve(
      { filter: FILE_SPECIFIER, namespace: "file" },
      ({ path: specifier, importer }) => {
        if (!snapshotStore || !importer.startsWith(snapshotStore + path.sep)) return;
        const [version, encodedRoot, ...segments] = path
          .relative(snapshotStore, importer)
          .split(path.sep);
        if (!version || !encodedRoot || segments.length === 0) return;
        const root = decodeURIComponent(encodedRoot);
        const mirror = path.join(snapshotStore, version, encodedRoot);
        const source = path.join(path.sep, ...segments);
        const target = resolveImport(specifier, source, { root, mirror });
        return target === specifier ? undefined : { path: target };
      },
    );
  },
});

interface SnapshotPaths {
  readonly root: string;
  readonly mirror: string;
}

export class ProjectModuleSnapshot {
  private constructor(
    private readonly paths: SnapshotPaths,
    private readonly sourceDir: string,
  ) {}

  static async capture(rootDir: string): Promise<ProjectModuleSnapshot> {
    const sourceDir = path.resolve(rootDir);
    const root = await realpath(sourceDir);
    const dir = await mkdtemp(path.join(storeDirectory(), "load-"));
    const mirror = path.join(dir, encodeURIComponent(root));
    try {
      await linkAncestorPackages(root, mirror);
      await copyDirectory(root, { root, mirror });
      // Lazy imports can run as long as Bun retains the corresponding module version.
      return new ProjectModuleSnapshot({ root, mirror }, sourceDir);
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
  }

  entry(filePath: string): string {
    const file = isWithin(this.sourceDir, filePath)
      ? path.resolve(this.paths.root, path.relative(this.sourceDir, filePath))
      : path.resolve(filePath);
    return isWithin(this.paths.root, file) ? path.join(this.paths.mirror, file) : file;
  }
}

function isWithin(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function linkAncestorPackages(root: string, mirror: string): Promise<void> {
  for (let source = root; source !== path.dirname(source);) {
    source = path.dirname(source);
    const target = path.join(mirror, source);
    await mkdir(target, { recursive: true });
    for (const name of ["node_modules", "package.json", "tsconfig.json", "jsconfig.json"]) {
      const entry = path.join(source, name);
      if (
        await lstat(entry).catch((error) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        })
      ) {
        await symlink(entry, path.join(target, name));
      }
    }
  }
}

async function copyDirectory(source: string, paths: SnapshotPaths): Promise<void> {
  const dest = path.join(paths.mirror, source);
  await mkdir(dest, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const file = path.join(source, entry.name);
    if (file === snapshotStore) continue;
    const target = path.join(dest, entry.name);
    if (SHARED_ENTRIES.has(entry.name)) {
      await symlink(file, target);
    } else if (entry.isSymbolicLink()) {
      const link = path.resolve(source, await readlink(file));
      await symlink(isWithin(paths.root, link) ? path.join(paths.mirror, link) : link, target);
    } else if (entry.isDirectory()) {
      await copyDirectory(file, paths);
    } else if (entry.isFile()) {
      await copyModuleFile(file, target, paths);
    }
  }
}

async function copyModuleFile(file: string, target: string, paths: SnapshotPaths): Promise<void> {
  const ext = path.extname(file);
  if (SCRIPT_EXTENSIONS.has(ext)) {
    const source = await readFile(file, "utf8");
    await writeFile(target, rewriteModule(source, file, paths));
  } else if (DATA_EXTENSIONS.has(ext)) {
    await copyFile(file, target, constants.COPYFILE_FICLONE);
  } else {
    await symlink(file, target);
  }
}

function resolveImport(value: unknown, importer: string, { root, mirror }: SnapshotPaths): string {
  const specifier = String(value);
  if (!FILE_SPECIFIER.test(specifier)) return specifier;
  const query = specifier.indexOf("?");
  const pathname = query === -1 ? specifier : specifier.slice(0, query);
  let file: string;
  try {
    file = pathname.startsWith("file:")
      ? fileURLToPath(pathname)
      : path.resolve(path.dirname(importer), pathname);
  } catch {
    // Let Bun report a malformed file URL when the import is evaluated.
    return specifier;
  }
  if (isWithin(mirror, file)) return specifier;
  const local = isWithin(root, file);
  if (local && pathname.startsWith(".")) return specifier;
  const target = local ? path.join(mirror, file) : file;
  return query === -1 ? target : target + specifier.slice(query);
}

function rewriteModule(source: string, file: string, paths: SnapshotPaths): string {
  let imports: ReturnType<typeof parse>[0];
  let hasModuleSyntax: boolean;
  try {
    [imports, , , hasModuleSyntax] = parse(source, file);
  } catch {
    // Bun still parses the original source and reports syntax errors for the affected entry.
    return source;
  }

  const edits: Array<{ start: number; end: number; text: string }> = [];
  const commonJs = file.endsWith(".cjs") || file.endsWith(".cts");
  const requireModule = hasModuleSyntax && !commonJs ? "import.meta.require" : "require";
  for (const item of imports) {
    if (item.type === "import-meta") continue;
    if (item.type === "dynamic" && item.specifier === undefined) {
      // Bun can resolve file: URLs before passing them to a runtime plugin. Redirect the
      // evaluated specifier here so an original source URL still points into this version.
      edits.push(
        {
          start: item.start,
          end: item.start,
          text: `${requireModule}(${JSON.stringify(RESOLVER_MODULE)}).resolveImport((`,
        },
        {
          start: item.end,
          end: item.end,
          text: `), ${JSON.stringify(file)}, ${JSON.stringify(paths)})`,
        },
      );
      continue;
    }
    const target = resolveImport(item.specifier, file, paths);
    if (target === item.specifier) continue;
    const start = item.type === "dynamic" ? item.start : item.start - 1;
    const end = item.type === "dynamic" ? item.end : item.end + 1;
    edits.push({ start, end, text: JSON.stringify(target) });
  }
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, start) + text + source.slice(end);
  }

  if (!imports.some((item) => item.type === "import-meta")) return source;
  const dir = path.dirname(file);
  const meta = { url: pathToFileURL(file).href, path: file, filename: file, dir, dirname: dir };
  const prelude = Object.entries(meta)
    .map(([key, value]) => `import.meta.${key} = ${JSON.stringify(value)};\n`)
    .join("");
  // Keep a hashbang on the first line.
  const start = source.startsWith("#!") ? source.indexOf("\n") + 1 : 0;
  return source.slice(0, start) + prelude + source.slice(start);
}
