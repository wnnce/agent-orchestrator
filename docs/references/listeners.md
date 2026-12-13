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
starts. After editing a project listener, call `POST /api/v1/projects/{projectId}/reload/listeners`.
New events use the new subscriptions and handlers. Accepted deliveries keep their handler and order
for each subject. Updating a listener ID in place preserves its statistics. Global listeners load at
service startup. A file that fails to load is logged and skipped.

## Defining a listener

```ts
import { defineListener } from "agent-orchestrator/sdk";

export default defineListener({
  name: "Needs attention",
  on: ["pipeline.run.changed", "task.execution.finished"],
  where: { status: ["waiting_human", "failed"] },
  filter: (event) =>
    event.type !== "pipeline.run.changed" || event.data.previousStatus !== event.data.run.status,
  async handle(event, ctx) {
    if (event.type === "task.execution.finished") {
      await ctx.notify({
        title: `Task ${event.data.taskName} failed`,
        level: "error",
        body: event.data.error,
      });
      return;
    }
    const { run } = event.data;
    const runUrl = ctx.studio.pipelineRunUrl(run.pipelineId, run.runId);
    await ctx.notify({
      title: `${run.title}: ${run.status}`,
      level: run.status === "failed" ? "error" : "warning",
      fields: [{ label: "Node", value: run.currentNodeId }],
      links: runUrl ? [{ label: "Open run", url: runUrl }] : [],
    });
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

| Event                     | Subject        | `data`                                                                                                     |
| ------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------- |
| `session.created`         | session        | `session`                                                                                                  |
| `session.changed`         | session        | `session`. Published when the session is suspended, resumed or renamed                                     |
| `session.ended`           | session        | `session`, `reason` (`closed` or `archived`), `detail?`                                                    |
| `turn.finished`           | turn           | `session`, `turnId`, `status` (`completed`, `failed`, `interrupted`), `error?`, `outputPreview?`           |
| `pipeline.run.changed`    | pipeline run   | `run`, `previousStatus?` (absent for a new run). Published on every transition, not only status changes    |
| `pipeline.node.finished`  | pipeline run   | `run`, `nodeId`, `nodeRunId?`, `action`, `summary?`, `data?`, `metadata?`                                  |
| `pipeline.cleanup.failed` | pipeline run   | `run`, `key`, `cleanupName`, `attempts`, `error`. A cleanup of an ended run gave up after its last attempt |
| `task.execution.finished` | task execution | `taskId`, `taskName`, `executionId`, `status` (`success`, `failed`), `durationMs`, `error?`, `sessionId?`  |

`session` is `{ sessionId, title?, source, status, owner?, runtime? }`; `run` is
`{ runId, pipelineId, pipelineName, title, status, currentNodeId, statusSummary?, externalKey?,
externalUrl?, outcome?, createdBy, data, metadata }`; `outcome` (how the flow ended: `kind`
`completed`, `finished` or `cancelled`, the node, who and why) is set from `settling` on. A run
that ends publishes `settling`, then its final status once its cleanups have run. Every event also has `id`, `at`, `projectId`,
`subject`, and `cause` when a listener caused it.

## What `ctx` can do

`ctx` is the project context acting as this event's handling, the same capabilities hooks, tasks
and code nodes get: `ctx.project` (`env`, `vars`, `dir`), `ctx.notify`, `ctx.sessions.start`,
`ctx.pipelines.start / find / get / listRuns / list / signal`, `ctx.events.publish`, `ctx.mcp`,
`ctx.artifacts.create`, `ctx.render`, `ctx.logger` and `ctx.signal`. Everything it does is
attributed to the listener.

- Keep handling short; hand long work to `ctx.sessions.start` or `ctx.pipelines.start`.
- A global listener gets the global project's context: notifications use the global config,
  sessions are read-only global sessions, and `ctx.pipelines` fails.

## Custom events

Project code can publish its own events, and listeners subscribe to them like built-in ones:

```ts
// projects/<id>/hooks/github.ts: the hook only says what happened
ctx.events.publish(
  "x.github.issue_ready",
  { number: issue.number },
  { id: `issue-${issue.number}` },
);

// projects/<id>/listeners/start-delivery.ts: what to do about it lives here
export default defineListener({
  name: "Start delivery",
  on: "x.github.issue_ready",
  async handle(event, ctx) {
    const { number } = z.object({ number: z.number() }).parse(event.data);
    await ctx.pipelines.start({
      pipelineId: "issue-to-pr",
      title: `#${number}`,
      externalKey: `#${number}`,
    });
  },
});
```

- The type is `x.` followed by letters, digits, `.`, `_` or `-`. `event.data` is `unknown`:
  validate it, for example with zod.
- `subject` groups events for ordering; without one, each event stands alone. `where` does not
  apply to custom events; use `filter`.
- A project's custom events reach its own listeners and the global ones, not other projects'.
- Every context has `ctx.events`: hooks, tasks, pipeline code nodes, agent tools and listeners.
  An event a listener publishes carries it as `cause`.
- Custom events are delivered at most once, like all events. Do not make something that must
  happen depend on one alone: in the example above, a restart between the hook and the listener
  loses the delivery, so the hook should also be safe to resend.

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
import { pipelineStatusAlerts } from "agent-orchestrator/sdk";
export default pipelineStatusAlerts({
  statuses: ["failed", "waiting_human", "completed"],
  cleanupFailures: true,
});

// projects/<id>/listeners/turn-alerts.ts
import { turnFailureAlerts } from "agent-orchestrator/sdk";
export default turnFailureAlerts();
```

`pipelineStatusAlerts` notifies once each time a run enters one of the statuses (optionally only
for some `pipelines`), and with `cleanupFailures` also when a run's cleanup gives up;
`turnFailureAlerts` notifies about failed turns with the runtime's reason (optionally only for
some session `sources`). Their notifications are in Chinese:

- A run: the title `<pipeline> 流水线<status>：<run title>` (`提前结束` for a run finished early),
  the node and status as fields, the status summary as the body, and links to the run's external
  item (labelled with its `externalKey`) and, with `server.publicUrl`, its Studio page. The level
  is `error` for `failed`, `warning` for `waiting_human` and `cancelled`, `success` for
  `completed`, `info` otherwise.
- A cleanup that gave up: `<pipeline> 流水线清理失败：<run title>`, the cleanup and attempts as
  fields, the error as the body.
- A failed turn: `会话执行失败：<session title>`, the source and runtime as fields, the reason as
  the body, and a link to the session.

## Seeing them

`GET /api/v1/projects/{projectId}/listeners` (`_global_` for the global ones) lists each
listener's `on`, `where`, and counts since the service started: `delivered`, `failed`, `dropped`,
`skipped`, and the last error. Web Studio shows the same on the project overview.
