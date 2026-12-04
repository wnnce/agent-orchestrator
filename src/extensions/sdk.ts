import { z } from "zod";
import type { ProjectContext } from "../context/types.ts";
import type { ExtensionOrigin, SessionOwner } from "../domain/origin.ts";
import type { ContextBlock } from "../domain/turn-input.ts";
import type { TurnOutcome } from "../session/turn-trace.ts";
import type { ToolDefinition } from "../tools/types.ts";

/** The session an extension is called for. */
export interface ExtensionSession {
  readonly id: string;
  /** Where the session came from: `web`, `feishu`, `task`, `pipeline`, `dispatch`, ... */
  readonly source?: string | undefined;
  /** The task execution or pipeline node the session works for, if any. */
  readonly owner?: SessionOwner | undefined;
  /** The session's working directory. */
  readonly workspace: string;
}

/** What every stage of an extension receives: the project context acting as this extension. */
export interface ExtensionContext<TOptions = unknown> extends ProjectContext {
  readonly origin: ExtensionOrigin;
  readonly extension: { readonly id: string; readonly name: string; readonly options: TOptions };
  readonly session: ExtensionSession;
}

/** What `beforeTurn` receives. */
export interface BeforeTurnContext<TOptions = unknown> extends ExtensionContext<TOptions> {
  readonly turn: { readonly id: string; readonly input: string };
  readonly epoch: {
    /** No turn of the current context epoch has run yet. */
    readonly fresh: boolean;
    /** The blocks this extension delivered earlier in the current context epoch. */
    readonly blocks: readonly ContextBlock[];
  };
}

/** What `afterTurn` receives. */
export interface AfterTurnContext<TOptions = unknown> extends ExtensionContext<TOptions> {
  readonly turn: {
    readonly id: string;
    readonly input: string;
    readonly status: TurnOutcome;
    readonly output?: string | undefined;
    readonly error?: string | undefined;
    readonly durationMs: number;
  };
  /** The blocks this extension contributed to the turn, including failed ones. */
  readonly blocks: readonly ContextBlock[];
}

/** What `beforeTurn` contributes to a turn. */
export interface TurnContribution {
  readonly text: string;
  /** A structured account of the contribution, for the event log and the web app. */
  readonly summary?: unknown;
}

type MaybePromise<T> = T | Promise<T>;

export interface ExtensionSpec<TOptions extends z.ZodType = z.ZodType> {
  /** Unique within the project's extensions. Defaults to the file name. */
  readonly id?: string | undefined;
  /** A name for people, shown in logs and listings. */
  readonly name: string;
  readonly description?: string | undefined;
  /** Validates the extension's settings in `project.yaml`; no settings are accepted without it. */
  readonly options?: TOptions | undefined;
  /** Agent tools the extension brings; offered while the extension is enabled. */
  readonly tools?: readonly ToolDefinition[] | undefined;
  /** How long one call may take before `ctx.signal` aborts; 2s by default, at most 10s. */
  readonly timeoutMs?: number | undefined;
  /**
   * Instructions for the agent, asked for once per context epoch: when the session's runtime
   * session starts or is replaced, and after its context is compacted.
   */
  instructions?(ctx: ExtensionContext<z.output<TOptions>>): MaybePromise<string | undefined>;
  /** Context for a turn, asked for before every turn reaches the agent. */
  beforeTurn?(
    ctx: BeforeTurnContext<z.output<TOptions>>,
  ): MaybePromise<TurnContribution | undefined>;
  /** Called once a turn has ended, without holding up the session; for observing only. */
  afterTurn?(ctx: AfterTurnContext<z.output<TOptions>>): MaybePromise<void>;
}

const EXTENSION_BRAND = "AgentOrchestratorExtension" as const;

/** An extension as `defineExtension` returns it; the loader accepts nothing else. */
export type DefinedExtension<TOptions extends z.ZodType = z.ZodType> = ExtensionSpec<TOptions> & {
  readonly __brand: typeof EXTENSION_BRAND;
};

/**
 * Declares an extension. A file under `projects/<id>/extensions/` (or `projects/.extensions/`
 * for every project) default-exports one, and it is called at fixed stages of each turn:
 *
 * ```ts
 * export default defineExtension({
 *   name: "Branch info",
 *   async beforeTurn(ctx) {
 *     return { text: `Current branch: ${await currentBranch(ctx.session.workspace)}` };
 *   },
 * });
 * ```
 */
export function defineExtension<TOptions extends z.ZodType = z.ZodType>(
  spec: ExtensionSpec<TOptions>,
): DefinedExtension<TOptions> {
  return { ...spec, __brand: EXTENSION_BRAND };
}

export function isDefinedExtension(value: unknown): value is DefinedExtension {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { __brand?: unknown }).__brand === EXTENSION_BRAND
  );
}

export const EXTENSION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;
export const DEFAULT_EXTENSION_TIMEOUT_MS = 2_000;
export const MAX_EXTENSION_TIMEOUT_MS = 10_000;

const isFunction = (value: unknown) => typeof value === "function";
const isZodType = (value: unknown) => value instanceof z.ZodType;

/** Validates what `defineExtension` was given. */
export const extensionSpecSchema = z
  .object({
    __brand: z.literal(EXTENSION_BRAND),
    id: z.string().regex(EXTENSION_ID_RE, "invalid extension id").optional(),
    name: z.string().trim().min(1),
    description: z.string().optional(),
    options: z.custom(isZodType, "options must be a zod schema").optional(),
    tools: z.array(z.custom((value) => typeof value === "object" && value !== null)).optional(),
    timeoutMs: z.number().int().positive().max(MAX_EXTENSION_TIMEOUT_MS).optional(),
    instructions: z.custom(isFunction, "instructions must be a function").optional(),
    beforeTurn: z.custom(isFunction, "beforeTurn must be a function").optional(),
    afterTurn: z.custom(isFunction, "afterTurn must be a function").optional(),
  })
  .strict()
  .refine((spec) => spec.instructions || spec.beforeTurn || spec.afterTurn || spec.tools, {
    message: "an extension needs a stage (instructions, beforeTurn, afterTurn) or tools",
  });
