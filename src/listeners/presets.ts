import type { PipelineRunStatus } from "../pipeline/types.ts";
import { defineListener, type DefinedListener } from "./sdk.ts";

export interface PipelineStatusAlertsOptions {
  /** The run statuses to notify about, e.g. `["failed", "waiting_confirmation"]`. */
  readonly statuses: readonly PipelineRunStatus[];
  /** Only these pipelines; all of the project's by default. */
  readonly pipelines?: readonly string[] | undefined;
  readonly id?: string | undefined;
}

const RUN_STATUS_LEVELS: Partial<Record<PipelineRunStatus, "error" | "success" | "info">> = {
  failed: "error",
  completed: "success",
};

/**
 * Notifies when a pipeline run enters one of `statuses`, once per change: what `notifyOn` used
 * to do, as a listener.
 *
 * ```ts
 * // projects/<id>/listeners/pipeline-alerts.ts
 * export default pipelineStatusAlerts({ statuses: ["failed", "waiting_confirmation", "completed"] });
 * ```
 */
export function pipelineStatusAlerts(
  options: PipelineStatusAlertsOptions,
): DefinedListener<"pipeline.run.changed"> {
  return defineListener({
    ...(options.id ? { id: options.id } : {}),
    name: "Pipeline status alerts",
    description: `Notifies when a pipeline run becomes ${options.statuses.join(", ")}`,
    on: "pipeline.run.changed",
    where: {
      status: options.statuses,
      ...(options.pipelines ? { pipelineId: options.pipelines } : {}),
    },
    filter: (event) => event.data.previousStatus !== event.data.run.status,
    async handle(event, ctx) {
      const { run } = event.data;
      const detail = run.statusSummary ? `: ${run.statusSummary}` : "";
      const text =
        run.status === "completed"
          ? `Pipeline "${run.pipelineName}" completed: ${run.title}`
          : `Pipeline "${run.pipelineName}" is ${run.status} at "${run.currentNodeId}"${detail}`;
      await ctx.notify({
        title: `[Pipeline: ${run.pipelineName}] ${run.title}`,
        text,
        level: RUN_STATUS_LEVELS[run.status] ?? "info",
        metadata: {
          pipelineId: run.pipelineId,
          runId: run.runId,
          nodeId: run.currentNodeId,
          status: run.status,
          ...(run.externalUrl ? { externalUrl: run.externalUrl } : {}),
        },
      });
    },
  });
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
