# 架构与模块逻辑（`architecture/`）

本目录按子系统说明 Agent Orchestrator 当前的运行逻辑与模块边界，随代码实现同步更新。

- **范围**：职责边界、核心概念、状态归属、主流程与状态机、关键约束、失败与重启恢复、已知限制。
- **不在此重复**：完整字段和 API 清单见 [`references/`](../README.md#参考文档)，操作步骤见 [`guides/`](../guides/README.md)，历史提案见 [`designs/`](../designs/README.md)。
- **模板**：[`templates/architecture.md`](../templates/architecture.md)。

## 已发布

| 文档 | 覆盖源码 | 状态 |
| --- | --- | --- |
| *(待补充)* | — | — |

## 模块规划

| 文档 | 覆盖源码 | 主要内容 |
| --- | --- | --- |
| `pipeline.md` | `src/pipeline/` | 状态机、节点类型（agent / code / human）、`humanWait`（`approval` / `input`）、`settle` 清理与重启恢复 |
| `session-and-runtime.md` | `src/session/`, `src/runtime/` | Session 生命周期、`SessionSlot` 排队与打断、Runtime 适配与事件归一化、SSE 回放 |
| `project-and-context.md` | `src/project/`, `src/context/`, `src/modules/`, `src/tools/` | `ProjectRuntime` 组装、`Origin` 与 `ProjectContext`、模块加载与热重载、工具审计 |
| `tasks-hooks-listeners.md` | `src/task/`, `src/hooks/`, `src/listeners/`, `src/events/` | Task 调度与执行、HTTP Hook 分发、EventBus 事件与 Listener 边界 |
| `workspace-and-persistence.md` | `src/workspace/`, `src/persistence/` | Git worktree 隔离、`_global_` 只读目录、`MemoryStore` / `PostgresStore` 与迁移 |
| `gateway-and-channels.md` | `src/gateway/`, `src/app/`, `src/channels/`, `src/notifications/` | HTTP/OpenAPI 路由、Application Services、Feishu/WeCom 双向通道与 Outbox 通知 |

返回 [文档首页](../README.md)。
