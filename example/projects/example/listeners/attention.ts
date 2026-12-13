import { defineListener } from "agent-orchestrator/sdk";

/**
 * Example project listener.
 *
 * Files under `projects/<projectId>/listeners/*.ts` are loaded when the project starts. Each one
 * default-exports `defineListener(...)` and is called for the domain events it selects with
 * `on` and `where`. `ctx` is the project context (notify, sessions, pipelines, MCP, ...) acting
 * as this event's handling.
 *
 * This one tells someone when a pipeline run needs a person or has failed, and when a scheduled
 * task fails.
 */
export default defineListener({
  name: "Needs attention",
  description: "Notifies when a pipeline run waits for confirmation or fails, or a task fails",
  on: ["pipeline.run.changed", "task.execution.finished"],
  where: { status: ["waiting_human", "failed"] },
  // A run reports every transition; only its arrival in one of the statuses is news.
  filter: (event) =>
    event.type !== "pipeline.run.changed" || event.data.previousStatus !== event.data.run.status,
  async handle(event, ctx) {
    if (event.type === "task.execution.finished") {
      await ctx.notify({
        title: `任务失败：${event.data.taskName}`,
        level: "error",
        fields: [{ label: "耗时", value: `${Math.round(event.data.durationMs / 1000)} 秒` }],
        body: event.data.error ?? "任务失败了，没有给出原因。",
      });
      return;
    }
    const { run } = event.data;
    const waiting = run.status === "waiting_human";
    const runUrl = ctx.studio.pipelineRunUrl(run.pipelineId, run.runId);
    await ctx.notify({
      title: waiting ? `等你确认：${run.title}` : `运行失败：${run.title}`,
      level: waiting ? "warning" : "error",
      fields: [
        { label: "流水线", value: run.pipelineName },
        { label: "节点", value: run.currentNodeId },
      ],
      body: run.statusSummary,
      links: [
        ...(run.externalUrl
          ? [{ label: run.externalKey ?? "关联事项", url: run.externalUrl }]
          : []),
        ...(runUrl ? [{ label: "查看运行", url: runUrl }] : []),
      ],
    });
  },
});
