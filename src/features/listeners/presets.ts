import type { StudioLinks } from "../../core/context/index.ts";
import type { PipelineRunView } from "../../core/events/index.ts";
import type { NotificationLevel, NotificationLink } from "../../domain/notification.ts";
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

const RUN_STATUS_TEXT: Record<PipelineRunStatus, string> = {
  queued: "排队中",
  running: "运行中",
  waiting: "等待中",
  waiting_human: "等待人工处理",
  failed: "失败",
  settling: "收尾中",
  completed: "完成",
  cancelled: "已取消",
};

const RUN_STATUS_LEVELS: Partial<Record<PipelineRunStatus, NotificationLevel>> = {
  failed: "error",
  waiting_human: "warning",
  cancelled: "warning",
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
      };
      if (event.type === "pipeline.cleanup.failed") {
        await ctx.notify({
          title: `${run.pipelineName} 流水线清理失败：${run.title}`,
          level: "error",
          fields: [
            { label: "清理项", value: event.data.cleanupName },
            { label: "尝试次数", value: String(event.data.attempts) },
          ],
          body: event.data.error,
          links: runLinks(run, ctx.studio),
          metadata: { ...metadata, cleanupKey: event.data.key },
        });
        return;
      }
      await ctx.notify({
        title: `${run.pipelineName} 流水线${runStatusText(run)}：${run.title}`,
        level: RUN_STATUS_LEVELS[run.status] ?? "info",
        fields: [
          { label: "节点", value: run.outcome?.nodeId ?? run.currentNodeId },
          { label: "状态", value: runStatusText(run) },
        ],
        body: run.statusSummary ?? run.outcome?.summary,
        links: runLinks(run, ctx.studio),
        metadata,
      });
    },
  });
}

function runStatusText(run: PipelineRunView): string {
  if (run.status === "completed" && run.outcome?.kind === "finished") return "提前结束";
  return RUN_STATUS_TEXT[run.status];
}

/** The run's external item (an issue, a ticket) and its page in the Studio. */
function runLinks(run: PipelineRunView, studio: StudioLinks): NotificationLink[] {
  const runUrl = studio.pipelineRunUrl(run.pipelineId, run.runId);
  return [
    ...(run.externalUrl ? [{ label: run.externalKey ?? "关联事项", url: run.externalUrl }] : []),
    ...(runUrl ? [{ label: "查看运行", url: runUrl }] : []),
  ];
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
      const sessionUrl = ctx.studio.sessionUrl(session.sessionId);
      await ctx.notify({
        title: `会话执行失败：${session.title ?? session.sessionId}`,
        level: "error",
        fields: [
          { label: "来源", value: session.source },
          ...(session.runtime ? [{ label: "运行时", value: session.runtime }] : []),
        ],
        body: error ?? "这一轮执行失败了，运行时没有给出原因。",
        links: sessionUrl ? [{ label: "查看会话", url: sessionUrl }] : [],
        metadata: { sessionId: session.sessionId, turnId, source: session.source },
      });
    },
  });
}
