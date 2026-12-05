import { originSpanAttributes, originSpanName, type Origin } from "../../domain/origin.ts";
import { measure, outcomeOf, type TraceRef } from "../../platform/observability/telemetry.ts";

export {
  background,
  currentTrace,
  withinTrace,
  type TraceRef,
} from "../../platform/observability/telemetry.ts";

export interface ExecuteOptions {
  readonly projectId: string;
  /** The span the work belongs to: what queued it. Defaults to the active span. */
  readonly parent?: TraceRef | null | undefined;
  /** Spans the work follows from without being part of their trace, e.g. a stored cause. */
  readonly links?: readonly (TraceRef | undefined)[] | undefined;
  /** Aborts the execution's signal after this long; the outcome is then `timeout`. */
  readonly timeoutMs?: number | undefined;
  /** The abort reason when the timeout fires; a `TimeoutError` by default. */
  readonly timeoutError?: (() => Error) | undefined;
  /** Cancels the execution from outside, e.g. the agent runtime abandoning a tool call. */
  readonly signal?: AbortSignal | undefined;
  /** Replaces the span name the origin gives, e.g. `tool <name>` for a session's tool call. */
  readonly name?: string | undefined;
  readonly attributes?: Readonly<Record<string, string | number | boolean>> | undefined;
}

/** One execution of project code, as the code running it sees it. */
export interface Execution {
  /** Aborts on the timeout or when cancelled from outside. */
  readonly signal: AbortSignal;
  /** Marks the execution as failed without throwing, e.g. a task that reported failure. */
  fail(error?: unknown): void;
}

/**
 * Runs one execution of project code for `origin`: a task, a pipeline node or cleanup, a hook
 * delivery, a listener, an extension stage or a tool call. Its span takes its name and attributes
 * from the origin, and its outcome tells a timeout and a cancellation from a failure.
 *
 * Building the project context stays with the caller, which knows what the code needs.
 */
export async function execute<T>(
  origin: Origin,
  options: ExecuteOptions,
  fn: (execution: Execution) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timer =
    options.timeoutMs !== undefined && options.timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort(
            options.timeoutError?.() ??
              new DOMException(`timed out after ${options.timeoutMs}ms`, "TimeoutError"),
          );
        }, options.timeoutMs)
      : undefined;
  const external = options.signal;
  const onExternalAbort = () => controller.abort(external?.reason);
  if (external?.aborted) onExternalAbort();
  else external?.addEventListener("abort", onExternalAbort, { once: true });

  // A failure that comes with an aborted signal is the abort's doing.
  const outcome = (error: unknown) =>
    timedOut ? "timeout" : controller.signal.aborted ? "aborted" : outcomeOf(error);

  try {
    return await measure(
      {
        name: options.name ?? originSpanName(origin),
        category: "execution",
        attributes: {
          "project.id": options.projectId,
          "origin.kind": origin.kind,
          ...originSpanAttributes(origin),
          ...options.attributes,
        },
      },
      async (scope) => {
        try {
          return await fn({
            signal: controller.signal,
            fail: (error) => scope.fail(error, outcome(error)),
          });
        } catch (error) {
          scope.fail(error, outcome(error));
          throw error;
        }
      },
      {
        ...(options.parent !== undefined ? { parent: options.parent } : {}),
        ...(options.links ? { links: options.links } : {}),
      },
    );
  } finally {
    if (timer) clearTimeout(timer);
    external?.removeEventListener("abort", onExternalAbort);
  }
}
