# AGENTS.md

Guidance for agents developing Agent Orchestrator itself. It applies to the whole repository
unless a more specific `AGENTS.md` exists in a subdirectory. User instructions always take
precedence.

## What This Project Is

Agent Orchestrator is a self-hosted Bun/TypeScript service that runs long-lived, project-scoped
coding agents. It is a package: a project repository depends on it, configures it in
`orchestrator.config.ts`, and starts it with its `orchestrator` command. Each managed project
(defined under that repository's `projects/<id>/`) gets its own agent runtime
(Codex, Claude Code, Pi, or an ACP agent such as Antigravity `agy`), its own Git worktree per
session, and its own project code: scheduled tasks, pipelines, custom agent tools, and HTTP hooks.
Users reach the agents through the Web Studio, the REST/SSE API, webhooks, and Feishu or WeCom
chats.

It is a personal project. That shapes how changes should be made:

- Readability and maintainability come first. Prefer the straightforward design over a clever or
  defensive one.
- Badly shaped existing code may be refactored directly. Do not keep old names, forwarding
  methods, or compatibility layers alive; migrate callers, `example/`, and tests in the same
  change.
- Do not add large, special-cased workarounds. Vendor quirks belong inside the runtime adapter
  that needs them, not in shared code.
- Extreme edge cases do not need elaborate handling. Fail clearly instead.
- When a user script or project config fails (for example `scripts/init.sh` not cloning), fix the
  script. Code reports the failure; it does not compensate for it.

## Architecture

`src/` is organized in layers. A file may import from its own layer or a lower one, never from a
higher one; `tests/architecture.test.ts` enforces this.

| # | Directory | What lives there |
| --- | --- | --- |
| 1 | `src/domain/` | Shared types and rules: IDs, `AppError`s, `Origin`, canonical events, turn input, pipeline records. Imports nothing from `src/` |
| 2 | `src/platform/` | Infrastructure: `config`, `observability`, `http`, `persistence`, `workspace`, `artifacts`, `mcp`, `notifications`, `format` |
| 3 | `src/agents/` | Agent runtime adapters, the runtime and tool contracts they implement, skill mounting |
| 4 | `src/core/` | The orchestration core: `session`, `context`, `events`, `modules`, `prompt`, `tools`, `extensions` |
| 5 | `src/features/` | Project code with its own engine: `tasks`, `pipelines`, `hooks`, `listeners` |
| 6 | `src/application/` | Assembly and use cases: `project`, `services`, `router`, `agent-tools`, `upgrade` |
| 7 | `src/interfaces/` | Entry points: `gateway`, `channels` |

- Modules inside a layer may depend on each other but never in a cycle. The modules under
  `src/features/` do not import each other at all; what they share belongs in `core` or `domain`.
- A module goes in the lowest layer its users need: the core runs turns with tools and extensions,
  so those are in `core`; nothing in the core needs tasks or pipelines, so they are features.
- `src/sdk/index.ts` is the only module project code imports, as `agent-orchestrator/sdk`.
  Nothing in `src/` imports it; add every new project-code API there.
- `src/orchestrator.ts` is the composition root: `startOrchestrator(config)` loads the projects,
  creates the `Store`, `SessionManager`, `SessionStream`, `ProjectManager`, chat channels, the
  application services, and the HTTP `Gateway`, and owns startup and shutdown order.
- `src/cli.ts` is the `orchestrator` command (`start`, `db migrate`, `check`, `upgrade`): it loads
  `orchestrator.config.ts` and calls into the rest. These two files sit above every layer.

### Interfaces

- `src/interfaces/gateway/`: HTTP only. Hono app with OpenAPI contracts (`contracts/`, zod via
  `@hono/zod-openapi`) and routes (`routes/`) under `/api/v1`, plus `/hooks/:projectId/:hookId`,
  health and docs. A route may call **one** method on `ProjectManager`, `ProjectRuntime` (or one of
  its parts), `Store`, or an application service, and map the result to its contract. Anything
  with branching, composition, or business rules lives outside the route where it can be tested
  without Hono.
- `src/interfaces/channels/`: two-way chat channels (Feishu, WeCom, Telegram). Each one
  implements the `Channel` contract from `application/services/channels.ts`; channel-specific
  streaming and card rendering stay inside its directory.

### Application

- `src/application/project/manager.ts`: `ProjectManager` owns all `ProjectRuntime`s and
  cross-project lookup (`runtimeForSession`, `runtimeForPipelineRun`, `runtimeForNodeRun`).
- `src/application/project/runtime.ts`: `ProjectRuntime` only assembles a project's parts, builds
  contexts (`createContext`), and starts/stops them. Callers use the parts directly: `sessions`,
  `turns`, `scheduledJobs`, `tasks`, `pipelines`, `hooks`, `listeners`, `extensions`, `tools`,
  `agentTools`. Do not add forwarding methods back onto it.
- `src/application/services/`: application services shared by every external entry point.
  `SessionService` (create with routing, runtime override and title; submit a user turn with the
  read-only guard for task sessions) and `InboundService` (dedupe, `/cancel`, `/close`, delivery
  to sessions). Add a service only for a use case that spans several objects and has rules, never
  for pure forwarding.
- `src/application/router/`: picks a project for a new session (sticky, keyword, optional LLM,
  `_global_`).
- `src/application/agent-tools/`: the built-in agent tools (`builtin/`) that adapt pipelines,
  tasks and sessions for agents, and `AgentTools`, which binds the project's tools to a session.
  Built-in tool names and parameters are referenced by project prompts; do not rename them
  casually.
- `src/application/upgrade/`: `orchestrator upgrade`, which moves a project repository's
  dependency to the newest release of its channel (see Releases).

### Core

- `src/core/session/`:
  - `SessionManager` / `SessionEntity`: the persisted session state, observed by channels and the
    event hub. Process-local execution state does not go here.
  - `SessionLifecycle`: create, get, rename, close, archive, idle sweep, startup reconcile.
  - `SessionTurns`: per-session `SessionSlot` (queue, active turn, pump), runtime events, finishing
    turns; submit / steer / interrupt / compact / approve. A turn runs as bind → start → prepare
    input → execute → settle.
  - `SessionExtensions`: calls the project's extensions for each turn and builds its `TurnInput`
    (context blocks plus the submitted text); what the agent already has is read from the
    session's events (context epochs), never cached.
  - `AgentRuntimes`: the single place that resolves runtime, model, and reasoning effort, and
    binds or releases runtime sessions.
  - `SessionEvents` (ordered event writes), `SessionStream` (each session's live event stream with
    replay and cursors, read by SSE and the chat channels), `SessionWorkspaces`, `ScheduledJobs`
    (agent-scheduled wake-ups), `TurnTrace`.
  - Dependencies point one way: lifecycle → turns → extensions / agent runtimes → events. The few
    reverse calls are explicit callbacks injected at construction. Do not introduce an event bus
    between parts.
- `src/core/context/`: an explicit `Origin` (`session` | `task` | `pipeline` | `pipeline_cleanup`
  | `hook` | `listener` | `extension`) and the `ProjectContext` that acts for it: `notify`,
  `artifacts`, `mcp`, `sessions`, `pipelines`, `events` (custom `x.*` events), `render`,
  `logger`, `signal`. `ProjectRuntime.createContext` is the only factory. Origin decides
  ownership, audit fields, log fields, and span attributes; never fake a session ID to attribute
  something.
  - Specialized contexts (`TaskContext`, `NodeContext`, `ToolContext`, `HookContext`,
    `ListenerContext`, `ExtensionContext`) extend it by object spread, not class inheritance, so
    user code can destructure them safely.
  - Capabilities are required dependencies. A missing dependency is a construction error, not a
    silent "log and pretend it worked" branch.
- `src/core/events/`: the domain event bus (`EventBus`): discrete state changes of sessions, turns,
  pipeline runs and task executions, published from one place each, for the pipeline SSE stream
  and listeners. Engines publish but never react to it; their coordination stays in explicit
  callbacks.
- `src/core/modules/`: how project code files are loaded, shared by pipelines, tools, tasks, hooks,
  listeners and extensions: which files count, import with a timeout and change detection, and
  skipping a broken file or a duplicate id without affecting the rest.
- `src/core/tools/`: `defineTool` and `ToolRegistry` (schemas, audit in `tool_executions`, spans).
- `src/core/extensions/`: `defineExtension` (`instructions`, `beforeTurn`, `afterTurn`, tools);
  `ProjectExtensions` loads built-in, shared and project extensions. See
  `docs/references/extensions.md`.
- `src/core/prompt/`: prompt templates.

### Features

- `src/features/tasks/`: `defineTask` TypeScript tasks and Markdown agent tasks; `ProjectTasks`
  wires the engine, scheduler, and executors.
- `src/features/pipelines/`: `definePipeline` / `node.*`, the engine and state machine. Run records
  and statuses are domain types in `src/domain/pipeline.ts`.
- `src/features/hooks/`: `defineHook`; `ProjectHooks` loads and dispatches them.
- `src/features/listeners/`: `defineListener` and the ready-made `pipelineStatusAlerts` /
  `turnFailureAlerts`; `ProjectListeners` loads them and hands them their events. See
  `docs/references/listeners.md`.

### Agents

- `src/agents/`: `RuntimeRegistry` with adapters `codex` (`codex app-server` JSON-RPC), `claude`
  (Claude Agent SDK), `pi` (Pi SDK, in-process), ACP via profiles (`acp/profiles/agy.ts`), and
  `fake` for tests. Adapters implement the contract in `adapter.ts` and `runtime.ts`.
- Every adapter normalizes vendor events into the canonical events in `src/domain/events.ts`.
  Transient deltas (`agent.message.delta`, `agent.reasoning.delta`, `command.output`) are
  published live but not persisted.
- Runtimes read their own native config (`~/.codex`, `~/.claude`, `~/.pi/agent`,
  `~/.gemini/antigravity-cli`); projects override only `type`, `model`, `reasoningEffort`,
  `mcpServers`. See `docs/references/runtime-setup.md`.
- Adapters receive tools as `RuntimeContext.tools` (`specs` + `call`, typed in `runtime.ts`) and
  never touch the tool registry.
- `src/agents/codex/generated/` is generated. Regenerate with `bun run generate:codex`; never edit
  it by hand.

### Platform and domain

- `src/platform/persistence/`: the `Store` interface with `MemoryStore` and `PostgresStore`
  (Drizzle). Schema in `schema.ts`, SQL migrations in `database/migrations/`.
- `src/platform/notifications/`: one-way outbound notifications (provider registry + outbox).
  Keep it separate from the two-way `interfaces/channels/`.
- `src/platform/workspace/`: base repository sync and one worktree per session on branch
  `agent/<sessionId>`; a project without a repository gives each session an empty directory. The
  built-in `_global_` project shares the projects directory read-only.
- `src/platform/observability/`: `Logger`, and `telemetry.ts`, the only module that uses
  OpenTelemetry. Every span is an operation it measures (`measure` / `begin`), with a bounded name,
  a `category` and an `outcome`. See `docs/architecture/observability.md`.
- `src/platform/http/`: `HttpClient`, through which every outbound HTTP request goes (the shared
  `httpClient`; project code gets `ctx.http`). It traces the request, carries `traceparent` and
  times out by default. Do not call the global `fetch` in `src/`.
- `src/platform/config/`: `defineConfig` / `orchestrator.config.ts` (the service) and
  `defineProject` / `project.ts` (each project), both checked by zod schemas on load.
- `src/platform/mcp/`, `src/platform/artifacts/`, `src/platform/format/`: MCP client, artifact
  storage, message formatting.
- `src/domain/`: shared types, canonical events, IDs, origins, turn input, pipeline records, and
  the `AppError` hierarchy.

### Outside `src/`

- `web/`: React 19 + Vite + Tailwind v4 Web Studio, a separate project with its own
  `package.json`, `bun.lock`, Biome and Prettier config, and a looser `tsconfig.json` than the
  backend's. Its types are generated from the gateway's OpenAPI contract. See
  `docs/references/web-ui.md`.
- `example/`: a project repository laid out like the user's own, a workspace member that depends on
  this package. Development runs the service from it (`bun run dev`).
- `infra/agent-runtime-base/`: the base image project repositories build their images from.

When behavior and a design document disagree, the code wins; most designs end with an
implementation-notes section that records where the implementation diverged.

## Project Repositories (`example/`)

- A project repository has `orchestrator.config.ts`, `.env`, and `projects/`. Each project is
  `projects/<id>/` (the directory name is the id) with `project.ts`, optional `.env`,
  `scripts/init.sh` and `scripts/sync.sh`, and optional `tasks/`, `pipelines/`, `tools/`, `hooks/`,
  `listeners/`, `extensions/`, `.skills/`. `projects/.listeners/`, `projects/.extensions/` and
  `projects/.skills/` apply to every project.
- `example/` is the reference for every project-code SDK and for the repository layout. Update it
  whenever an SDK or project convention changes; `orchestrator check` must pass on it. Project code
  imports the orchestrator only as `agent-orchestrator/sdk`.
- The user's own projects live in their own repositories, outside this one.
- `example/projects/AGENTS.md` is not development guidance. It is the prompt that agents in the
  read-only `_global_` workspace receive.

## Development Workflow

1. Read the relevant implementation, tests, and design documents before changing behavior.
2. Keep changes scoped to the task. Preserve unrelated user changes in a dirty worktree.
3. Add or update tests for every behavior change. A regression test should fail on the old code.
4. Run targeted tests while iterating, then the checks listed under Validation before handing off.
5. Never commit generated output (`dist/`, `web/dist/`, coverage, `.data/`), `.env` files, or
   secrets.

Use Bun for package management and scripts, in both the root and `web/`. Keep each `bun.lock` in
sync when dependencies change; do not add npm, pnpm, or Yarn lockfiles.

### Database changes

1. Edit `src/platform/persistence/schema.ts`.
2. Run `bun run db:generate` and commit the new migration and its `meta/` snapshot together with
   the schema change. Do not hand-edit generated snapshots.
3. Implement the change in both `MemoryStore` and `PostgresStore`, and cover it in tests.
4. Existing databases are upgraded with `orchestrator db migrate` from the project repository.

### Live verification

The service may be deployed from this repository and running real sessions. Before restarting a
running instance, make sure no turn is still in progress. Run the service as the user that owns the
runtime credentials (`~/.codex`, `~/.claude`, ...) and SSH keys, or sessions silently lose
authentication. Report which checks were done live and which were only covered by tests.

Before attempting browser-based UI verification for `web/` changes, check what is already available
in the environment (for example `obscura` — pass `--allow-private-network` when checking
`localhost` — or an already-installed browser). On a headless Linux server or container where none
is available, skip browser UI verification: never install or download Chromium, Chrome, Playwright,
Puppeteer, or other headless browser dependencies just to verify UI changes. Rely on
`cd web && bun run check` and report that browser verification was skipped.

## Code Style

- TypeScript with the strict compiler settings in `tsconfig.json` (`noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `verbatimModuleSyntax`). Use `import type` for type-only imports.
- Keep `.ts` extensions on relative imports.
- Explicit types at public boundaries. Avoid `any`; when an external boundary forces it, validate
  the value immediately (zod is already a dependency).
- Prefer small, focused functions and constructor-injected dependencies (a `deps` object rather
  than long positional parameter lists) over hidden global state.
- Throw the `AppError` subclasses from `src/domain/errors.ts` with a specific code; the gateway maps
  them to HTTP responses.
- Handle async failures deliberately; no floating promises.
- Logging: use the injected `Logger` with a plain message and structured fields, at the right level
  (`debug` for noisy detail, `info` for lifecycle, `warn` for recoverable problems, `error` for
  failures). Never log credentials, tokens, webhook secrets, authorization headers, or full
  connection URLs.
- Tracing comes from the mechanisms, not from feature code. Run project code through
  `execute(origin, ...)` from `core/context` (its span is named after the origin), send requests
  through `HttpClient`, and when work is queued or stored for later, record `currentTrace()` with
  it and pass it on as `parent` (in-process) or `links` (stored). `features/` and `application/`
  never import `platform/observability/telemetry.ts`; `tests/architecture.test.ts` checks this.
- Code, comments, log messages, and commit messages are in English.
- Formatting is Prettier's: run `bun run format` before committing (`bun run check` fails on
  unformatted code). The rules are double quotes, semicolons, trailing commas,
  100-character print width.

## Testing

- Backend tests live in `tests/` and run with `bun test` (`bunfig.toml` sets the test root). They
  use `MemoryStore` and the `fake` runtime, so they need no database, network, or agent login.
- Reuse the helpers in `tests/helpers/` (`createGateway` wires the gateway the way `orchestrator.ts` does;
  `testConfig` gives a checked service configuration;
  project-context and session-tool helpers build contexts for tool and task tests).
- Test business rules through the object that owns them (services, session parts, registries), not
  only through HTTP.
- Web unit tests (`web/src/**/*.test.ts`) are outside that root; run them with
  `bun test ./web/src`.

## Validation

Run from the repository root unless noted.

```bash
bun run typecheck     # tsc --noEmit, for the package and for example/
bun run lint          # biome lint
bun run formatCheck   # prettier --check src scripts tests example
bun test              # backend tests (tests/)
bun run check         # all four above
cd example && bun run check   # orchestrator check: load every example project's code
cd web && bun run check   # web format, unit tests, type check, and production build
```

CI (`.github/workflows/`) runs on pushes to `main` and on pull requests; pushes to other branches
run nothing. `ci.yml` checks the commit messages, then calls `checks.yml`, whose three jobs run in
parallel over both the service and the web app: typecheck, lint and format (`bun run static`),
tests, and the build (web build plus `bun pm pack`). `pr-title.yml` checks the pull request title.

Before handoff, run every check the change affects (always `bun run check`; `orchestrator check`
on `example/` for anything project code or configuration uses; the web tests and build for
anything under `web/` or any API contract the web uses). Report
commands that could not be run. Never claim a test or manual check passed unless it was actually
executed.

## Documentation

See `docs/README.md` for the full documentation map, readability principles, and maintenance
contracts, and use `.agents/skills/orchestrator-docs/SKILL.md` with the templates in
`docs/templates/` when adding or updating docs.

- `docs/architecture/<topic>.md`: living docs explaining how each core subsystem works today
  (responsibilities, state ownership, lifecycles, invariants, recovery). Update when behavior or
  boundaries change.
- `docs/guides/<topic>.md`: how-to guides for deployment, project authoring, and operations.
- `docs/references/<topic>.md`: exact SDK, config, and API contracts (e.g. `pipeline-sdk.md`,
  `listeners.md`, `project-reload.md`, `runtime-setup.md`). Keep strictly in sync with code.
- `docs/designs/<NN>-<kebab-title>/README.md`: design proposals, numbered sequentially from the
  current maximum (duplicate numbers from parallel branches are fine; do not renumber existing
  directories). When implemented, mark `Implemented`, note divergences, and fold durable behavior
  into `architecture/` or `references/`.
- `docs/designs/adrs/ADR-<NNNN>-<kebab-title>.md`: short, append-only Architecture Decision Records
  for single high-impact decisions. Supersede old ADRs with a new one instead of rewriting history.
- `docs/memory/`: local, untracked session notes. They may be stale; verify against the code.
- Keep `docs/README.md` and the corresponding directory index in sync whenever adding, moving, or
  renaming a document.
- Write documentation in clear, human-readable Chinese as local files in the repository, not in
  external document services.
- Never expose information about the user's own project repositories (project names, repo URLs,
  internal pipelines/tasks, or business details) in tracked documentation; use `example/` or
  generic placeholders instead.
- Leave a new or substantially rewritten design document uncommitted until the user has reviewed it
  and asked for it to be committed.

## Commits

Use `label: title`: a short, imperative, lowercase title without a trailing period. Labels: `feat`,
`fix`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`.

```text
feat: serve project hooks at /hooks/:projectId/:hookId
fix: run each due scheduled job once and independently
refactor: split session execution out of project runtime
test: cover agent runtime settings and idle session slots
docs: design the project runtime split
```

- `scripts/check-commit-message.ts` enforces the format in CI for every commit pushed to `main`
  or in a pull request, and for pull request titles. Pull requests are squash-merged with their
  title as the commit subject.
- Make atomic commits: one coherent change each, independently understandable and, where
  practical, passing the checks. Do not split tightly coupled changes just to add commits, and do
  not mix unrelated cleanup into a feature or fix.
- Large refactors land as a sequence: first a behavior-preserving split, then fixes with their own
  regression tests, then caller migration.
- Inspect the staged diff before committing: no secrets, local config, generated artifacts, or
  unrelated user changes.
- Create commits only when asked. Do not amend, rebase, push, or force-push unless asked.

## Releases

The package is not published to npm. Pushing a tag `vX.Y.Z` runs `release.yml`: the checks, then
a GitHub Release with the packed `agent-orchestrator-X.Y.Z.tgz` (source, migrations and the built
web UI), which project repositories depend on by URL. A tag with a prerelease part
(`vX.Y.Z-rc.N`) makes a prerelease and may point at any branch; a release tag must be on `main`.

- The tag is the only source of the version: the workflow writes it into the packed
  `package.json`, and the repository keeps `0.0.0-dev`. Do not bump the version in a commit.
- Project repositories type-check the package's TypeScript source, so a type package that source
  needs (such as `@types/pg`) belongs in `dependencies`, not `devDependencies`. The build job
  checks the packed package the way a project repository uses it (`scripts/check-package.sh`).
- Rc and release builds are the same code. What differs between deployments (log level, tracing)
  is configuration, never a build flag.
- The running version is in the startup log, `GET /healthz`, and the `service.version` trace
  attribute.
- Project repositories follow a channel: `latest` (the highest release) or `next` (the highest
  version of all, prereleases included). `orchestrator upgrade` (`src/application/upgrade/`)
  moves their dependency to that release's fixed URL; a floating URL would break
  `bun install --frozen-lockfile` with an integrity error after every release. `release.yml`
  marks a release as GitHub's "Latest" only when it is the highest one.
- Tag and push only when the user asks.

## Pull Requests

Only create a pull request when the user explicitly asks. Use the `label: title` format for the
title and this body:

```markdown
## Summary

- What the change does.
- Main implementation details or behavior differences.

## Testing

- `bun run check`
- Any targeted, example, web, or live checks that were run.

## Notes

- Compatibility concerns, follow-up work, or checks that could not be run.
- Remove this section when empty.
```

Keep the body concise and factual, and list only validation that actually ran.
