import type { DefinedExtension } from "../sdk.ts";
import { memoryExtension } from "./memory.ts";

/**
 * The extensions every project gets, ahead of shared and project ones. A project turns one off
 * with `extensions.<id>.enabled: false` in its `project.yaml`.
 */
export const builtinExtensions: readonly DefinedExtension[] = [memoryExtension];
