import {
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  context,
  isSpanContextValid,
  propagation,
  trace,
  type Attributes,
  type Context,
  type Link,
  type Span,
  type Tracer,
} from "@opentelemetry/api";

/**
 * The one way the service measures what it does. Every span is an operation started here, and
 * every operation ends in `settle`, which is where metrics will be recorded once there are any.
 *
 * Only `@opentelemetry/api` is used: until `setupTelemetry` registers a provider every
 * operation is a no-op, and nothing is recorded.
 */

const TRACER_NAME = "agent-orchestrator";

/**
 * A span that later work belongs to or follows from, as a W3C `traceparent`. It is a plain string,
 * so it can wait in a queue, ride on an event or be stored with a record.
 */
export type TraceRef = string;

/** What kind of work an operation is. It sets the span kind, and will name its metrics. */
export type OperationCategory =
  | "http.server"
  | "http.client"
  | "messaging.consume"
  | "execution"
  | "agent.turn"
  | "agent.item"
  | "mcp"
  | "db.operation"
  | "db.query"
  | "internal";

export type Outcome = "ok" | "error" | "timeout" | "aborted";

export interface Operation {
  /** Low-cardinality: a route template, a tool name or a node ID, never an instance ID. */
  readonly name: string;
  readonly category: OperationCategory;
  readonly attributes?: Attributes | undefined;
}

export interface OperationOptions {
  /** The span the operation belongs to. Defaults to the active one; `null` starts a new trace. */
  readonly parent?: TraceRef | null | undefined;
  /** Spans the operation follows from without belonging to their trace. */
  readonly links?: readonly (TraceRef | undefined)[] | undefined;
  /** Records the operation only within a trace, e.g. a query run by a polling loop is not. */
  readonly onlyInTrace?: boolean | undefined;
}

export interface OperationScope {
  /** This operation, as the parent of work started on its behalf. */
  readonly ref: TraceRef | undefined;
  setName(name: string): void;
  setAttributes(attributes: Attributes): void;
  addEvent(name: string, attributes?: Attributes): void;
  /** Marks the operation as not succeeded without throwing, e.g. a call that returned an error. */
  fail(error?: unknown, outcome?: Exclude<Outcome, "ok">): void;
}

export interface OperationHandle extends OperationScope {
  /** Ends the operation: as failed when `fail` was called, else with `outcome`. */
  end(outcome?: Outcome, error?: unknown): void;
}

const KINDS: Record<OperationCategory, SpanKind> = {
  "http.server": SpanKind.SERVER,
  "http.client": SpanKind.CLIENT,
  "messaging.consume": SpanKind.CONSUMER,
  execution: SpanKind.INTERNAL,
  "agent.turn": SpanKind.INTERNAL,
  "agent.item": SpanKind.INTERNAL,
  mcp: SpanKind.CLIENT,
  "db.operation": SpanKind.INTERNAL,
  "db.query": SpanKind.CLIENT,
  internal: SpanKind.INTERNAL,
};

/** Looked up on every use, so it belongs to whichever provider is registered at the time. */
function tracer(): Tracer {
  return trace.getTracer(TRACER_NAME);
}

/** Runs `fn` as an operation: a span that is active while it runs and ends with its outcome. */
export async function measure<T>(
  operation: Operation,
  fn: (scope: OperationScope) => Promise<T> | T,
  options: OperationOptions = {},
): Promise<T> {
  if (options.onlyInTrace && options.parent === undefined && !activeSpan()) {
    return fn(NOOP_SCOPE);
  }
  const handle = start(operation, options);
  try {
    const value = await context.with(handle.context, () => fn(handle));
    handle.end();
    return value;
  } catch (error) {
    handle.end(outcomeOf(error), error);
    throw error;
  }
}

/** Starts an operation whose end is driven by events, e.g. an agent turn; the caller ends it. */
export function begin(operation: Operation, options: OperationOptions = {}): OperationHandle {
  return start(operation, options);
}

/** The active span, to hand to work that runs later. */
export function currentTrace(): TraceRef | undefined {
  return refOf(context.active());
}

/** Runs `fn` with `ref` as the active span, e.g. a runtime callback on behalf of a turn. */
export function withinTrace<T>(ref: TraceRef | undefined, fn: () => T): T {
  return ref ? context.with(contextOf(ref), fn) : fn();
}

/**
 * Runs background work, such as a queue pump, outside the trace of whatever started it. Each
 * unit of work then names its parent itself instead of inheriting a stale one.
 */
export function background<T>(fn: () => T): T {
  return context.with(ROOT_CONTEXT, fn);
}

/** The caller's span from an incoming request's `traceparent` header, if it is well formed. */
export function traceFromHeaders(headers: Headers): TraceRef | undefined {
  const traceparent = headers.get("traceparent") ?? undefined;
  return traceparent && spanContextOf(traceparent) ? traceparent : undefined;
}

/** The headers that carry the active span to the service a request is sent to. */
export function traceHeaders(): Record<string, string> {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier;
}

/** IDs of the active span, for correlating log lines and responses with traces. */
export function activeTraceIds():
  { readonly traceId: string; readonly spanId: string } | undefined {
  const spanContext = activeSpan()?.spanContext();
  if (!spanContext || !isSpanContextValid(spanContext)) return undefined;
  return { traceId: spanContext.traceId, spanId: spanContext.spanId };
}

/** The active span when it is being recorded, for the logger to attach its warnings to. */
export function recordingSpan(): Span | undefined {
  const span = activeSpan();
  return span?.isRecording() ? span : undefined;
}

interface StartedOperation extends OperationHandle {
  readonly context: Context;
}

function start(operation: Operation, options: OperationOptions): StartedOperation {
  const parent =
    options.parent === null
      ? ROOT_CONTEXT
      : options.parent
        ? contextOf(options.parent)
        : context.active();
  const links = (options.links ?? []).flatMap((ref): Link[] => {
    const spanContext = ref ? spanContextOf(ref) : undefined;
    return spanContext ? [{ context: spanContext }] : [];
  });
  const span = tracer().startSpan(
    operation.name,
    {
      kind: KINDS[operation.category],
      ...(options.parent === null ? { root: true } : {}),
      ...(links.length > 0 ? { links } : {}),
      ...(operation.attributes ? { attributes: operation.attributes } : {}),
    },
    parent,
  );
  const spanContext = trace.setSpan(parent, span);
  let failure: { readonly outcome: Exclude<Outcome, "ok">; readonly error: unknown } | undefined;
  let ended = false;
  return {
    context: spanContext,
    ref: refOf(spanContext),
    setName: (name) => span.updateName(name),
    setAttributes: (attributes) => span.setAttributes(attributes),
    addEvent: (name, attributes) => span.addEvent(name, attributes),
    fail(error, outcome) {
      failure = { outcome: outcome ?? outcomeOf(error), error };
    },
    end(outcome = "ok", error) {
      if (ended) return;
      ended = true;
      if (failure) settle(operation, span, failure.outcome, failure.error);
      else settle(operation, span, outcome, error);
    },
  };
}

/**
 * Where every operation ends. Metrics recorded here would cover every operation in the service,
 * keyed by `operation.category` and `outcome`, without changing any caller; they are recorded
 * here rather than derived from spans, so sampling does not skew them.
 */
function settle(_operation: Operation, span: Span, outcome: Outcome, error: unknown): void {
  span.setAttribute("outcome", outcome);
  if (outcome === "error" || outcome === "timeout") {
    const type = errorType(error);
    if (type) span.setAttribute("error.type", type);
    if (error !== undefined) {
      const err = error instanceof Error ? error : new Error(String(error));
      span.recordException(err);
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
    } else {
      span.setStatus({ code: SpanStatusCode.ERROR });
    }
  }
  span.end();
}

/** How a thrown error ended an operation: an abort is not a failure of the operation itself. */
export function outcomeOf(error: unknown): Exclude<Outcome, "ok"> {
  const name = error instanceof Error ? error.name : undefined;
  if (name === "TimeoutError") return "timeout";
  if (name === "AbortError") return "aborted";
  return "error";
}

function errorType(error: unknown): string | undefined {
  if (error === undefined) return undefined;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && code) return code;
  return error instanceof Error ? error.name : typeof error;
}

function activeSpan(): Span | undefined {
  const span = trace.getSpan(context.active());
  return span && isSpanContextValid(span.spanContext()) ? span : undefined;
}

function contextOf(ref: TraceRef): Context {
  return propagation.extract(ROOT_CONTEXT, { traceparent: ref });
}

function spanContextOf(ref: TraceRef) {
  const spanContext = trace.getSpanContext(contextOf(ref));
  return spanContext && isSpanContextValid(spanContext) ? spanContext : undefined;
}

function refOf(ctx: Context): TraceRef | undefined {
  const carrier: Record<string, string> = {};
  propagation.inject(ctx, carrier);
  return carrier.traceparent;
}

const NOOP_SCOPE: OperationScope = {
  ref: undefined,
  setName: () => {},
  setAttributes: () => {},
  addEvent: () => {},
  fail: () => {},
};
