import { defineListener } from "../../../src/listeners/index.ts";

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
  where: { status: ["waiting_confirmation", "failed"] },
  // A run reports every transition; only its arrival in one of the statuses is news.
  filter: (event) =>
    event.type !== "pipeline.run.changed" || event.data.previousStatus !== event.data.run.status,
  async handle(event, ctx) {
    if (event.type === "task.execution.finished") {
      await ctx.notify({
        title: `Task ${event.data.taskName} failed`,
        text: event.data.error ?? "The task failed without a reason.",
        level: "error",
      });
      return;
    }
    const { run } = event.data;
    const waiting = run.status === "waiting_confirmation";
    await ctx.notify({
      title: waiting ? `${run.title} is waiting for you` : `${run.title} failed`,
      text: `${run.pipelineName} at ${run.currentNodeId}${run.statusSummary ? `: ${run.statusSummary}` : ""}`,
      level: waiting ? "warning" : "error",
      ...(run.externalUrl ? { metadata: { url: run.externalUrl } } : {}),
    });
  },
});
