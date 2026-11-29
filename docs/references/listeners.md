# Listeners

A listener is project code that reacts to what happens in the orchestrator: a pipeline run
waiting for someone, a turn failing, a task finishing. It is how a project sends its own
notifications, syncs external systems, or starts follow-up work, without asking an agent to do it
or adding a pipeline node for it. See [design 19](../designs/19-event-bus-and-listeners/README.md)
for the reasoning.

## Where listeners live

```text
projects/
  .listeners/*.ts          # global: events of every project, with the global notification config
  <projectId>/
    listeners/*.ts         # this project's events
```

Each `.ts` file default-exports one `defineListener(...)`. Files starting with `_` are helpers
and are not loaded, nor are `*.test.ts`, `*.spec.ts` and `*.d.ts`. Listeners load when the project
starts; edit one and restart the service. A file that fails to load is logged and skipped.

## Defining a listener

```ts
import { defineListener } from "../../../src/listeners/index.ts";

export default defineListener({
  name: "Needs attention",
  on: ["pipeline.run.changed", "task.execution.finished"],
  where: { status: ["waiting_confirmation", "failed"] },
  filter: (event) =>
    event.type !== "pipeline.run.changed" || event.data.previousStatus !== event.data.run.status,
  async handle(event, ctx) {
    if (event.type === "task.execution.finished") {
      await ctx.notify({
        title: `Task ${event.data.taskName} failed`,
        text: event.data.error ?? "",
      });
      return;
    }
    await ctx.notify({ title: `${event.data.run.title}: ${event.data.run.status}`, text: "" });
  },
});
```

| Field                 | Meaning                                                                                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`, `description` | For people: logs, the listing API, Web Studio                                                                                                                          |
| `id`                  | Unique among the project's listeners; defaults to the file name                                                                                                        |
| `on`                  | The event types to handle; `handle`'s `event` is narrowed to them                                                                                                      |
| `where`               | Field conditions: `pipelineId`, `runId`, `nodeId`, `status`, `action`, `source`, `taskId`, each a value or a list of values. An event without the field does not match |
| `filter`              | A synchronous check for what `where` cannot say. Keep it quick and side-effect free                                                                                    |
| `concurrency`         | Subjects handled at the same time, default 4 (see below)                                                                                                               |
| `timeoutMs`           | How long one event's handling may take, default 30s; then `ctx.signal` aborts                                                                                          |

## Events

| Event                     | Subject        | `data`                                                                                                    |
| ------------------------- | -------------- | --------------------------------------------------------------------------------------------------------- |
| `session.created`         | session        | `session`                                                                                                 |
| `session.ended`           | session        | `session`, `reason` (`closed` or `archived`), `detail?`                                                   |
| `turn.finished`           | turn           | `session`, `turnId`, `status` (`completed`, `failed`, `interrupted`), `error?`, `outputPreview?`          |
| `pipeline.run.changed`    | pipeline run   | `run`, `previousStatus?` (absent for a new run). Published on every transition, not only status changes   |
| `pipeline.node.finished`  | pipeline run   | `run`, `nodeId`, `nodeRunId?`, `action`, `summary?`, `data?`, `metadata?`                                 |
| `task.execution.finished` | task execution | `taskId`, `taskName`, `executionId`, `status` (`success`, `failed`), `durationMs`, `error?`, `sessionId?` |

`session` is `{ sessionId, title?, source, owner?, runtime? }`; `run` is
`{ runId, pipelineId, pipelineName, title, status, currentNodeId, statusSummary?, externalKey?,
externalUrl?, createdBy, data, metadata }`. Every event also has `id`, `at`, `projectId`,
`subject`, and `cause` when a listener caused it.

## What `ctx` can do

`ctx` is the project context acting as this event's handling, the same capabilities hooks, tasks
and code nodes get: `ctx.project` (`env`, `vars`, `dir`), `ctx.notify`, `ctx.sessions.start`,
`ctx.pipelines.start / find / list / signal`, `ctx.mcp`, `ctx.artifacts.create`, `ctx.render`,
`ctx.logger` and `ctx.signal`. Everything it does is attributed to the listener.

- Keep handling short; hand long work to `ctx.sessions.start` or `ctx.pipelines.start`.
- A global listener gets the global project's context: notifications use the global config,
  sessions are read-only global sessions, and `ctx.pipelines` fails.

## Delivery

- **At most once.** Events live in memory. A restart drops what was not handled yet; work that must
  happen belongs in a pipeline or a hook.
- **Ordered per subject, parallel across subjects.** Events of one run, session or execution are
  handled one after another in publishing order; different subjects run side by side, up to
  `concurrency`.
- **Bounded.** Up to 100 events wait per listener. A waiting `pipeline.run.changed` is replaced by a
  newer one of the same run; other events beyond the limit are dropped and counted.
- **Isolated.** A slow or failing listener affects only itself. Failures are logged and counted;
  the next event is handled as usual.
- **No chains beyond three.** Sessions and pipeline runs a listener starts remember it, and their
  events carry it as `cause`. An event three listeners deep is not delivered. Notifications create
  no events, so notifying never starts a chain.
- **Shutdown.** When the service stops, listeners get up to 10s to handle the events already
  queued, including those of the shutdown itself, before notifications are drained.

## Ready-made listeners

```ts
// projects/<id>/listeners/pipeline-alerts.ts
import { pipelineStatusAlerts } from "../../../src/listeners/index.ts";
export default pipelineStatusAlerts({ statuses: ["failed", "waiting_confirmation", "completed"] });

// projects/<id>/listeners/turn-alerts.ts
import { turnFailureAlerts } from "../../../src/listeners/index.ts";
export default turnFailureAlerts();
```

`pipelineStatusAlerts` notifies once each time a run enters one of the statuses (optionally only
for some `pipelines`); `turnFailureAlerts` notifies about failed turns with the runtime's reason
(optionally only for some session `sources`).

## Seeing them

`GET /api/v1/projects/{projectId}/listeners` (`_global_` for the global ones) lists each
listener's `on`, `where`, and counts since the service started: `delivered`, `failed`, `dropped`,
`skipped`, and the last error. Web Studio shows the same on the project overview.
