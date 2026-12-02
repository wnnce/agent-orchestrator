# 系统概览

Agent Orchestrator 是一个基于 Bun / TypeScript 的自托管编码 Agent 编排服务。它把多个代码仓库以“托管项目（`projects/<id>/`）”的方式统一管理起来，为每个项目提供长期运行的编码 Agent 会话、隔离的 Git worktree，以及可编写的定时任务、流水线、自定义工具、HTTP Hook 和事件监听器。用户可以通过 Web Studio、REST/SSE API、Webhook 以及飞书 / 企业微信随时驱动或接管 Agent 的工作。

## 核心能力

- **多运行时统一接入**：原生支持 Codex、Claude Code、Pi 以及基于 ACP 协议的 Antigravity（`agy`），并保留各运行时自己的原生配置目录（`~/.codex`、`~/.claude` 等），项目级只按需覆写模型、思考强度和 MCP 服务。
- **项目与工作区隔离**：每个会话拥有独立的 Git worktree（分支 `agent/<sessionId>`），每条流水线运行共享独立的 worktree（分支 `pipeline/<runId>`）；同时内置只读的 `_global_` 全局工作区，适合跨项目分析与问答。
- **会话排队、流式输出与唤醒**：每个会话串行执行回合（Turn），支持排队、中途引导（`steer`）、打断（`interrupt`）、上下文压缩（`compact`）、审批回调、SSE 增量回放与游标续读，以及 Agent 自主预约延迟唤醒（`schedule_job`）。
- **可编程的项目流水线（Pipeline）**：用纯 TypeScript 编排 `agent`、`code`、`human` 三类线性阶段，支持强类型 Zod 数据契约、打回重做与循环熔断、持久化步骤缓存（`ctx.step` / `ctx.waitUntil` / `ctx.ask`）、结构化人工审批与问询表单，以及结束后的 LIFO 收尾清理（`ctx.defer`）。
- **项目级扩展生态**：每个项目目录下可以直接编写定时任务（Markdown Agent 任务或 TypeScript 任务）、自定义 Agent 工具（`defineTool`）、HTTP Hook（`/hooks/:projectId/:hookId`）、领域事件监听器（`defineListener`）和项目 Skills（`.skills/`），其中 tasks / hooks / listeners / pipelines 支持通过 API 热重载。
- **多入口与单向通知分离**：飞书和企业微信通过长连接提供双向流式对话；任务、流水线、Hook 和监听器则通过独立的 Outbox 通知队列向飞书群机器人、企微群机器人、Telegram 或自定义 Webhook 发送单向通知。
- **可观测性与持久化**：支持内存模式（开发/测试）与 PostgreSQL + Drizzle 持久化模式，内置结构化脱敏日志、工具与通知审计表，以及 OpenTelemetry 链路追踪。

## 整体架构

```mermaid
flowchart TB
  subgraph Entry["外部入口"]
    Web["Web Studio / REST + SSE"]
    IM["飞书 / 企业微信（WebSocket）"]
    Hook["外部系统 Webhook"]
  end

  subgraph Edge["接入与编排层"]
    GW["Gateway（Hono + OpenAPI）"]
    App["App Services（SessionService / InboundService）"]
    Router["ProjectRouter（粘性 / 关键词 / LLM / _global_）"]
  end

  subgraph Core["ProjectManager 与各 ProjectRuntime"]
    Sess["Session 子系统（Lifecycle / Turns / Runtimes / Stream）"]
    Pipe["PipelineEngine（状态机 / 调度器 / Settler）"]
    Ext["Tasks / Hooks / Tools / Listeners / Reload"]
    Ctx["ProjectContext（按 Origin 归属能力）"]
    Bus["EventBus（离散领域事件）"]
  end

  subgraph Infra["基础设施与运行时"]
    RT["Agent Runtimes（Codex / Claude / Pi / ACP）"]
    WS["WorkspaceManager（Git worktree）"]
    DB["Store（Postgres / Memory）+ Artifacts"]
    Notify["NotificationOutbox（单向通知）"]
  end

  Web --> GW
  Hook --> GW
  IM --> App
  GW --> App
  GW --> Pipe
  GW --> Ext
  App --> Router
  App --> Sess
  Pipe --> Sess
  Ext --> Ctx
  Pipe --> Ctx
  Sess --> RT
  Sess --> WS
  Pipe --> WS
  Sess --> DB
  Pipe --> DB
  Sess --> Bus
  Pipe --> Bus
  Ext --> Bus
  Bus --> Ext
  Ctx --> Notify
```

## 文档导航

- **想先跑起来**：看 [快速开始](guides/getting-started.md) 和 [运行时与项目配置](references/runtime-setup.md)。
- **想给自己的仓库写任务、流水线、工具或 Hook**：看 [编写托管项目](guides/authoring-projects.md) 和 [参考文档](README.md#参考文档)。
- **想弄清某个核心模块的内部逻辑**：看 [架构与模块逻辑](architecture/README.md)。
- **想了解关键技术选型背后的取舍**：看 [架构决策记录（ADR）](designs/adrs/README.md)。
