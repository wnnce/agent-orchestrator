import path from "node:path";
import type { z } from "zod";
import { loadModules } from "../modules/index.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import { validateToolDefinition } from "../tools/loader.ts";
import type { ToolDefinition } from "../tools/types.ts";
import {
  DEFAULT_EXTENSION_TIMEOUT_MS,
  EXTENSION_ID_RE,
  extensionSpecSchema,
  isDefinedExtension,
  type AfterTurnContext,
  type BeforeTurnContext,
  type ExtensionContext,
} from "./sdk.ts";

/** Where an extension comes from, which also decides the order extensions run in. */
export type ExtensionSource = "builtin" | "shared" | "project";

/** An extension as loaded: its id resolved, its tools checked and its timeout settled. */
export interface LoadedExtension {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly source: ExtensionSource;
  readonly optionsSchema?: z.ZodType | undefined;
  readonly tools: readonly ToolDefinition[];
  readonly timeoutMs: number;
  readonly instructions?: ((ctx: ExtensionContext) => unknown) | undefined;
  readonly beforeTurn?: ((ctx: BeforeTurnContext) => unknown) | undefined;
  readonly afterTurn?: ((ctx: AfterTurnContext) => unknown) | undefined;
  /** The file it was loaded from; built-in extensions have none. */
  readonly filePath?: string | undefined;
}

/**
 * Loads the extensions in `dir`, in file name order. A file that fails to load is logged and
 * skipped; when two files declare the same id, the first one is kept.
 */
export function loadExtensions(
  dir: string,
  source: Exclude<ExtensionSource, "builtin">,
  logger: Logger,
  rootDir = dir,
): Promise<LoadedExtension[]> {
  return loadModules(dir, {
    rootDir,
    kind: "extension",
    logger,
    toItems: (exported, filePath) => toLoadedExtension(exported, source, filePath),
    idOf: (extension) => extension.id,
  });
}

/**
 * Checks that `exported` is an extension `defineExtension` made, and resolves its id: the one it
 * declares, or else the name of its file. A built-in extension has no file and must declare one.
 */
export function toLoadedExtension(
  exported: unknown,
  source: ExtensionSource,
  filePath?: string,
): LoadedExtension {
  if (!isDefinedExtension(exported)) {
    throw new Error("expected a default export created with defineExtension(...)");
  }
  const parsed = extensionSpecSchema.safeParse(exported);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => issue.message).join("; "));
  }
  const id = exported.id ?? (filePath ? path.basename(filePath, ".ts") : undefined);
  if (!id || !EXTENSION_ID_RE.test(id)) {
    throw new Error(
      `invalid extension id "${id ?? ""}"; declare an id matching ${EXTENSION_ID_RE}`,
    );
  }
  const where = filePath ?? `extension ${id}`;
  const tools = (exported.tools ?? []).map((tool) => validateToolDefinition(tool, where));
  // The schema checked the shape; each stage takes the context of its own stage.
  const stages = exported as unknown as Pick<
    LoadedExtension,
    "instructions" | "beforeTurn" | "afterTurn"
  >;
  return {
    id,
    name: exported.name,
    ...(exported.description ? { description: exported.description } : {}),
    source,
    ...(exported.options ? { optionsSchema: exported.options } : {}),
    tools,
    timeoutMs: exported.timeoutMs ?? DEFAULT_EXTENSION_TIMEOUT_MS,
    ...(stages.instructions ? { instructions: stages.instructions } : {}),
    ...(stages.beforeTurn ? { beforeTurn: stages.beforeTurn } : {}),
    ...(stages.afterTurn ? { afterTurn: stages.afterTurn } : {}),
    ...(filePath ? { filePath } : {}),
  };
}
