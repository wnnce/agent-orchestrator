import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "es-module-lexer/js";

const VERSION = /[?&](ao-module=([a-f0-9-]{36})_([^&]+))$/;
const RESOLVER_MODULE = "ao-project-module:resolve";

const SCRIPT_LOADERS: ReadonlyMap<string, "js" | "jsx" | "ts" | "tsx"> = new Map([
  [".js", "js"],
  [".mjs", "js"],
  [".cjs", "js"],
  [".jsx", "jsx"],
  [".ts", "ts"],
  [".mts", "ts"],
  [".cts", "ts"],
  [".tsx", "tsx"],
]);
const DATA_LOADERS: ReadonlyMap<string, Bun.Loader> = new Map([
  [".json", "json"],
  [".jsonc", "jsonc"],
  [".toml", "toml"],
  [".txt", "text"],
  [".yaml", "yaml"],
  [".yml", "yaml"],
]);

Bun.plugin({
  name: "project module versions",
  setup(build) {
    build.module(RESOLVER_MODULE, () => ({
      exports: { resolveProjectImport },
      loader: "object",
    }));
    build.onLoad({ filter: VERSION }, ({ path: versioned }) => loadVersionedModule(versioned));
  },
});

/** Gives local imports a shared cache key while keeping their original filesystem locations. */
export function versionedProjectEntry(entry: string, root: string): string {
  // Carry the boundary in the key so delayed imports do not need a registry of earlier loads.
  return withVersion(entry, `ao-module=${randomUUID()}_${encodeURIComponent(root)}`);
}

function withVersion(file: string, version: string): string {
  return `${file}${file.includes("?") ? "&" : "?"}${version}`;
}

function resolveProjectImport(
  value: unknown,
  importer: string,
  root: string,
  version: string,
): string {
  const specifier = String(value);
  if (
    !specifier.startsWith("./") &&
    !specifier.startsWith("../") &&
    !specifier.startsWith("file:") &&
    !path.isAbsolute(specifier)
  ) {
    return specifier;
  }
  try {
    const resolved = Bun.resolveSync(specifier, path.dirname(importer));
    const query = resolved.indexOf("?");
    const target = realpathSync(query === -1 ? resolved : resolved.slice(0, query));
    const relative = path.relative(root, target);
    const ext = path.extname(target);
    if (
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative) &&
      (SCRIPT_LOADERS.has(ext) || DATA_LOADERS.has(ext))
    ) {
      return withVersion(query === -1 ? target : target + resolved.slice(query), version);
    }
  } catch {
    // Bun reports unresolved imports at the point where they are used.
  }
  return specifier;
}

function loadVersionedModule(versionedPath: string): Bun.OnLoadResult {
  const [, version, id, encodedRoot] = VERSION.exec(versionedPath) ?? [];
  if (!version || !id || !encodedRoot) throw new Error(`invalid module version: ${versionedPath}`);
  const file = versionedPath.slice(0, versionedPath.indexOf("?"));
  const contents = readFileSync(file, "utf8");
  const ext = path.extname(file);
  const loader = SCRIPT_LOADERS.get(ext);
  if (!loader) return { contents, loader: DATA_LOADERS.get(ext) ?? "text" };

  const root = decodeURIComponent(encodedRoot);
  const javascript = new Bun.Transpiler({ loader }).transformSync(contents);
  return { contents: rewriteImports(javascript, { file, root, version, id }), loader: "js" };
}

interface ModuleVersion {
  readonly file: string;
  readonly root: string;
  readonly version: string;
  readonly id: string;
}

function rewriteImports(source: string, { file, root, version, id }: ModuleVersion): string {
  const [imports] = parse(source, file);
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const prelude: string[] = [];
  const resolve = `__resolveProjectImport_${id.replaceAll("-", "_")}`;

  for (const item of imports) {
    if (item.type === "dynamic") {
      edits.push(
        { start: item.start, end: item.start, text: `${resolve}(` },
        {
          start: item.end,
          end: item.end,
          text: `, ${JSON.stringify(file)}, ${JSON.stringify(root)}, ${JSON.stringify(version)})`,
        },
      );
    } else if (item.type !== "import-meta") {
      const specifier = resolveProjectImport(item.specifier, file, root, version);
      if (specifier !== item.specifier) {
        edits.push({ start: item.start - 1, end: item.end + 1, text: JSON.stringify(specifier) });
      }
    }
  }

  if (imports.some((item) => item.type === "dynamic")) {
    prelude.push(`import { resolveProjectImport as ${resolve} } from "${RESOLVER_MODULE}";`);
  }
  if (imports.some((item) => item.type === "import-meta")) {
    prelude.push(`import.meta.url = ${JSON.stringify(pathToFileURL(file).href)};`);
  }

  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  }
  if (prelude.length === 0) return source;
  // Keep a hashbang on the first line.
  const start = source.startsWith("#!") ? source.indexOf("\n") + 1 : 0;
  return source.slice(0, start) + prelude.join("\n") + "\n" + source.slice(start);
}
