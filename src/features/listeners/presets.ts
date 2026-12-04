import type { PipelineRunView } from "../../core/events/index.ts";
import type { PipelineRunStatus } from "../../domain/pipeline.ts";
import { defineListener, type DefinedListener } from "./sdk.ts";

export interface PipelineStatusAlertsOptions {
  /** The run statuses to notify about, e.g. `["failed", "waiting_human"]`. */
  readonly statuses: readonly PipelineRunStatus[];
  /** Also notify when a cleanup of an ended run gives up. */
  readonly cleanupFailures?: boolean | undefined;
  /** Only these pipelines; all of the project's by default. */
  readonly pipelines?: readonly string[] | undefined;
  readonly id?: string | undefined;
}

const RUN_STATUS_LEVELS: Partial<Record<PipelineRunStatus, "error" | "success" | "info">> = {
  failed: "error",
  completed: "success",
};

/**
 * Notifies when a pipeline run enters one of `statuses`, once per change, and, with
 * `cleanupFailures`, when one of its cleanups gives up.
 *
 * ```ts
 * // projects/<id>/listeners/pipeline-alerts.ts
 * export default pipelineStatusAlerts({ statuses: ["failed", "completed"], cleanupFailures: true });
 * ```
 */
export function pipelineStatusAlerts(
  options: PipelineStatusAlertsOptions,
): DefinedListener<"pipeline.run.changed" | "pipeline.cleanup.failed"> {
  const statuses = new Set(options.statuses);
  const what = [
    ...(options.statuses.length > 0 ? [`becomes ${options.statuses.join(", ")}`] : []),
    ...(options.cleanupFailures ? ["has a cleanup that failed"] : []),
  ].join(" or ");
  return defineListener({
    ...(options.id ? { id: options.id } : {}),
    name: "Pipeline status alerts",
    description: `Notifies when a pipeline run ${what}`,
    on: options.cleanupFailures
      ? ["pipeline.run.changed", "pipeline.cleanup.failed"]
      : ["pipeline.run.changed"],
    ...(options.pipelines ? { where: { pipelineId: options.pipelines } } : {}),
    filter: (event) =>
      event.type === "pipeline.cleanup.failed" ||
      (statuses.has(event.data.run.status) && event.data.previousStatus !== event.data.run.status),
    async handle(event, ctx) {
      const { run } = event.data;
      const metadata = {
        pipelineId: run.pipelineId,
        runId: run.runId,
        nodeId: run.currentNodeId,
        status: run.status,
        ...(run.externalUrl ? { externalUrl: run.externalUrl } : {}),
      };
      if (event.type === "pipeline.cleanup.failed") {
        await ctx.notify({
          title: `[Pipeline: ${run.pipelineName}] ${run.title}`,
          text: `Cleanup "${event.data.key}" failed after ${event.data.attempts} attempt(s): ${event.data.error}`,
          level: "error",
          metadata: { ...metadata, cleanupKey: event.data.key },
        });
        return;
      }
      await ctx.notify({
        title: `[Pipeline: ${run.pipelineName}] ${run.title}`,
        text: describeRun(run),
        level: RUN_STATUS_LEVELS[run.status] ?? "info",
        metadata,
      });
    },
  });
}

function describeRun(run: PipelineRunView): string {
  const detail = run.statusSummary ? `: ${run.statusSummary}` : "";
  if (run.status === "completed" && run.outcome?.kind === "finished") {
    return `Pipeline "${run.pipelineName}" finished early at "${run.outcome.nodeId}"${detail}`;
  }
  if (run.status === "completed") return `Pipeline "${run.pipelineName}" completed: ${run.title}`;
  return `Pipeline "${run.pipelineName}" is ${run.status} at "${run.currentNodeId}"${detail}`;
}

export interface TurnFailureAlertsOptions {
  /** Only sessions from these sources (`api`, `pipeline`, `task`, ...); all by default. */
  readonly sources?: readonly string[] | undefined;
  readonly id?: string | undefined;
}

/** Notifies when an agent turn fails, with the runtime's reason. */
export function turnFailureAlerts(
  options: TurnFailureAlertsOptions = {},
): DefinedListener<"turn.finished"> {
  return defineListener({
    ...(options.id ? { id: options.id } : {}),
    name: "Turn failure alerts",
    description: "Notifies when an agent turn fails",
    on: "turn.finished",
    where: { status: "failed", ...(options.sources ? { source: options.sources } : {}) },
    async handle(event, ctx) {
      const { session, turnId, error } = event.data;
      await ctx.notify({
        title: `Turn failed: ${session.title ?? session.sessionId}`,
        text: error ?? "The agent turn failed without a reason.",
        level: "error",
        metadata: { sessionId: session.sessionId, turnId, source: session.source },
      });
    },
  });
}
