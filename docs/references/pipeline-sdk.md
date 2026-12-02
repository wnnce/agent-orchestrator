# TypeScript Pipeline SDK Reference

Agent Orchestrator pipelines are authored in pure TypeScript under:

```text
projects/<projectId>/pipelines/*.ts
```

Every `.ts` module in `pipelines/` (excluding `*.test.ts`, `*.spec.ts`, `*.d.ts`, and files prefixed with `_`) must `export default definePipeline(...)`. A file that fails to load is logged and skipped, and so is a pipeline whose id an earlier file (by file name) already defined; the project's other pipelines still load. An edited file is picked up the next time pipelines are loaded.

## 1. Core Exports

Import the authoring primitives from `src/pipeline/index.ts`:

```ts
import {
  definePipeline,
  defineHandler,
  defineCleanup,
  field,
  node,
  z,
} from "../../../src/pipeline/index.ts";
```

| Export                           | Purpose                                                                                                                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `definePipeline(config)`         | Declares a pipeline blueprint (`id`, `name`, `description`, `enabled`, `nodes`). Other fields are rejected. Pipelines send no notifications themselves; react to their runs with a [listener](listeners.md). |
| `defineHandler({ input?, run })` | Declares a reusable, strongly-typed external handler for `node.code`.                                                                                                                                        |
| `node.agent(config)`             | AI Agent stage backed by a dedicated session and prompt template.                                                                                                                                            |
| `node.code(config)`              | Deterministic TypeScript stage supporting durable `ctx.step`, zero-token `ctx.waitUntil`, and structured `ctx.ask`.                                                                                          |
| `node.human(config)`             | Human review/approval gate (`waiting_confirmation`, an `approval` wait), with optional structured `fields`.                                                                                                  |
| `field.*`                        | Typed field builders (`text`, `textarea`, `number`, `boolean`, `select`, `multiSelect`) for `ctx.ask` and `node.human({ fields })`.                                                                          |
| `defineCleanup(spec)`            | Declares a cleanup a run executes once its flow ends; code nodes register it with `ctx.defer` (see §11).                                                                                                     |

## 2. Node Data Contract (`data`) vs Free-Form `metadata`

Pipelines enforce an explicit, zero-workaround separation between **typed stage contracts** (`data`) and **arbitrary passthrough context** (`metadata`):

- **`data` is opt-in and strictly typed**:
  - A node declares its input contract via `input: z.object(...)` (Zod object schema).
  - If a node does **not** declare `input`, its runtime `data` is unconditionally `{}` (and TypeScript infers `ctx.data` as `Readonly<Record<string, never>>`).
  - If a node **does** declare `input`, the engine validates incoming `data` with Zod before entering the node (applying any `.default(...)` values) and rejects malformed payloads with field-level errors.
- **`metadata` is always free-form**:
  - Any `startRun`, `pipeline_next`, `pipeline_prev`, `pipeline_request_input`, `pipeline_fail`, `pipeline_finish`, `approveRun`, `rejectRun`, or `node.code` return value can attach arbitrary JSON in `metadata?: Record<string, unknown>`.
  - `metadata` is never restricted by node schemas and merges run-level metadata with upstream handoff metadata (`{ ...run.metadata, ...upstream.metadata }`).

## 3. Native Dynamic `pipeline_next` Tool Schema

When an Agent runs at node $N$, the orchestrator inspects node $N+1$ and generates a **session-specific Zod/JSON Schema** for that session's `pipeline_next` tool across all runtimes (Codex, Claude, Pi, ACP):

- **If node $N+1$ declares `input`**: `pipeline_next` natively exposes `data` as a **required** parameter with node $N+1$'s exact JSON Schema (types, required keys, descriptions, defaults). The LLM cannot advance without supplying valid structured fields.
- **If node $N+1$ does NOT declare `input` (or node $N$ is the last node)**: `pipeline_next` omits `data` completely (`{ summary, content, artifacts?, metadata? }`). On the last node, `pipeline_next` completes the run.
- **Fallback**: if the next node cannot be resolved (e.g. the pipeline definition was deleted or renamed), `pipeline_next` keeps its generic schema where `data` is an optional JSON object; the engine still validates or drops `data` to `{}` before committing any transition.

No prompt-injection hacks or parsing workarounds are needed.

## 4. `node.agent` and `{{ data.xxx }}` Prompt Templating

`node.agent` prompts support full template interpolation via `{{ ... }}`:

- `{{ data.<field> }}` — strongly-typed fields from the current node's declared `input` schema.
- `{{ metadata.<key> | fallback }}` — free-form metadata values.
- `{{ pipeline.title }}`, `{{ pipeline.runId }}`, `{{ pipeline.branchName }}`, `{{ pipeline.attempt }}`, etc.
- `{{ project.displayName }}`, `{{ vars.<key> }}`, `{{ now.iso }}`.

### Load-Time Static Validation

When loading a pipeline, the loader statically scans every `node.agent` prompt for `{{ data.<key> }}` placeholders:

- If a prompt references `{{ data.foo }}` without a `| default` fallback and the node did **not** declare `foo` in its `input` schema, loading fails fast with a `PipelineValidationError`.

### Loading Long Prompts from Markdown Files

Short prompts can be written inline as template literals; longer prompts can live in sibling `.md` files loaded with Bun:

```ts
const designPrompt = await Bun.file(new URL("./prompts/design.md", import.meta.url)).text();
```

## 5. `node.code`: Inline vs External Reusable Handlers

`node.code` supports two mutually exclusive styles — both with full TypeScript type inference on `ctx.data`:

### Inline Handler

Best for concise, pipeline-specific logic:

```ts
node.code({
  id: "deploy_preview",
  name: "Deploy Preview",
  input: z.object({
    branch: z.string().min(1),
    dryRun: z.boolean().default(false),
  }),
  async run(ctx) {
    // ctx.data is typed as Readonly<{ branch: string; dryRun: boolean }>
    const url = await ctx.step("deploy", () => deployBranch(ctx.data.branch, ctx.data.dryRun));
    return {
      action: "next",
      summary: `Deployed ${ctx.data.branch}`,
      content: `Preview live at ${url}`,
      metadata: { previewUrl: url },
    };
  },
});
```

### External Reusable Handler (`defineHandler`)

Best for complex or shared handlers stored under `pipelines/handlers/*.ts`:

```ts
// pipelines/handlers/pr-watch.ts
import { z } from "zod";
import { defineHandler } from "../../../../src/pipeline/index.ts";

export const prWatchHandler = defineHandler({
  input: z.object({
    prNumber: z.number().int().positive(),
    prUrl: z.string().url(),
    branch: z.string().min(1),
  }),
  async run(ctx) {
    const { prNumber, prUrl, branch } = ctx.data;
    // ... durable ctx.step / ctx.waitUntil ...
    return {
      action: "next",
      summary: `PR #${prNumber} merged`,
      content: `Merged ${prUrl} (${branch})`,
      metadata: { prNumber, prUrl, branch },
    };
  },
});
```

```ts
// pipelines/issue-to-pr.ts
import { prWatchHandler } from "./handlers/pr-watch.ts";

node.code({
  id: "pr_watch",
  name: "Watch PR Merge",
  handler: prWatchHandler,
  allowPrev: true,
  prevTargets: ["implement"],
});
```

> [!NOTE]
> Mixing `handler` with `input` or `run` on the same `node.code(...)` call is forbidden at both compile time and runtime — declare `input` inside `defineHandler(...)` so the handler remains the single source of truth for its contract.

### The handler's `ctx` (`NodeContext`)

`ctx` is the project context acting as this node run (see [design 16](../designs/16-project-context-and-tools/README.md)), plus what belongs to the node:

| Member                                                                               | Purpose                                                                                                               |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `ctx.data`, `ctx.metadata`, `ctx.rework`                                             | The node's typed input, free-form metadata, and the rejection that caused this attempt                                |
| `ctx.run` (`id`, `pipelineId`, `branchName`), `ctx.node` (`id`, `runId`, `attempt`)  | Where the handler runs                                                                                                |
| `ctx.workspace`                                                                      | The run's Git worktree                                                                                                |
| `ctx.step(key, fn)`, `ctx.waitUntil(key, options, check)`, `ctx.ask(key, spec)`      | Durable steps, zero-token waits, and structured human input requests (§5.1)                                           |
| `ctx.defer(cleanup, data, { key? })`, `ctx.undefer(key)`                             | Register or withdraw a cleanup that runs once the run ends (§11)                                                      |
| `ctx.history.context()`, `ctx.history.list(filter)`, `ctx.history.get(query)`        | Read the run's overview and recorded actions                                                                          |
| `ctx.project` (`id`, `dir`, `env`, `vars`), `ctx.logger`, `ctx.signal`               | Project configuration, a logger whose lines are kept with the node run, cancellation                                  |
| `ctx.notify`, `ctx.artifacts.create`, `ctx.mcp.call` / `ctx.mcp.list`                | Notifications, artifacts and MCP tools, attributed to this node run                                                   |
| `ctx.sessions.start`, `ctx.pipelines.start` / `find` / `get` / `listRuns` / `signal` | Start agent sessions and other pipeline runs (created by `pipeline:<runId>`), and read the project's runs             |
| `ctx.render(template, extra?)`                                                       | Render a template with the same variables as agent prompts (`project`, `vars`, `now`, `data`, `metadata`, `pipeline`) |

### 5.1 Waiting for a Person (`humanWait`, `ctx.ask`, `pipeline_request_input`)

When a node pauses in `waiting_confirmation`, `nodeRun.humanWait` says why, and so what a person can do. There are two kinds of wait:

- **`approval`**: the node proposes how to go on (`humanWait.proposal`) and a person decides on it.
  - `proposal.action: "next"`: hand the node's work on. Entered by `pipeline_next` at a `gate: "manual"` node, or by entering a `node.human`. `proposal.recordId` names the action record whose context is handed on.
  - `proposal.action: "prev"`: carry out a `pipeline_prev` the loop breaker stopped (`maxLoops` reached). `proposal.loop` has the edge and its count; `proposal.recordId` names the stopped action's record.
  - **Approve** (`POST /pipeline-runs/:runId/approve`) carries out the proposal. A person's approval is never stopped by the loop breaker.
  - **Revise** (`POST /pipeline-runs/:runId/revise`, `{ feedback }`, agent nodes only) sends the proposal back to the agent with the feedback; the agent continues the node and invokes a flow action again.
- **`input`**: the node cannot go on without an answer. Entered by Agent `pipeline_request_input`, TS `ctx.ask`, an interrupted agent turn, or an agent turn that ended without a flow action (with a single free-text `reply` field). A person submits the declared form with **`POST /pipeline-runs/:runId/respond`** (`{ values }`); `approve` returns `409 Conflict`, since the node has nothing to hand on yet.
  - For an **Agent node**, the validated values are sent back as a JSON user message so the agent resumes and calls `pipeline_next({ data })`, `pipeline_prev`, or `pipeline_finish`.
  - For a **TS node**, `await ctx.ask(key, spec)` suspends the handler. The answer is stored in `stepState.asks[key]` and the handler replays, with `ctx.ask` now returning the typed values:

```ts
const { title, priority, target } = await ctx.ask("release-info", {
  question: "Provide release title, priority, and target environment",
  fields: {
    title: field.text("Release Title", { placeholder: "v1.2.0" }),
    priority: field.number("Priority", { min: 1, max: 5, integer: true, defaultValue: 3 }),
    target: field.select("Environment", ["staging", "production"]),
  },
});
```

Supported field primitives (shared by `field.*` and Agent `pipeline_request_input`): `select` (optional `allowOther`), `multi_select`, `text`, `textarea`, `number` (optional `min`, `max`, `integer`), and `boolean`.

From any wait, a person can also **Reject** (send the work back upstream with feedback; at a stopped `pipeline_prev` the proposed target is the default), **Finish**, or **Cancel**.

`node.human` also accepts optional `fields` (using `field.*` or raw `PipelineInputField[]`). They are part of the node's topology (`topologyHash`); the Approve dialog renders them and merges the validated values into downstream `data`.

## 6. Rework (`pipeline_prev` / `rejectRun`) Data Inheritance

When a downstream node rejects work back to an upstream node (e.g. `pr_watch` -> `implement`), the rejecting node does **not** need to reconstruct the upstream node's original input schema:

1. The engine looks up the target node's latest validated `inputContext` from this run.
2. If the rejection includes optional `data`, it shallow-merges `{ ...inheritedData, ...overrideData }`.
3. The merged object is re-validated against the target node's `input` schema (or `{}` if undeclared) and stored on the new attempt.
4. For `node.code`, rejection details are also exposed via `ctx.rework` (`{ fromNodeId, reason, feedback }`).
5. For `approveRun`, any human-supplied `data` / `metadata` is shallow-merged on top of the context of the proposal's record (the node's own `pipeline_next` for `gate: "manual"`, or the upstream handoff for `node.human`) and then validated against the next node's `input` schema (or collapsed to `{}` if undeclared).
6. For `retryRun`, the failed attempt's validated `inputContext` is preserved directly.

## 7. Complete Example

```ts
import { z } from "zod";
import { definePipeline, node } from "../../../src/pipeline/index.ts";
import { verifyHandler } from "./handlers/verify.ts";

export default definePipeline({
  id: "feature-delivery",
  name: "Feature Delivery",
  enabled: true,
  nodes: [
    node.agent({
      id: "design",
      name: "Design",
      input: z.object({
        issueNumber: z.number().int().positive(),
        requirement: z.string().min(1),
      }),
      prompt: `Design a solution for #{{ data.issueNumber }}:\n\n{{ data.requirement }}`,
      gate: "manual",
    }),
    node.agent({
      id: "implement",
      name: "Implement",
      prompt: "Implement the approved design and list all modified files in data.changedFiles.",
      allowPrev: true,
      prevTargets: ["design"],
    }),
    node.code({
      id: "verify",
      name: "Verify",
      handler: verifyHandler,
      allowPrev: true,
      prevTargets: ["implement"],
    }),
    node.human({
      id: "approve",
      name: "Approve",
      allowPrev: true,
      prevTargets: ["implement"],
    }),
  ],
});
```

The run completes when the last node goes on (here: when a person approves `approve`). There is no end node.

## 8. Run Definitions and Topology Versions

After editing a pipeline, call `POST /api/v1/projects/{projectId}/reload/pipelines` to publish the
change. The entry node's compiled JSON Schema is exposed as `entryInputSchema` on
`GET /api/v1/projects/{projectId}/pipelines`.

A new run captures its executable definition and topology revision together. While the process
runs, its nodes, prompts, input schemas, `pipeline_next` tool schemas, concurrency, and cleanups
use that definition through settlement. Edits to those executable fields leave `topologyHash`
unchanged. Edits to the topology snapshot, such as changing a node's gate, create a new revision.

After a restart, unfinished runs keep their persisted topology snapshot and use the executable
definitions loaded at startup. On a completed or cancelled run, a manual retry requeues the
currently failed cleanups. Each requeued cleanup uses the definition published when its retry
was requested, including during automatic backoff attempts.

## 9. Triggering Pipelines from Agent Conversations & Tasks

Four built-in tools are offered to conversation and task sessions (and intentionally not to a pipeline node's agent, which works within its own run through the `pipeline_*` tools and must not launch runs recursively):

- **`list_project_pipelines({ includeDisabled? })`**: Lists pipelines configured for the current project along with their stages and `entryInputSchema` (JSON Schema of `nodes[0].input`).
- **`dispatch_pipeline_run({ pipelineId, title, description?, externalKey?, externalUrl?, data?, metadata? })`**: Starts a new run (idempotent on `externalKey`), validates `data` against `nodes[0].input`, and records `createdBy` as `session:<sessionId>` (the session that called the tool).
- **`list_pipeline_runs({ pipelineId?, status?, externalKey?, limit? })`**: Lists the project's runs, newest first (10 by default, at most 50), with status, current node and status summary. `externalKey` finds the run started with that key and requires `pipelineId`.
- **`get_pipeline_run({ runId })`**: Reads one run of the project: status and status summary (the open question while `waiting_confirmation`), its outcome once it has ended, each node's latest output summary, rework loop counts, its cleanups, and the latest 20 recorded actions. A run of another project is reported as not found.

## 10. Ending a Run (`finish`) and the Run Lifecycle

A node has five exits:

| Action          | Meaning                                                                             |
| --------------- | ----------------------------------------------------------------------------------- |
| `next`          | Hand over to the next node; on the last node it completes the run                   |
| `prev`          | Send the work back upstream for rework                                              |
| `request_input` | (Agent tool `pipeline_request_input`) Pause and request structured input from human |
| `fail`          | Stop on an error; a person can retry the node                                       |
| `finish`        | End the whole run here: it has reached its conclusion, nothing to do                |

`finish` skips the remaining nodes and ignores a manual gate (there is nothing downstream for it to protect):

```ts
// node.code
return { action: "finish", summary: "Not a bug, nothing to triage", reason: "issueType=Story" };
```

An agent node ends a run with the `pipeline_finish({ summary, reason, content?, metadata? })` tool. Whether a node may finish is part of its topology (`allowFinish`, hashed into `topologyHash`): code nodes may by default, agent nodes only with `allowFinish: true`. A person can finish a run too (`POST /pipeline-runs/:runId/finish`, or **Finish** in the Web Studio), which, unlike cancelling, records that the run reached its conclusion.

Every way a run ends goes through the same path. The flow ends, the run records its **outcome** (`run.outcome`: `kind` `completed` | `finished` | `cancelled`, the node it ended at, who ended it and why) and enters `settling`. Settling runs the run's cleanups (§11) and removes its workspace, then the run takes its final status: `completed` (for `completed` and `finished` outcomes) or `cancelled`. Settling is durable: a restart resumes it. A `failed` run is still in flow (it can be retried), so it does not settle until a person retries, finishes or cancels it.

```text
queued → running ⇄ waiting ⇄ waiting_confirmation ⇄ failed ──(next on last node | finish | cancel)──▶ settling ──▶ completed | cancelled
```

`currentNodeId` stays at the node the flow ended at. Listeners see `pipeline.run.changed` for `settling` and again for the final status; `completed` means the cleanups have run too.

## 11. Cleanups (`defineCleanup`, `ctx.defer`)

A code node that acquires something (a preview environment, a lock, a temporary branch) registers its release with `ctx.defer`. The release then runs once the run's flow ends, whatever the outcome: the last node going on, a node or person finishing it, or a person cancelling it.

```ts
const releasePreview = defineCleanup({
  input: z.object({ envId: z.string() }),
  timeoutMs: 60_000, // per attempt (default 60s)
  maxAttempts: 3, // default 3
  async run(ctx, data) {
    // ctx.outcome says how the run ended; ctx.workspace is still there
    await deletePreviewEnv(data.envId);
  },
});

export default definePipeline({
  id: "preview",
  name: "Preview",
  cleanups: { releasePreview }, // the names cleanups are stored and found by
  nodes: [
    node.code({
      id: "deploy",
      name: "Deploy",
      async run(ctx) {
        const env = await ctx.step("create", () => createPreviewEnv());
        await ctx.defer(releasePreview, { envId: env.id });
        return { action: "next", summary: `Preview ${env.id}`, content: env.url };
      },
    }),
    // ...
  ],
});
```

- `ctx.defer(cleanup, data, { key? })` stores the cleanup's name and its validated `data` with the run; `cleanup` must be listed in `definePipeline({ cleanups })`. The key defaults to the cleanup's name; pass a key to register one cleanup several times (e.g. `preview:${envId}`). Registering a key again replaces its data and keeps its place, so a retried or reworked node can register safely.
- `ctx.undefer(key)` withdraws a registration, e.g. when a later node released the resource itself.
- Cleanups run **last registered first**, each at least once: a restart while one runs repeats it, so make them idempotent.
- A failed attempt is retried after 30s, then twice as long each time (up to 30min), until `maxAttempts`. A cleanup that gives up is marked `failed` and publishes `pipeline.cleanup.failed`; the others still run and the run still takes its final status. `POST /pipeline-runs/:runId/cleanups/retry` (or **Retry failed** in the Web Studio) requeues failed cleanups even while another cleanup handler is running. The response reports how many were requeued, and one handler at a time runs for each pipeline run.
- A cleanup's `ctx` is the project context acting as `pipeline_cleanup` (attributed to the run: sessions or runs it starts are created by `pipeline:<runId>`), plus `run`, `outcome`, `workspace`, `key` and `attempt`. The logs of its latest attempt are kept with it.
- `GET /pipeline-runs/:runId` and `get_pipeline_run` list a run's cleanups with their status, attempts and last error.

## 12. Migrating from `node.end`

Pipelines no longer end with a terminal node. Delete the trailing `node.end(...)`: the node before it becomes the last node, and its `next` (or its approval) completes the run. A node that ended a run by failing or by waiting for someone to cancel it can now `finish` it instead.
