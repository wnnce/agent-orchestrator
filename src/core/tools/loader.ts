import path from "node:path";
import { z } from "zod";
import { loadModules } from "../modules/index.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import type { ToolDefinition } from "./types.ts";

const TOOL_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function isZodObject(value: unknown): value is z.ZodObject {
  return (
    value instanceof z.ZodObject ||
    (typeof value === "object" &&
      value !== null &&
      typeof (value as { safeParse?: unknown }).safeParse === "function" &&
      "shape" in value)
  );
}

/** Checks that `candidate` is a tool `defineTool` describes; `filePath` names it in errors. */
export function validateToolDefinition(candidate: unknown, filePath: string): ToolDefinition {
  if (typeof candidate !== "object" || candidate === null) {
    throw new Error(`Expected a defineTool(...) object in ${filePath}`);
  }
  const raw = candidate as Record<string, unknown>;
  if (typeof raw.name !== "string" || !TOOL_NAME_RE.test(raw.name)) {
    throw new Error(
      `Invalid tool name "${String(raw.name ?? "")}" in ${filePath}: must match ${TOOL_NAME_RE}`,
    );
  }
  if (typeof raw.description !== "string" || !raw.description.trim()) {
    throw new Error(`Tool "${raw.name}" in ${filePath} requires a non-empty description`);
  }
  if (!isZodObject(raw.input)) {
    throw new Error(`Tool "${raw.name}" in ${filePath} requires a z.object(...) input schema`);
  }
  if (typeof raw.run !== "function") {
    throw new Error(`Tool "${raw.name}" in ${filePath} requires a run(input, ctx) function`);
  }
  if (raw.when !== undefined && typeof raw.when !== "function") {
    throw new Error(`Tool "${raw.name}" in ${filePath} has a non-function "when" predicate`);
  }
  return candidate as ToolDefinition;
}

/**
 * Loads project-scoped custom agent tools from `projects/<projectId>/tools/*.ts`.
 *
 * Each module must default-export a `defineTool(...)` definition or an array of them.
 * Files are loaded in deterministic alphabetical order; malformed files are logged and skipped so
 * one broken tool does not prevent the project from starting. Duplicate names across custom tool
 * files keep the first loaded definition and log a warning.
 */
export function loadProjectTools(
  projectDir: string,
  projectId: string,
  logger: Logger,
): Promise<ToolDefinition[]> {
  return loadModules(path.join(projectDir, "tools"), {
    rootDir: projectDir,
    kind: "project tool",
    logger,
    logFields: { projectId },
    toItems: (exported, filePath) => {
      const items = Array.isArray(exported) ? exported : [exported];
      if (items.length === 0) throw new Error("default-exported an empty tool array");
      return items.map((item) => ({
        ...validateToolDefinition(item, filePath),
        source: "project",
      }));
    },
    idOf: (tool) => tool.name,
  });
}
