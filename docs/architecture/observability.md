# 可观测性：追踪、出站 HTTP 与日志

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/platform/observability/`, `src/platform/http/`, `src/core/context/execution.ts`, `src/platform/persistence/traced-store.ts`, `src/platform/persistence/postgres/traced-pool.ts`, `src/core/session/turn-trace.ts` |
| **最后更新** | `2026-12-05`（`Base Commit: 725257c`） |
| **相关文档** | [运维、升级与排障](../guides/operations.md) · [Project Context 与工具](../references/project-context-and-tools.md) · [配置参考](../references/configuration.md) |

> 后端的追踪长在机制上而不是功能里：执行项目代码、跨异步边界、出站 HTTP、数据库和日志这几处统一产生 span，功能代码不直接接触 OpenTelemetry。新功能只要按已有规则带上 `Origin`、在排队时记下来源 trace、状态变化时发领域事件，就自动可追踪。追踪数据经 OTLP/HTTP 发往追踪后端，数据库里不存 trace。

## 1. 职责与边界

- **负责**：所有 span 的创建与结束（结果、错误类型、状态）、trace 在队列与存储间的传递、出站 HTTP 的统一客户端、Store 与 SQL 的 span、日志与 span 的关联。
- **不负责**：指标（尚未实现，见第 6 节的扩展点）、OTel 日志上报、运行时内部（Codex / Claude 子进程、Pi 进程内的模型调用）、WebSocket 长连接 SDK 的内部请求。
- **依赖方向**：`platform/observability/telemetry.ts` 是唯一使用 `@opentelemetry/*` 的模块（另有启动用的 `setup.ts`）。`features/*` 与 `application/*` 只通过 `core/context` 的 `execute`、`currentTrace`、`background` 使用它；入站服务和网关等入口直接使用测量原语。`tests/architecture.test.ts` 检查这些边界，并禁止 `platform/http` 以外直接调用全局 `fetch`。

## 2. 核心概念与状态

| 概念 | 说明 | 存储位置 | 维护方 |
| --- | --- | --- | --- |
| 操作（Operation） | 一个 span：`{ name, category, attributes }`。名字只用有限个数的模板（路由模板、工具名、节点 ID），实例 ID 放属性 | 内存（进行中的 span） | `measure` / `begin` |
| `category` | `http.server`、`http.client`、`messaging.consume`、`execution`、`agent.turn`、`agent.item`、`mcp`、`db.operation`、`db.query`、`internal`；决定 span kind，将来即指标名 | — | `telemetry.ts` |
| 结果（`outcome`） | `ok`、`error`、`timeout`、`aborted`。`error` 与 `timeout` 置 span 为错误并记 `error.type`；被取消不算操作失败 | span 属性 | `settle` |
| `TraceRef` | 一个 W3C `traceparent` 字符串，指向某个 span。可放进队列、事件或数据库记录 | 内存 / `pipeline_node_runs.traceparent` / `scheduled_jobs.traceparent` / 领域事件 | 入队方 |
| 执行（Execution） | 一次项目代码的执行，按 `Origin` 命名的 span，统一超时、外部取消与结果 | 内存 | `core/context/execution.ts` |
| `HttpClient` | 所有出站 HTTP 的客户端，共享实例 `httpClient`；项目代码拿到的是绑定了 `ctx.signal` 的 `ctx.http` | 内存 | `platform/http/client.ts` |

## 3. 运行流程

```mermaid
flowchart TD
  In["入口：HTTP 请求 / 入站消息 / cron / 节点启动"] --> Exec["execute(origin)：task / hook / listener / extension / tool / pipeline.node / pipeline.cleanup"]
  In --> Turn["invoke_agent（TurnTrace）"]
  Exec --> Http["HttpClient：&lt;operation&gt; / HTTP METHOD"]
  Exec --> Store["store.&lt;method&gt;"]
  Turn --> Exec
  Store --> Sql["SELECT sessions / INSERT events / pg.pool.connect"]
  Exec -.TraceRef.-> Queue["队列与存储：回合、任务、通知、事件、节点运行、定时唤醒"]
  Queue -.parent 或 link.-> Exec
```

### 3.1 主流程：一次飞书消息

```text
inbound feishu                                   messaging.consume
├─ store.claimInboundMessage                     db.operation
│  └─ INSERT inbound_messages                    db.query
├─ router.classify                               http.client（路由 LLM）
├─ titles.generate                               http.client（标题 LLM）
└─ invoke_agent codex                            agent.turn（排队时的 TraceRef 是父级）
   ├─ runtime.bind_session
   ├─ turn.prepare_input
   │  └─ extension memory beforeTurn             execution
   ├─ tool send_notification                     execution（GenAI execute_tool 属性）
   │  └─ notification.deliver
   │     └─ notify.feishu                        http.client
   ├─ execute_tool read_file / command           agent.item（运行时原生工具和命令）
   └─ extension memory afterTurn
```

### 3.2 执行：`execute(origin, options, fn)`

| Origin | span 名 | 发起方 |
| --- | --- | --- |
| `task` | `task <taskId>` | `TaskEngine`，覆盖 TS 任务与 Agent 任务 |
| `pipeline` | `pipeline.node <nodeId>` | `PipelineEngine.launchNode` |
| `pipeline_cleanup` | `pipeline.cleanup <清理名>` | `PipelineSettler` |
| `hook` | `hook <hookId>` | `deliverHook`，在 HTTP span 之下 |
| `listener` | `listener <listenerId>` | `ProjectListeners` |
| `extension` | `extension <extensionId> <stage>` | `SessionExtensions` |
| `session` | `tool <name>`（由 `name` 覆盖） | `AgentTools`，带 `gen_ai.tool.name`、`gen_ai.tool.call.id` |

span 名与属性的映射集中在 `src/domain/origin.ts` 的 `originSpanName` / `originSpanAttributes`，所有执行另带 `project.id` 和 `origin.kind`。`execute` 只管 span、超时、外部取消和结果；构建 `ProjectContext` 仍由调用方负责，因为各处需要的日志、模板变量和时区不同。

### 3.3 异步边界

| 边界 | 传递方式 | 结果 |
| --- | --- | --- |
| 回合排队 | 内存 `QueuedTurn.trace` | `invoke_agent` 是提交者的子 span |
| 任务排队 | 内存 `QueuedTask.trace`；cron 触发没有 | 派发者的子 span；cron 每次是新 trace |
| 监听器 | 领域事件的 `traceparent` | 发布事件的 span 的子 span |
| 通知 outbox | 内存 `EnqueuedNotification.trace` | `notification.deliver` 是调用 `notify` 那次执行的子 span |
| Pipeline 节点启动 | `pipeline_node_runs.traceparent` | 新根 span，link 到创建节点运行的操作 |
| Agent 安排的定时唤醒 | `scheduled_jobs.traceparent` | 新根 span `scheduled_job`，link 到安排它的回合；唤醒的回合挂在它下面 |
| Pipeline 清理 | 不传 | 新根 span |

规则只有一条：进程内传过来的 `TraceRef` 作父级（`parent`），从存储读出的、可能跨重启的工作开新根 span 并 link（`links`）。长期循环（回合泵、任务调度、Pipeline 调度、监听器泵、outbox 泵）用 `background` 在根上下文里运行，不继承启动它的那个请求。

## 4. 关键约束

1. **功能代码不接触 OpenTelemetry**：执行项目代码走 `execute`，出站请求走 `HttpClient`，排队时用 `currentTrace()` 记下来源。新增一种 Origin 时只改 `originSpanName` / `originSpanAttributes`。
2. **span 名有限**：实例 ID（会话、运行、执行、投递）只进属性，否则追踪后端的聚合和将来的指标会失控。
3. **不记录敏感内容**：出站 HTTP 只记方法、`server.address`、端口和状态码，不记路径、查询串和请求头（Telegram 的 Bot token 在路径里，webhook 地址本身就是凭据）；SQL 只记参数化文本，值单独传递；命令行、工具参数与输出不进 span，`runtime.item_id` 指向会话事件日志里的完整记录；日志挂到 span 上时只带级别、消息和 `error.type`。
4. **一次调用一个 span**：编排器工具的调用由 `tool <name>` 承担，`TurnTrace` 对本会话的编排器工具名和名为 `orchestrator` 的 MCP 服务（Claude、ACP 经它调用编排器工具）不再开 `execute_tool`。
5. **数据库与出站请求只在 trace 内记录**（`onlyInTrace`）：轮询循环里的查询和 Telegram 长轮询不会每隔几秒产生孤立的根 span；轮询发现的工作在执行或回合里运行，其中的查询自然被覆盖。
6. **SQL 只测一次**：Drizzle 以 Promise 形式调用连接池或事务中的客户端，`pg-pool` 内部以回调形式调用客户端，`TracedPool` 只测量 Promise 形式。

## 5. 并发、失败与恢复

- **并发控制**：span 的父子关系由显式的 `TraceRef` 决定，不依赖排队时隐式继承的上下文；同一会话的多个回合各自挂在自己的提交者下面。
- **失败处理**：上报失败经 OTel `diag` 写入服务日志，不影响业务；停机时尽力导出缓冲的 span，失败只记警告。`execute` 内抛出的错误照常抛给调用方，同时记为 `error`；调用方处理掉的失败（任务返回失败、工具返回错误、清理返回错误信息）通过 `execution.fail()` 记录。
- **重启恢复**：进程内队列里的 `TraceRef` 随进程消失，重启后恢复的工作（Pipeline 节点、定时唤醒）从数据库读出 `traceparent` 并 link 回去。

## 6. 已知限制与历史资料

- **指标**：尚未实现。所有操作都在 `telemetry.ts` 的 `settle` 结束，将来在这里按 `category` 与 `outcome` 记录指标，调用方不变；业务指标（回合 token、任务与 Pipeline 成功率）从领域事件推导。
- **运行时内部与 WebSocket SDK**：不追踪；飞书、企业微信长连接收到的消息由入站 span 覆盖。
- **直接用全局 `fetch` 的项目代码**：照常运行，但不被追踪；应改用 `ctx.http`。
- **相关设计**：[Design 27](../designs/27-native-telemetry/README.md)（取代 [Design 14](../designs/14-opentelemetry-tracing/README.md)）
