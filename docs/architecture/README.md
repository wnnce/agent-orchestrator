# 架构与模块逻辑（`architecture/`）

本目录按子系统说明 Agent Orchestrator 当前的运行逻辑与模块边界，随代码实现同步更新。

- **范围**：职责边界、核心概念、状态归属、主流程与状态机、关键约束、失败与重启恢复、已知限制。
- **不在此重复**：完整字段和 API 清单见 [`references/`](../README.md#参考文档)，操作步骤见 [`guides/`](../guides/README.md)，历史提案见 [`designs/`](../designs/README.md)。
- **模板**：[`templates/architecture.md`](../templates/architecture.md)。

## 源码分层

`src/` 按职责分为七层，每层只能依赖编号不高于自己的层，由 `tests/architecture.test.ts` 强制检查（设计见 [Design 24](../designs/24-source-layout/README.md)）：

| # | 目录 | 内容 |
| --- | --- | --- |
| 1 | `src/domain/` | 共享类型与规则：ID、错误、`Origin`、规范事件、回合输入、Pipeline 记录类型 |
| 2 | `src/platform/` | 基础设施：配置、日志与追踪、出站 HTTP、存储、Git 工作区、产物、MCP、单向通知、消息格式化 |
| 3 | `src/agents/` | Agent 运行时适配器、运行时与工具契约、Skills 挂载 |
| 4 | `src/core/` | 编排内核：会话与回合、项目上下文、领域事件总线、项目代码加载、Prompt 模板、工具注册表、扩展 |
| 5 | `src/features/` | 有自己引擎的项目代码能力：Task、Pipeline、HTTP Hook、Listener（彼此不互相依赖） |
| 6 | `src/application/` | 组装与用例：`ProjectManager` / `ProjectRuntime`、应用服务、路由、内置 Agent 工具 |
| 7 | `src/interfaces/` | 入口：HTTP 网关、聊天渠道 |

同一层内的模块可以互相依赖但不能成环。`src/sdk/index.ts` 是项目代码唯一的导入入口（包名 `agent-orchestrator/sdk`），`src/` 内部不导入它；`src/orchestrator.ts` 是组合根，`src/cli.ts` 是 `orchestrator` 命令。

## 子系统文档

| 文档 | 覆盖源码 | 主要内容 | 状态 |
| --- | --- | --- | --- |
| [Pipeline](pipeline.md) | `src/features/pipelines/` | 状态机、节点类型（agent / code / human）、`humanWait`（`approval` / `input`）、`settle` 清理与重启恢复 | Stable |
| [Session 与 Agent Runtime](session-and-runtime.md) | `src/core/session/`, `src/agents/` | Session 生命周期、`SessionSlot` 排队与打断、扩展与结构化回合输入、Runtime 适配与事件归一化、SSE 回放与延迟唤醒 | Stable |
| [Project、Context、模块加载与工具系统](project-and-context.md) | `src/application/project/`, `src/core/context/`, `src/core/modules/`, `src/core/tools/`, `src/core/extensions/` | `ProjectRuntime` 组装、`Origin` 与 `ProjectContext`、快照打包热重载与工具审计 | Stable |
| [Tasks、Hooks、EventBus 与 Listeners](tasks-hooks-listeners.md) | `src/features/tasks/`, `src/features/hooks/`, `src/features/listeners/`, `src/core/events/` | Task 调度与执行、HTTP Hook 分发、EventBus 事件与 Listener 隔离边界 | Stable |
| [项目记忆](project-memory.md) | `src/core/memory/`, `src/core/extensions/builtin/memory.ts` | 两级目录与 BM25 检索、数据库为准的快照与写入队列、使用事件与指标 | Stable |
| [Workspace 与持久化层](workspace-and-persistence.md) | `src/platform/workspace/`, `src/platform/persistence/` | Git worktree 隔离、`_global_` 只读目录、`MemoryStore` / `PostgresStore` 与 Drizzle 迁移 | Stable |
| [Gateway、应用服务、聊天通道与通知](gateway-and-channels.md) | `src/interfaces/gateway/`, `src/application/services/`, `src/application/router/`, `src/interfaces/channels/`, `src/platform/notifications/` | HTTP/OpenAPI 路由、Application Services、项目路由、Feishu/WeCom 双向通道与 Outbox 通知 | Stable |
| [可观测性](observability.md) | `src/platform/observability/`, `src/platform/http/`, `src/core/context/execution.ts` | 测量原语与结果、按 `Origin` 的执行 span、异步边界的 trace 传递、统一出站 HTTP、Store 与 SQL span、日志关联 | Stable |

返回 [文档首页](../README.md)。
