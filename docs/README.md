# Agent Orchestrator 文档

本目录是项目文档的唯一入口。新增、移动或重命名文档时，同步更新本索引和对应子目录的 `README.md`。

## 目录说明

| 目录 | 说明 | 更新方式 | 模板 |
| --- | --- | --- | --- |
| [`architecture/`](architecture/README.md) | 各子系统的当前运行逻辑、职责边界与异常处理 | 随代码实现更新 | [architecture.md](templates/architecture.md) |
| [`guides/`](guides/README.md) | 部署、配置、编写托管项目与运维排障指南 | 随版本更新 | [guide.md](templates/guide.md) |
| [`references/`](#参考文档) | SDK、配置字段、内置工具与接口契约 | 与代码保持同步 | [reference.md](templates/reference.md) |
| [`designs/`](designs/README.md) | 功能与重构设计提案 | 落地后更新状态，不回改历史正文 | [design-proposal.md](templates/design-proposal.md) |
| [`designs/adrs/`](designs/adrs/README.md) | 架构决策记录（ADR） | 只追加；推翻旧决策时新建替代 | [adr.md](templates/adr.md) |

> `docs/memory/` 是本地未跟踪的临时记录，不属于正式文档。

## 写作要求

- **先结论后细节**：开头用几句话交代清楚主题、作用和整体逻辑，再展开具体内容。
- **语言直白**：用清晰自然的中文说明，首次出现的项目专有概念顺手解释含义。
- **多用图、表和简短示例**：状态流转和调用链用 Mermaid 图，字段和行为对比用表格，复杂规则配简短示例。
- **按需裁剪章节**：不适用的模板章节直接删掉，不留空段。
- **避免重复维护**：运行机制写在 `architecture/`，字段契约写在 `references/`，操作步骤写在 `guides/`，彼此用链接关联。
- **区分现状与规划**：已实现行为、已知限制和后续计划分开说明。
- **不暴露私有项目信息**：所有对外可见文档中的示例统一使用 `example` 或虚拟占位名（如 `my-app`），禁止引用本地被 `.gitignore` 忽略的私有 `projects/<id>/` 项目名称、仓库地址、业务字段、内部模型或环境信息。

## 入门

| 文档 | 说明 |
| --- | --- |
| [系统概览](overview.md) | 项目定位、核心能力、整体架构图与模块导航 |
| [快速开始](guides/getting-started.md) | 本地运行、Docker 部署、数据库初始化与首次验证 |
| [运行时与项目配置](references/runtime-setup.md) | Codex / Claude Code / Pi / ACP 原生配置与凭据边界 |

## 架构与模块逻辑（`architecture/`）

完整索引见 [architecture/README.md](architecture/README.md)：

| 文档 | 覆盖源码 | 说明 |
| --- | --- | --- |
| [Pipeline](architecture/pipeline.md) | `src/features/pipelines/` | 纯状态机、三类节点、`humanWait` 人工停靠、收尾清理与重启恢复 |
| [Session 与 Agent Runtime](architecture/session-and-runtime.md) | `src/core/session/`, `src/agents/` | 会话生命周期、单会话队列、扩展与结构化回合输入、实时流回放、运行时适配与延迟唤醒 |
| [Project、Context、模块加载与工具系统](architecture/project-and-context.md) | `src/application/project/`, `src/core/context/`, `src/core/modules/`, `src/core/tools/`, `src/core/extensions/` | `ProjectRuntime`、`Origin` 与 `ProjectContext`、快照热重载与工具审计 |
| [Tasks、Hooks、EventBus 与 Listeners](architecture/tasks-hooks-listeners.md) | `src/features/tasks/`, `src/features/hooks/`, `src/core/events/`, `src/features/listeners/` | 定时任务调度、HTTP Hook、领域事件总线与监听器隔离 |
| [项目记忆](architecture/project-memory.md) | `src/core/memory/`, `src/core/extensions/builtin/memory.ts` | 两级目录与 BM25 检索、数据库为准的快照与写入队列、使用事件与指标 |
| [Workspace 与持久化层](architecture/workspace-and-persistence.md) | `src/platform/workspace/`, `src/platform/persistence/` | Git worktree 隔离、`_global_` 只读空间、双 Store 与 Drizzle 迁移 |
| [Gateway、应用服务、聊天通道与通知](architecture/gateway-and-channels.md) | `src/interfaces/gateway/`, `src/application/services/`, `src/application/router/`, `src/interfaces/channels/`, `src/platform/notifications/` | HTTP/OpenAPI、入站编排、项目路由、飞书/企微长连接与 Outbox 通知 |
| [可观测性](architecture/observability.md) | `src/platform/observability/`, `src/platform/http/`, `src/core/context/execution.ts` | 按 `Origin` 的执行 span、异步边界的 trace 传递、统一出站 HTTP、Store 与 SQL span |

## 使用与开发指南（`guides/`）

完整索引见 [guides/README.md](guides/README.md)：

| 文档 | 适用对象 | 说明 |
| --- | --- | --- |
| [快速开始](guides/getting-started.md) | 新用户 / 开发者 | 本地运行、Docker 部署与首次验证 |
| [编写托管项目](guides/authoring-projects.md) | 项目作者 | 从零配置 `projects/<id>/` 与各类扩展（tasks / pipelines / tools / hooks / listeners / extensions / skills） |
| [运维、升级与排障](guides/operations.md) | 运维 | 安全停服升级、数据库迁移、热重载、日志与 OTel 排查 |

## 参考文档（`references/`）

| 文档 | 说明 |
| --- | --- |
| [服务配置与项目配置参考](references/configuration.md) | `orchestrator.config.ts` 与 `project.ts` 全字段、仓库认证与 MCP 配置 |
| [ProjectContext 与 Agent 工具参考](references/project-context-and-tools.md) | `Origin`、`ProjectContext` 能力、`defineTool` 与 18 个内置工具清单 |
| [TypeScript Pipeline SDK](references/pipeline-sdk.md) | `definePipeline`、`node.*`、`NodeContext`、人工停靠与表单字段定义 |
| [Tasks 与 Hooks SDK 参考](references/tasks-and-hooks-sdk.md) | Markdown / TS 定时任务与 HTTP Hook 接口契约 |
| [Listeners](references/listeners.md) | EventBus 事件、`defineListener` 与内置通知预设 |
| [Extensions](references/extensions.md) | `defineExtension`、三个回合阶段、上下文纪元、`turn.context` 与 `project.ts` 配置 |
| [项目记忆](references/project-memory.md) | `ctx.memory`、`memory_*` 工具、内置扩展 `memory`、记忆 REST API 与使用指标 |
| [Project Reload](references/project-reload.md) | 项目模块（tasks / hooks / listeners / pipelines / extensions / memory）热重载 API 与加载规则 |
| [运行时与项目配置](references/runtime-setup.md) | Codex / Claude Code / Pi / ACP 原生配置与项目级覆写边界 |
| [Web Studio 前端约定](references/web-ui.md) | `web/` 的目录分工、数据层、样式 token、组件清单与强制规则 |

## 设计与决策（`designs/`）

- 设计提案索引（`01`–`27`）：[designs/README.md](designs/README.md)
- 架构决策记录（ADR）索引：[designs/adrs/README.md](designs/adrs/README.md)

## 模板（`templates/`）

| 模板 | 用途 |
| --- | --- |
| [templates/architecture.md](templates/architecture.md) | 子系统架构与运行逻辑 |
| [templates/guide.md](templates/guide.md) | 使用、开发与运维指南 |
| [templates/reference.md](templates/reference.md) | SDK、配置与接口参考 |
| [templates/design-proposal.md](templates/design-proposal.md) | 设计提案 |
| [templates/adr.md](templates/adr.md) | 架构决策记录（ADR） |

## 同步规则

- 调整子系统职责、状态机、关键约束或恢复逻辑时，更新对应的 `architecture/*.md`。
- 调整 SDK、内置工具、配置字段或事件结构时，更新对应的 `references/*.md`。
- 设计提案实施完成后，将状态更新为 `Implemented`，补充实现差异，并将稳定行为同步到 `architecture/` 或 `references/`。
- 做出长期生效的关键架构取舍时，补充对应的 `designs/adrs/ADR-NNNN-*.md`。

## 其他入口

- 项目说明：[README.md](../README.md) / [README_zh.md](../README_zh.md)
- 开发规范：[AGENTS.md](../AGENTS.md)
- 文档写作 Skill：[`.agents/skills/orchestrator-docs/SKILL.md`](../.agents/skills/orchestrator-docs/SKILL.md)
- 代码审查 Skill：[`.agents/skills/orchestrator-review/SKILL.md`](../.agents/skills/orchestrator-review/SKILL.md)
- 测试规范 Skill：[`.agents/skills/orchestrator-testing/SKILL.md`](../.agents/skills/orchestrator-testing/SKILL.md)
