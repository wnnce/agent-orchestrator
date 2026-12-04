import { z } from "zod";
import { PipelineValidationError } from "./errors.ts";
import { buildFieldsFromMap, resolveInputFields, type FieldBuilderMap } from "./input-fields.ts";
import type {
  CleanupContext,
  InferNodeData,
  PipelineCleanupSpec,
  PipelineInputSchema,
  PipelineTsHandler,
} from "./types.ts";
import { type PipelineInputField } from "../../domain/pipeline.ts";
import type { PipelineNodeGate, PipelineNodeRuntimeConfig } from "../../domain/pipeline.ts";

// =====================================================================
// Typed Pipeline Authoring SDK (`definePipeline`, `defineHandler`, `defineCleanup`, `node.*`)
// =====================================================================

const HANDLER_BRAND = "PipelineTsHandlerSpec" as const;
const BLUEPRINT_BRAND = "PipelineBlueprint" as const;
const CLEANUP_BRAND = "PipelineCleanupSpec" as const;

const DEFAULT_CLEANUP_TIMEOUT_MS = 60_000;
const DEFAULT_CLEANUP_MAX_ATTEMPTS = 3;

export interface TsHandlerSpec<
  TInput extends PipelineInputSchema | undefined = PipelineInputSchema | undefined,
> {
  readonly __brand: typeof HANDLER_BRAND;
  readonly input?: TInput;
  readonly run: PipelineTsHandler<InferNodeData<TInput>>;
}

interface CommonNodeSpec {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly allowPrev?: boolean | undefined;
  readonly prevTargets?: readonly string[] | undefined;
  readonly maxLoops?: number | undefined;
}

export interface AgentNodeSpec extends CommonNodeSpec {
  readonly executor: "agent";
  readonly prompt: string;
  /** Whether the agent may end the run with `pipeline_finish` (default false). */
  readonly allowFinish?: boolean | undefined;
  readonly input?: PipelineInputSchema | undefined;
  readonly runtime?: PipelineNodeRuntimeConfig | undefined;
  readonly concurrency?: number | undefined;
  readonly gate?: PipelineNodeGate | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface CodeNodeSpec extends CommonNodeSpec {
  readonly executor: "ts";
  readonly input?: PipelineInputSchema | undefined;
  readonly run: PipelineTsHandler<Record<string, unknown>>;
  /** Whether the handler may end the run with `finish` (default true). */
  readonly allowFinish?: boolean | undefined;
  readonly concurrency?: number | undefined;
  readonly gate?: PipelineNodeGate | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface HumanNodeSpec extends CommonNodeSpec {
  readonly executor: "human";
  readonly input?: PipelineInputSchema | undefined;
  readonly fields?: readonly PipelineInputField[] | undefined;
}

export type PipelineNodeSpec = AgentNodeSpec | CodeNodeSpec | HumanNodeSpec;

export interface PipelineBlueprint extends DefinePipelineConfig {
  readonly __brand: typeof BLUEPRINT_BRAND;
}

export interface DefinePipelineConfig {
  readonly id?: string | undefined;
  readonly name: string;
  readonly description?: string | undefined;
  readonly enabled?: boolean | undefined;
  /** The nodes in order. The run ends when the last one goes on, or when one finishes it. */
  readonly nodes: readonly PipelineNodeSpec[];
  /** The cleanups code nodes may register with `ctx.defer`, by name. */
  readonly cleanups?: Readonly<Record<string, PipelineCleanupSpec>> | undefined;
}

/**
 * Define a reusable, strongly-typed external code node handler.
 * Pass the returned spec to `node.code({ id, name, handler })`.
 */
export function defineHandler<TInput extends PipelineInputSchema | undefined = undefined>(spec: {
  readonly input?: TInput;
  readonly run: PipelineTsHandler<InferNodeData<TInput>>;
}): TsHandlerSpec<TInput> {
  return {
    __brand: HANDLER_BRAND,
    ...(spec.input !== undefined ? { input: spec.input } : {}),
    run: spec.run,
  };
}

export function isTsHandlerSpec(value: unknown): value is TsHandlerSpec {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { __brand?: unknown }).__brand === HANDLER_BRAND &&
    typeof (value as { run?: unknown }).run === "function"
  );
}

interface CodeNodeBaseConfig extends CommonNodeSpec {
  readonly concurrency?: number | undefined;
  readonly gate?: PipelineNodeGate | undefined;
  readonly timeoutMs?: number | undefined;
  readonly allowFinish?: boolean | undefined;
}

function createAgentNode<TInput extends PipelineInputSchema | undefined = undefined>(config: {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly prompt: string;
  readonly input?: TInput;
  readonly runtime?: PipelineNodeRuntimeConfig | undefined;
  readonly concurrency?: number | undefined;
  readonly gate?: PipelineNodeGate | undefined;
  readonly allowPrev?: boolean | undefined;
  readonly prevTargets?: readonly string[] | undefined;
  readonly maxLoops?: number | undefined;
  readonly allowFinish?: boolean | undefined;
  readonly timeoutMs?: number | undefined;
}): AgentNodeSpec {
  return {
    executor: "agent",
    id: config.id,
    name: config.name,
    prompt: config.prompt,
    ...(config.description !== undefined ? { description: config.description } : {}),
    ...(config.input !== undefined ? { input: config.input } : {}),
    ...(config.runtime !== undefined ? { runtime: config.runtime } : {}),
    ...(config.concurrency !== undefined ? { concurrency: config.concurrency } : {}),
    ...(config.gate !== undefined ? { gate: config.gate } : {}),
    ...(config.allowPrev !== undefined ? { allowPrev: config.allowPrev } : {}),
    ...(config.prevTargets !== undefined ? { prevTargets: config.prevTargets } : {}),
    ...(config.maxLoops !== undefined ? { maxLoops: config.maxLoops } : {}),
    ...(config.allowFinish !== undefined ? { allowFinish: config.allowFinish } : {}),
    ...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
  };
}

function createCodeNode<TInput extends PipelineInputSchema | undefined = undefined>(
  config: CodeNodeBaseConfig & {
    readonly input?: TInput;
    readonly run: PipelineTsHandler<InferNodeData<TInput>>;
    readonly handler?: never;
  },
): CodeNodeSpec;
function createCodeNode<TInput extends PipelineInputSchema | undefined = undefined>(
  config: CodeNodeBaseConfig & {
    readonly handler: TsHandlerSpec<TInput>;
    readonly input?: never;
    readonly run?: never;
  },
): CodeNodeSpec;
function createCodeNode(
  config: CodeNodeBaseConfig & {
    readonly input?: PipelineInputSchema | undefined;
    readonly run?: PipelineTsHandler<Record<string, unknown>> | undefined;
    readonly handler?: TsHandlerSpec | undefined;
  },
): CodeNodeSpec {
  const hasHandler = config.handler !== undefined;
  const hasRun = config.run !== undefined;
  if (hasHandler && hasRun) {
    throw new PipelineValidationError(
      `node.code("${config.id}") cannot specify both "handler" and "run"`,
    );
  }
  if (hasHandler && config.input !== undefined) {
    throw new PipelineValidationError(
      `node.code("${config.id}") cannot specify "input" when using an external "handler" (declare input inside defineHandler instead)`,
    );
  }
  if (hasHandler) {
    if (!isTsHandlerSpec(config.handler)) {
      throw new PipelineValidationError(
        `node.code("${config.id}") "handler" must be created with defineHandler(...)`,
      );
    }
    return {
      executor: "ts",
      id: config.id,
      name: config.name,
      ...(config.description !== undefined ? { description: config.description } : {}),
      ...(config.handler.input !== undefined ? { input: config.handler.input } : {}),
      run: config.handler.run as PipelineTsHandler<Record<string, unknown>>,
      ...(config.concurrency !== undefined ? { concurrency: config.concurrency } : {}),
      ...(config.gate !== undefined ? { gate: config.gate } : {}),
      ...(config.allowPrev !== undefined ? { allowPrev: config.allowPrev } : {}),
      ...(config.prevTargets !== undefined ? { prevTargets: config.prevTargets } : {}),
      ...(config.maxLoops !== undefined ? { maxLoops: config.maxLoops } : {}),
      ...(config.allowFinish !== undefined ? { allowFinish: config.allowFinish } : {}),
      ...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
    };
  }
  if (!hasRun) {
    throw new PipelineValidationError(
      `node.code("${config.id}") requires either an inline "run" function or an external "handler"`,
    );
  }
  return {
    executor: "ts",
    id: config.id,
    name: config.name,
    ...(config.description !== undefined ? { description: config.description } : {}),
    ...(config.input !== undefined ? { input: config.input } : {}),
    run: config.run!,
    ...(config.concurrency !== undefined ? { concurrency: config.concurrency } : {}),
    ...(config.gate !== undefined ? { gate: config.gate } : {}),
    ...(config.allowPrev !== undefined ? { allowPrev: config.allowPrev } : {}),
    ...(config.prevTargets !== undefined ? { prevTargets: config.prevTargets } : {}),
    ...(config.maxLoops !== undefined ? { maxLoops: config.maxLoops } : {}),
    ...(config.allowFinish !== undefined ? { allowFinish: config.allowFinish } : {}),
    ...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
  };
}

function createHumanNode<TInput extends PipelineInputSchema | undefined = undefined>(config: {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly input?: TInput;
  readonly fields?: FieldBuilderMap | readonly PipelineInputField[] | undefined;
  readonly allowPrev?: boolean | undefined;
  readonly prevTargets?: readonly string[] | undefined;
  readonly maxLoops?: number | undefined;
}): HumanNodeSpec {
  const fields =
    config.fields === undefined
      ? undefined
      : Array.isArray(config.fields)
        ? resolveInputFields(config.fields)
        : buildFieldsFromMap(config.fields as FieldBuilderMap);
  return {
    executor: "human",
    id: config.id,
    name: config.name,
    ...(config.description !== undefined ? { description: config.description } : {}),
    ...(config.input !== undefined ? { input: config.input } : {}),
    ...(fields !== undefined ? { fields } : {}),
    ...(config.allowPrev !== undefined ? { allowPrev: config.allowPrev } : {}),
    ...(config.prevTargets !== undefined ? { prevTargets: config.prevTargets } : {}),
    ...(config.maxLoops !== undefined ? { maxLoops: config.maxLoops } : {}),
  };
}

/** Node constructors for `definePipeline({ nodes: [...] })`. */
export const node = {
  agent: createAgentNode,
  code: createCodeNode,
  human: createHumanNode,
} as const;

/**
 * Define a cleanup: a function a run executes once its flow has ended, whatever the outcome. Code
 * nodes register it with `ctx.defer(cleanup, data)`; list it in `definePipeline({ cleanups })`.
 * It runs at least once, so it must be idempotent.
 */
export function defineCleanup<TInput extends PipelineInputSchema | undefined = undefined>(spec: {
  readonly input?: TInput;
  /** Per attempt; default 60s. */
  readonly timeoutMs?: number | undefined;
  /** Attempts before the cleanup is marked failed; default 3. */
  readonly maxAttempts?: number | undefined;
  readonly run: (ctx: CleanupContext, data: InferNodeData<TInput>) => Promise<void> | void;
}): PipelineCleanupSpec<TInput> {
  return {
    __brand: CLEANUP_BRAND,
    ...(spec.input !== undefined ? { input: spec.input } : {}),
    timeoutMs: spec.timeoutMs ?? DEFAULT_CLEANUP_TIMEOUT_MS,
    maxAttempts: spec.maxAttempts ?? DEFAULT_CLEANUP_MAX_ATTEMPTS,
    run: spec.run,
  };
}

export function isCleanupSpec(value: unknown): value is PipelineCleanupSpec {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { __brand?: unknown }).__brand === CLEANUP_BRAND &&
    typeof (value as { run?: unknown }).run === "function"
  );
}

export function definePipeline(config: DefinePipelineConfig): PipelineBlueprint {
  return {
    __brand: BLUEPRINT_BRAND,
    ...config,
  };
}

export function isPipelineBlueprint(value: unknown): value is PipelineBlueprint {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { __brand?: unknown }).__brand === BLUEPRINT_BRAND &&
    Array.isArray((value as { nodes?: unknown }).nodes)
  );
}

// =====================================================================
// Schema Conversion & Runtime Data Validation Helpers
// =====================================================================

export function isZodObjectSchema(value: unknown): value is PipelineInputSchema {
  return value instanceof z.ZodObject;
}

/** Converts a node's Zod input object schema into clean JSON Schema without `$schema`. */
export function toNodeInputJsonSchema(schema: PipelineInputSchema): Record<string, unknown> {
  const raw = z.toJSONSchema(schema) as Record<string, unknown>;
  const { $schema: _ignored, ...clean } = raw;
  return clean;
}

/**
 * Validates and normalizes `data` against a node's declared `inputSchema`.
 * - If the node did NOT declare an `inputSchema`, returns `{}` unconditionally.
 * - If the node declared an `inputSchema`, parses strictly with Zod (applying defaults)
 *   and throws `PipelineValidationError` with field-level details on mismatch.
 */
export function validateNodeInputData(
  nodeId: string,
  schema: PipelineInputSchema | undefined,
  raw: unknown,
): Record<string, unknown> {
  return validateInputData(`node "${nodeId}"`, schema, raw);
}

/** Validates the data a cleanup is registered with, the way node input is validated. */
export function validateCleanupData(
  cleanupName: string,
  schema: PipelineInputSchema | undefined,
  raw: unknown,
): Record<string, unknown> {
  return validateInputData(`cleanup "${cleanupName}"`, schema, raw);
}

function validateInputData(
  label: string,
  schema: PipelineInputSchema | undefined,
  raw: unknown,
): Record<string, unknown> {
  if (!schema) return {};
  const candidate = raw ?? {};
  if (typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new PipelineValidationError(
      `Invalid data for ${label}: expected a JSON object matching its input schema`,
    );
  }
  const parsed = schema.safeParse(candidate);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "data"}: ${issue.message}`)
      .join("; ");
    throw new PipelineValidationError(`Invalid data for ${label}: ${details}`);
  }
  return parsed.data as Record<string, unknown>;
}
