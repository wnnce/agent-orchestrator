# ADR-0001: 核心引擎内部协调使用显式回调而非 EventBus

| 字段 | 值 |
| --- | --- |
| **Status** | `Accepted` |
| **Date** | `2026-12-02` |
| **Base Commit** | `31dcfdd66a8c2cd0d65179e55970d3eaf9b6e3ec` |
| **Related** | [Design 18](../18-project-runtime-split/README.md) · [Design 19](../19-event-bus-and-listeners/README.md) · [Tasks、Hooks、EventBus 与 Listeners](../../architecture/tasks-hooks-listeners.md) |

## 1. 背景

Agent Orchestrator 内部存在多处子系统协作（例如 `SessionTurns` 回合结束后通知 `PipelineEngine` 推进节点、`SessionLifecycle` 空闲归档前询问 `ScheduledJobs` 是否有待执行任务），同时对外又需要向 Pipeline SSE 和用户编写的 Listeners 广播离散领域事件。引入 `EventBus` 后，需要明确它是否也承担核心引擎之间的内部编排。

## 2. 决策

**核心引擎与 Session 子部件之间的协作一律通过构造函数显式注入回调完成；`EventBus` 只服务于外围观察者（Pipeline SSE 与 `ProjectListeners`）。** 核心引擎在类型层面只接收只写接口 `EventPublisher`（`Pick<EventBus, "publish">`），不得订阅事件总线。

## 3. 备选方案

1. **显式回调 + 只发布 `EventBus`（采纳）**：依赖方向清晰（如 `lifecycle → turns → agent runtimes → events`），调用链在 IDE 里可直接跳转，单测无需挂载事件总线，且状态推进同步确定。
2. **用 `EventBus` 统一驱动引擎内部协作（放弃）**：`EventBus` 是纯内存、最多一次投递，且订阅者故障隔离会吞掉异常；一旦核心状态机依赖总线事件推进，背压丢弃、异步乱序或隐式循环回调会让故障极难排查。

## 4. 影响与约束

- **收益**：核心状态机流转确定、可预测、易单测；类型系统直接阻止在引擎内部引入反向事件订阅。
- **代价**：`ProjectRuntime` 组装部件时需要显式传递少量反向回调（如 `onEvent`、`onTurnFinished`、`hasPendingJobs`）。
- **后续约束**：新增子系统时，只允许向 `EventBus` 发布离散状态事件；内部强一致协作必须通过显式端口或回调注入。
