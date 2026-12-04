# Tasks、Hooks、EventBus 与 Listeners

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/features/tasks/`, `src/features/hooks/`, `src/core/events/`, `src/features/listeners/` |
| **最后更新** | `2026-12-04`（`Base Commit: aec9805`） |
| **相关文档** | [Tasks 与 Hooks SDK 参考](../references/tasks-and-hooks-sdk.md) · [Listeners 参考](../references/listeners.md) · [ADR-0001](../designs/adrs/ADR-0001-explicit-callbacks-over-internal-event-bus.md) |

这四个子系统覆盖了除人工对话与流水线之外的所有自动化触发路径：**Tasks** 负责按时间表定时跑任务，**Hooks** 负责承接外部系统的 HTTP 回调，**EventBus** 发布系统内部的离散状态变化，**Listeners** 订阅这些事件去发告警或联动下游工作。

## 1. 职责与边界

- **负责**：
  - `src/features/tasks/`：发现并调度项目的 Markdown Agent 任务和 TypeScript 任务，管理队列、防重叠并发、持久化状态与执行日志。
  - `src/features/hooks/`：加载项目的 HTTP Hook 处理器，在 `/hooks/:projectId/:hookId` 上把原始 Web `Request` 交由项目代码自行验签与处理。
  - `src/core/events/`：进程内共享的领域事件总线（`MemoryEventBus`），向外分发会话、回合、流水线、任务及自定义 `x.*` 事件。
  - `src/features/listeners/`：按项目或全局范围运行事件监听器，提供按 subject 保序、跨 subject 并发、队列限流、递归深度熔断与故障隔离。
- **不负责**：引擎之间的核心状态协调（Pipeline 等核心引擎只向 `EventBus` 发布事件，绝不订阅，内部协作通过显式回调完成）；HTTP Hook 的具体签名算法（由各项目 Hook 代码自行实现）。
- **依赖方向**：`SessionEvents`、`PipelineEngine`、`TaskEngine` 和 `ProjectContext` 仅持有只写接口 `EventPublisher`（`Pick<EventBus, "publish">`）；只有 `ProjectListeners` 和项目事件流路由（`GET /api/v1/projects/{projectId}/events`）订阅 `EventBus`。

## 2. 核心概念与状态

| 概念 | 说明 | 存储位置 | 维护方 |
| --- | --- | --- | --- |
| `ProjectTasks` | 单项目的任务加载器、调度器（`croner`）与内存执行引擎（默认并发 2） | 内存队列 + `task_executions` / `task_execution_logs` 表 | `src/features/tasks/` |
| 任务状态（`state`） | 任务跨次运行保留的 JSON 状态，仅在执行成功时提交到 `state_after`，失败自动回滚到 `state_before` | `TaskEngine.stateCache` + `task_executions` | `TaskEngine` |
| `ProjectHooks` | 单项目的 Hook 映射表，挂载在 `/hooks/:projectId/:hookId`（不走 `/api/v1` 鉴权） | 内存 Map | `src/features/hooks/` |
| `MemoryEventBus` | 全局共享的进程内事件总线，事件仅存在于内存，最多投递一次 | `ProjectManager.eventBus` | `src/core/events/` |
| `ListenerRunner` | 单个监听器的独立执行器：按 `subject` FIFO 串行，跨 `subject` 并发（默认 4，上限 32），总待处理上限 100 | 内存队列 + 运行统计 `ListenerStats` | `ProjectListeners` |

## 3. 运行流程

### 3.1 定时任务（Tasks）

```mermaid
flowchart LR
  Cron["TaskScheduler（croner）"] --> Engine["TaskEngine（runningTasks 去重 + FIFO 队列）"]
  Manual["手动触发 POST /run"] --> Engine
  Engine -->|"type: agent"| AgentExec["AgentTaskExecutor：建 task 会话 → 渲染 Prompt → 等回合结束 → retain 关闭"]
  Engine -->|"type: ts"| TsExec["TsTaskExecutor：建 TaskContext → 捕获日志 → run() + untilAborted"]
  AgentExec --> Record["写 task_executions + 发布 task.execution.finished"]
  TsExec --> Record
```

- **两类执行器**：
  - **Markdown Agent 任务**（`tasks/*.md`）：YAML frontmatter 定义 `cron`、`timezone`、`runtime` 等，正文支持 `{{ project.* }}`、`{{ vars.* }}`、`{{ task.* }}`、`{{ state }}`、`{{ now.* }}` 渲染。执行时创建 `source: "task"` 会话（挂载 `update_task_state` 工具），结束后以 `retain: true` 关闭保留供只读查看。
  - **TypeScript 任务**（`tasks/*.ts`）：通过 `defineTask(...)` 导出，可在一个文件中导出单个或数组任务。拿到完整 `TaskContext`（含 `ctx.state`、`ctx.mcp`、`ctx.pipelines`、`ctx.notify`），所有级别的 `ctx.logger.*` 经 `TaskLogBuffer` 批量写入 `task_execution_logs`。
- **双层防重叠**：`croner` 开启 `protect: true`，同时 `TaskEngine` 用 `runningTasks` 集合按 `taskKey` 做 single-flight 锁，定时与手动触发撞车时直接跳过并返回 `false`。
- **热重载保留节奏**：`TaskScheduler.reloadTasks` 会对比新旧任务的 `cron` 和 `timezone`，未变化时原地更新定义而不重建定时器；已入队任务通过 `WeakMap` 保留原 handler 引用。

### 3.2 HTTP Hooks

- **路径与方法**：统一挂载在 `/hooks/:projectId/:hookId`（匹配任意 HTTP 方法，便于外部平台 `GET` 握手校验或 `POST` 推送），位于 `/api/v1` 之外，**跳过 Bearer `apiToken` 鉴权**，也不纳入 OpenAPI 文档。
- **原始请求透传**：网关直接把 Web 标准 `Request` 交给 `hook.handle(request, ctx)`，框架不预先读取或解析 body，方便 Hook 对原始字节做 HMAC 验签。
- **超时解耦**：`HookContext.signal` 默认采用独立的 30 秒超时（`AbortSignal.timeout(timeoutMs)`），**不跟随外部客户端断连取消**，避免调用方短超时断开把编排器内部逻辑打断。
- **返回值与错误映射**：返回 `Response` 原样透传（保留中间件写入的 `x-trace-id` / `x-request-id`）；返回 `void` 映射为 `204 No Content`；抛出 `AppError` 按对应状态码返回；未捕获异常统一记 `error` 日志并对外返回 `500 { "error": "internal_error" }`，不向外部暴露内部堆栈。

### 3.3 领域事件总线（EventBus）与 Listeners

```mermaid
flowchart LR
  SE["SessionEvents"] -->|"session.created / changed / ended / turn.finished"| Bus["MemoryEventBus"]
  PE["PipelineEngine"] -->|"pipeline.run.changed / node.finished / cleanup.failed"| Bus
  TE["TaskEngine"] -->|"task.execution.finished"| Bus
  Ctx["ctx.events.publish"] -->|"x.*"| Bus
  Bus --> SSE["项目事件流（/projects/{projectId}/events）"]
  Bus --> ProjL["项目 Listeners（projects/<id>/listeners/）"]
  Bus --> GlobL["全局 Listeners（projects/.listeners/）"]
```

- **两层过滤**：先由 `EventBus` 按 `where`（支持 `pipelineId`、`runId`、`nodeId`、`status`、`action`、`source`、`taskId`）快速过滤（事件不含对应字段或自定义 `x.*` 事件直接判为不匹配），再进入监听器的同步 `filter(event)` 断言。
- **状态事件合并与限流**：`session.changed` 和 `pipeline.run.changed` 属于状态事件（`STATE_EVENT_TYPES`），当同一 `subject` 在某个监听器队列中已有待处理事件时，新事件会原地覆盖旧事件而不增加积压；普通事件积压达到 `MAX_PENDING = 100` 时丢弃并累加 `stats.dropped`。
- **防死循环（递归深度熔断）**：由监听器触发的新会话、新流水线或自定义 `x.*` 事件会自动携带 `cause: { listenerId, eventId, depth }`。每经过一层监听器 `depth + 1`，当事件到达时 `cause.depth >= 3`（`MAX_LISTENER_DEPTH`）即跳过并累加 `stats.skipped`。
- **项目级与全局级监听器**：
  - 项目级（`projects/<id>/listeners/*.ts`）：只收本项目事件，使用本项目的 `ProjectContext`，支持热重载。
  - 全局级（`projects/.listeners/*.ts`）：挂载在 `_global_` 上，订阅范围 `*`（覆盖全部项目），使用全局通知配置；启动最早、关闭最晚，以便观察其他项目的启停事件，不支持 API 热重载。

## 4. 关键约束

1. **核心引擎只发布、不订阅 `EventBus`**：防止异步事件丢失或回环破坏状态机确定性，类型系统层面已通过 `EventPublisher` 强制限制。
2. **任务失败不提交部分状态**：`ctx.state` 或 `update_task_state` 在执行过程中产生的修改，若执行失败/异常/超时会回滚到 `stateBefore`。
3. **监听器完全故障隔离**：单个监听器的 `filter` 或 `handle` 抛错、超时或队列溢出，只影响自身统计（`stats.failed` / `stats.dropped`），绝不阻塞事件发布者或其他监听器。
4. **热重载保持监听器顺序**：`ProjectListeners.load()` 对相同 `id` 的监听器复用原 `ListenerRunner`，正在执行的事件和同一 subject 的排队顺序不会被打乱。

## 5. 并发、失败与恢复

- **任务日志熔断**：`TaskLogBuffer` 每积累 256 条异步批量刷盘（单批最多 1024 条）；连续写库失败 4 次后熔断丢弃本次剩余日志，避免拖慢或卡死任务结束。
- **监听器超时与追踪**：每个事件独立带 `AbortSignal.timeout(timeoutMs)`（默认 30 秒）并通过 `untilAborted` 强制中断；OTel 上以新根 `CONSUMER` span 记录并通过 `linksTo(event.traceparent)` 关联上游链路。
- **停服排空**：`ProjectRuntime.stop()` 依次等待 `pipelines`、`tasks`（默认最多 10 秒）、`turns` 结束，最后在 `finally` 里等待 `listeners.stop()`（最多 10 秒，超时后丢弃未开始的待处理队列）并排空 `NotificationOutbox`。

## 6. 已知限制与历史资料

- **已知限制**：
  - `EventBus` 为纯内存最多一次投递，进程重启会丢失尚未消费的监听器队列；项目事件流缓冲满（默认 256）时会主动断开连接由客户端重连。
  - `AgentTaskExecutor` 当前未把 `timeoutMs` 信号直接透传去中断底层 Agent 回合，超时仅在回合返回后将本次执行记为 `failed`。
  - `TaskEngine` 目前只向 `task_executions.status` 写入 `success` 或 `failed`（schema 中的 `skipped_overlapping` 和 `timeout` 尚未单独落库）。
  - `projects/.listeners/*.ts` 改动后需重启服务生效。
- **相关设计**：[Design 01](../designs/01-task-and-action/README.md) · [Design 15](../designs/15-project-hooks/README.md) · [Design 19](../designs/19-event-bus-and-listeners/README.md)
- **相关决策**：[ADR-0001](../designs/adrs/ADR-0001-explicit-callbacks-over-internal-event-bus.md) · [ADR-0003](../designs/adrs/ADR-0003-explicit-origin-and-project-context.md)
