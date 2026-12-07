<div align="center">

# Agent Orchestrator

### A self-hosted runtime for long-lived, project-scoped coding agents

[![Bun](https://img.shields.io/badge/Bun-v1.2%2B-black?logo=bun)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9%2B-blue?logo=typescript)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

[Quick Start](#quick-start) · [Architecture](#architecture) · [Documentation](#documentation) · [简体中文](README_zh.md)

</div>

Agent Orchestrator runs coding agents against your repositories as long-lived, isolated projects. Each project pairs a Git repository with an agent runtime, isolated worktrees, scheduled tasks, multi-stage pipelines, webhooks, and event listeners.

You can work with agents from the bundled Web Studio, over HTTP and SSE, or directly from Feishu, WeCom, and Telegram chats.

## Why Agent Orchestrator?

Using coding agents on real repositories quickly runs into operational problems: concurrent sessions collide on the same working tree, multi-step tasks need human checkpoints and cleanup, and every agent CLI comes with its own protocol and configuration.

Agent Orchestrator treats these as runtime concerns:

- **Isolated Git worktrees** — each session and pipeline run gets its own branch and worktree, so concurrent work does not overwrite local state.
- **Runtime-agnostic execution** — run Codex, Claude Code, Pi, or ACP agents behind one session interface while keeping each tool's native login and configuration.
- **Multi-stage pipelines** — combine agent steps, TypeScript code steps, and human approval or input steps with typed data contracts and post-run cleanup.
- **Project-scoped automation** — keep cron tasks, custom agent tools, HTTP webhooks, event listeners, and skills alongside each project's configuration, with live reload for project modules.
- **Two-way chat and outbound alerts** — talk to running sessions in Web Studio, Feishu, WeCom, or Telegram, while sending one-way alerts to Feishu, WeCom, Telegram, or custom webhooks.

## Architecture

```mermaid
flowchart LR
  Clients["Web Studio / API / Feishu / WeCom / Telegram"] --> Gateway["Gateway & Router"]
  Webhooks["External Webhooks"] --> Gateway

  subgraph Project["Project Runtime"]
    Sessions["Sessions & Turns"]
    Pipelines["Pipelines"]
    Automation["Tasks / Hooks / Listeners"]
  end

  Gateway --> Sessions
  Gateway --> Pipelines
  Gateway --> Automation

  Sessions --> Runtimes["Coding Agent Runtimes"]
  Sessions --> Worktrees["Git Worktrees"]
  Pipelines --> Sessions
  Pipelines --> Worktrees
  Project --> Storage[("PostgreSQL / Memory")]
  Project --> Notify["Outbound Notifications"]
```

Each managed repository lives in its own folder under `projects/<id>/`. The gateway routes incoming conversations to the right project (or a built-in read-only `_global_` workspace), starts isolated worktrees on demand, and streams normalized events to Web Studio and chat channels.

See [System Overview](docs/overview.md) and [Architecture Docs](docs/architecture/README.md) for subsystem details.

## What You Can Build

### Automated issue-to-PR pipeline

```text
Fetch Issue → Investigate (Agent) → Implement (Agent) → Review (Agent) → Human Approval → Open PR (Code) → Watch & Cleanup
```

### Scheduled repository maintenance

Run cron tasks in Markdown (delegated to an agent) or TypeScript (deterministic API/MCP checks) that keep state across runs, post summaries, or start pipelines when new work appears.

### Chat-driven coding sessions

Mention the bot in Feishu or WeCom to start a session in the matching repository, follow live progress, steer or cancel an active turn, and keep the conversation pinned to its workspace. Telegram users can message an allowlisted bot in a private chat or topic, follow streaming replies, and use `/cancel` or `/close`. [Telegram configuration](docs/references/configuration.md#telegram-私聊)

### Webhook-triggered workflows

Expose project webhooks at `/hooks/<project>/<hook>` to verify payloads from GitHub, Jira, or internal systems and kick off sessions or pipelines automatically.

A reference project covering all of these lives in [`example/projects/example/`](example/projects/example/).

## Quick Start

### Requirements

- [Bun](https://bun.sh) (v1.2+) and Git
- At least one coding agent CLI configured locally (see [Runtime Setup](docs/references/runtime-setup.md))
- PostgreSQL 16+ for persistent storage (optional; leave `storage.databaseUrl` empty to use in-memory storage)

### Build and run

The orchestrator is a package. Your own repository depends on it and holds the service
configuration (`orchestrator.config.ts`) and your projects (`projects/<id>/project.ts` and their
code); [`example/`](example/) is such a repository. To try it from a clone:

```bash
git clone https://github.com/wnnce/agent-orchestrator.git
cd agent-orchestrator

bun install
cd web && bun install && bun run build && cd ..

cd example
cp .env.example .env    # set DATABASE_URL to use PostgreSQL, then: bun run db:migrate
bun run start
```

The default configuration starts:

- HTTP API and SSE on `http://127.0.0.1:7070/api/v1`
- Web Studio on `http://127.0.0.1:7070/`
- Interactive OpenAPI docs on `http://127.0.0.1:7070/docs`

Verify the server:

```bash
curl http://127.0.0.1:7070/healthz
```

Create a session:

```bash
curl -X POST http://127.0.0.1:7070/api/v1/sessions \
  -H 'Content-Type: application/json' \
  -d '{"projectId": "my-app", "query": "Summarize recent changes"}'
```

For your own repository, Docker and production deployment, see [Getting Started](docs/guides/getting-started.md).

## Core Concepts

| Concept | Role |
| --- | --- |
| **Project** | Optionally a managed repository, with its configuration, scripts, tasks, pipelines, tools, hooks, and listeners under `projects/<id>/`. |
| **Session** | A long-lived conversation pinned to one project, with serialized turns, live event streaming, and an isolated Git worktree. |
| **Pipeline** | A linear workflow of agent, code, and human stages with typed handoffs, loop limits, structured human waits, and cleanup handlers. |
| **Task** | A cron-scheduled Markdown or TypeScript job with persistent state across runs. |
| **Hook** | A project-scoped HTTP endpoint for receiving and verifying external webhooks. |
| **Listener** | Project or global code reacting to session, turn, pipeline, task, or custom events. |
| **Runtime** | An adapter for an underlying coding agent CLI or SDK, reading its native local configuration. |

## Supported Integrations

| Category | Supported |
| --- | --- |
| Coding agent runtimes | Codex, Claude Code, Pi, Antigravity (`agy` via ACP) |
| Two-way chat channels | Feishu and WeCom (WebSocket), Telegram (private chats) |
| Outbound notifications | Feishu, WeCom, Telegram, Webhook, Log |
| Storage | PostgreSQL, in-memory (dev/test) |
| Observability | OpenTelemetry tracing (OTLP/HTTP), structured JSON logs |

## Development

```bash
bun run check             # Type check, lint, format check, and backend tests
bun run dev               # Run the service from example/, restarting on changes
cd web && bun run check   # Web format check, tests, type check, and build
```

Repository layout:

```text
src/
  cli.ts          The orchestrator command: start, db migrate, check, upgrade
  orchestrator.ts startOrchestrator(): assembles and starts the service
  sdk/            agent-orchestrator/sdk, the only module project code imports
  domain/         Shared types, schemas, errors and events
  platform/       Config, persistence, workspaces, MCP, notifications, observability
  agents/         Coding agent adapters and event normalizers
  core/           Sessions, project context, tools, extensions, memory, events
  features/       Tasks, pipelines, hooks, listeners
  application/    Project runtimes, routing, shared services
  interfaces/     HTTP gateway and chat channels
example/          A project repository using the package
web/              Web Studio frontend
database/         SQL migrations
docs/             Architecture, guides, references, designs, and ADRs
```

## Documentation

Full index: [docs/README.md](docs/README.md) (in Chinese).

| Document | Description |
| --- | --- |
| [System Overview](docs/overview.md) | Capabilities, high-level architecture, and navigation. |
| [Getting Started](docs/guides/getting-started.md) | Local startup, PostgreSQL initialization, and Docker deployment. |
| [Authoring Projects](docs/guides/authoring-projects.md) | How to configure a project and add tasks, pipelines, tools, hooks, and listeners. |
| [Operations](docs/guides/operations.md) | Upgrades, migrations, hot reload, logging, and tracing. |
| [Runtime Setup](docs/references/runtime-setup.md) | Native configuration boundaries for supported coding agent runtimes. |
| [Config Reference](docs/references/configuration.md) | `orchestrator.config.ts` and `project.ts` reference. |
| [Pipeline SDK](docs/references/pipeline-sdk.md) | Authoring TypeScript pipelines, human waits, and cleanups. |
| [Architecture](docs/architecture/README.md) | Subsystem internals, state machines, and recovery behavior. |
| [Designs & ADRs](docs/designs/README.md) | Design proposals and architectural decision records. |

## License

MIT — see [LICENSE](LICENSE).
