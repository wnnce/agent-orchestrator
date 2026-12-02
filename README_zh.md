<div align="center">

# Agent Orchestrator

### 多项目自托管编码 Agent 服务

[![Bun](https://img.shields.io/badge/Bun-v1.2%2B-black?logo=bun)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9%2B-blue?logo=typescript)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

[快速开始](#快速开始) · [系统架构](#系统架构) · [项目文档](#项目文档) · [English](README.md)

</div>

Agent Orchestrator 把代码仓库以独立项目的形式托管起来，为每个项目提供长期运行的编码 Agent、隔离的 Git worktree，以及项目级的定时任务、多阶段流水线、HTTP Webhook 和事件监听器。

你可以通过内置的 Web Studio、HTTP/SSE 接口，或者直接在飞书、企业微信和 Telegram 中与 Agent 协作。

## 为什么选择 Agent Orchestrator？

在真实代码仓库里长期使用编码 Agent，很快会遇到一些工程问题：并发会话容易互相覆盖工作区、复杂任务需要人工审批和收尾清理，而不同 Agent CLI 又有各自的协议和配置方式。

Agent Orchestrator 围绕这些场景做了几点设计：

- **Git worktree 隔离**：每个会话和每条流水线运行各自使用独立分支和 worktree，并发任务互不干扰。
- **多运行时统一接入**：统一接入 Codex、Claude Code、Pi 和 ACP Agent，同时沿用各工具自身的原生登录和配置目录。
- **多阶段流水线**：用 TypeScript 组合 Agent 节点、代码节点和人工审批/输入节点，节点间按约定格式传数据，支持打回重做、循环次数上限和结束后自动清理。
- **项目级自动化扩展**：每个项目可自带定时任务、自定义工具、HTTP Webhook、事件监听器和 Skills，并支持热重载。
- **双向对话与单向告警分离**：在 Web Studio、飞书、企业微信或 Telegram 里与会话实时交互，同时通过独立通知队列向飞书、企微、Telegram 或自定义 Webhook 发送单向告警。

## 系统架构

```mermaid
flowchart LR
  Clients["Web Studio / API / 飞书 / 企业微信 / Telegram"] --> Gateway["Gateway 与路由"]
  Webhooks["外部 Webhook"] --> Gateway

  subgraph Project["Project Runtime"]
    Sessions["会话与回合调度"]
    Pipelines["流水线引擎"]
    Automation["定时任务 / Hook / Listener"]
  end

  Gateway --> Sessions
  Gateway --> Pipelines
  Gateway --> Automation

  Sessions --> Runtimes["编码 Agent 运行时"]
  Sessions --> Worktrees["Git Worktree"]
  Pipelines --> Sessions
  Pipelines --> Worktrees
  Project --> Storage[("PostgreSQL / 内存存储")]
  Project --> Notify["单向通知"]
```

每个接入的代码仓库对应 `projects/<id>/` 下的一个目录。请求进入服务后，先匹配到对应项目（或内置的只读 `_global_` 工作区），按需创建隔离的 worktree，再将统一的事件流推送给 Web Studio 和聊天通道。

各子系统的详细运行逻辑见 [系统概览](docs/overview.md) 和 [架构文档](docs/architecture/README.md)。

## 可以做什么？

### 从工单到 PR 的自动流水线

```text
拉取工单 → 问题调研（Agent） → 编码实现（Agent） → 代码审查（Agent） → 人工审批 → 提交 PR（Code） → 跟踪合并与清理
```

### 仓库定时巡检

用 Markdown（交给 Agent 执行）或 TypeScript（直接调用接口或 MCP）写定时任务，每次执行可以保存状态，用来定时汇总、发通知或启动流水线。

### 聊天驱动的开发会话

在飞书或企业微信里发起对话，自动匹配到对应项目并开启独立工作区，实时查看执行过程，需要时可以随时打断或补充指令。 Telegram 白名单内的用户可以在 Bot 私聊或话题中查看流式回复，并用 `/cancel` 取消回合或用 `/close` 关闭会话。 [Telegram 配置](docs/references/config-and-project-yaml.md#telegram-私聊)

### Webhook 触发自动化

通过 `/hooks/<project>/<hook>` 接收 GitHub、Jira 或内部系统的回调，在项目代码里验证签名后直接启动会话或流水线。

完整的参考项目见 [`projects/example/`](projects/example/)。

## 快速开始

### 环境要求

- [Bun](https://bun.sh)（v1.2+）和 Git
- 本地已完成至少一个编码 Agent CLI 的登录配置（见 [运行时与项目配置](docs/references/runtime-setup.md)）
- PostgreSQL 16+（可选；`storage.databaseUrl` 留空时默认使用内存存储）

### 安装并启动

```bash
git clone https://github.com/wnnce/agent-orchestrator.git
cd agent-orchestrator

bun install
cd web && bun install && bun run build && cd ..

cp config.example.yaml config.yaml
# 如使用 PostgreSQL，填写 storage.databaseUrl 后执行：
bun run db:init

bun run dev
```

默认配置会启动：

- HTTP API 与 SSE：`http://127.0.0.1:7070/api/v1`
- Web Studio：`http://127.0.0.1:7070/`
- OpenAPI 交互文档：`http://127.0.0.1:7070/docs`

检查服务状态：

```bash
curl http://127.0.0.1:7070/healthz
```

创建一条会话：

```bash
curl -X POST http://127.0.0.1:7070/api/v1/sessions \
  -H 'Content-Type: application/json' \
  -d '{"projectId": "my-app", "query": "总结最近的提交变更"}'
```

Docker 部署与生产配置见 [快速开始指南](docs/guides/getting-started.md)。

## 核心概念

| 概念 | 职责 |
| --- | --- |
| **Project** | 位于 `projects/<id>/` 的代码仓库及其配置、脚本、任务、流水线、工具、Hook 和监听器。 |
| **Session** | 绑定到单个项目的长期会话，按顺序执行每次对话，提供实时事件流和独立 Git worktree。 |
| **Pipeline** | 由 Agent、代码和人工节点组成的线性流水线，支持节点间数据校验、打回重做、人工审批/补充输入和结束后清理。 |
| **Task** | 按 cron 调度的 Markdown 或 TypeScript 任务，支持在多次执行间保存状态。 |
| **Hook** | 项目级 HTTP 入口，用于接收并校验外部系统 Webhook。 |
| **Listener** | 响应会话、回合、流水线、任务或自定义事件的项目/全局监听器。 |
| **Runtime** | 底层编码 Agent 的适配器，直接读取其原生配置目录。 |

## 支持的集成

| 类别 | 支持项 |
| --- | --- |
| 编码 Agent 运行时 | Codex、Claude Code、Pi、Antigravity（基于 ACP 的 `agy`） |
| 双向聊天通道 | 飞书、企业微信（WebSocket），Telegram（Bot 私聊） |
| 单向通知 | 飞书、企业微信、Telegram、Webhook、Log |
| 存储 | PostgreSQL、内存存储（开发/测试） |
| 可观测性 | OpenTelemetry 链路追踪（OTLP/HTTP）、结构化 JSON 日志 |

## 开发

```bash
bun run check             # 类型检查、Lint、格式检查和后端测试
bun run build             # 构建后端产物
cd web && bun run check   # 前端格式检查、单测、类型检查和构建
```

主要目录：

```text
src/
  gateway/        HTTP API、OpenAPI 契约与 Web Studio 静态文件服务
  app/            会话与聊天入站处理
  project/        项目生命周期、上下文创建与热重载
  session/        会话状态、回合队列、事件流与延迟唤醒
  runtime/        编码 Agent 适配器与事件归一化
  pipeline/       流水线状态机、调度器、代码节点执行与收尾清理
  task/           Markdown 与 TypeScript 定时任务
  hooks/          项目级 HTTP Hooks
  events/         进程内领域事件总线
  listeners/      事件监听器与告警预设
  tools/          工具注册表、审计与内置 Agent 工具
  workspace/      基础仓库同步与 Git worktree 管理
  persistence/    Store 接口、Drizzle Schema 与 Postgres/内存实现
  channels/       飞书、企业微信和 Telegram 聊天通道
  notifications/  单向通知 Provider 与派发队列
web/              Web Studio 前端
projects/         托管项目目录（含 example 示例）
database/         SQL 迁移文件
docs/             架构、指南、参考、设计提案与 ADR
```

## 项目文档

完整索引见 [docs/README.md](docs/README.md)。

| 文档 | 内容 |
| --- | --- |
| [系统概览](docs/overview.md) | 核心能力、整体架构与文档导航。 |
| [快速开始](docs/guides/getting-started.md) | 本地启动、数据库初始化与 Docker 部署。 |
| [编写托管项目](docs/guides/authoring-projects.md) | 配置项目并编写任务、流水线、工具、Hook 和监听器。 |
| [运维、升级与排障](docs/guides/operations.md) | 平滑升级、数据库迁移、热重载与日志追踪排查。 |
| [运行时与项目配置](docs/references/runtime-setup.md) | 各编码 Agent 运行时的原生配置边界。 |
| [配置参考](docs/references/config-and-project-yaml.md) | `config.yaml` 与 `project.yaml` 字段说明。 |
| [Pipeline SDK](docs/references/pipeline-sdk.md) | 编写 TypeScript 流水线、人工停靠与收尾清理。 |
| [架构与模块逻辑](docs/architecture/README.md) | 各子系统内部逻辑、状态机与恢复机制。 |
| [设计与决策](docs/designs/README.md) | 历史设计提案与架构决策记录（ADR）。 |

## 许可证

MIT — 详见 [LICENSE](LICENSE)。
