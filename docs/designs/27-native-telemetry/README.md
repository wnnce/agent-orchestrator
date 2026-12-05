# Design 27: 后端原生可追踪

| 字段 | 值 |
| --- | --- |
| **Status** | `Implemented` |
| **Target Module** | `src/platform/observability/`、`src/platform/http/`（新增）、`src/platform/persistence/`、`src/core/context/`、`src/core/session/`、`src/core/tools/`、`src/features/*`、`src/application/*`、`src/interfaces/*`、`src/orchestrator.ts` |
| **Base Commit** | `725257c051dd266375de3e66e2537030bbfce55a` |
| **Created** | `2026-12-05` |
| **Updated** | `2026-12-05` |
| **Related ADRs** | 无 |

## 1. 背景与思路

[Design 14](../14-opentelemetry-tracing/README.md) 接入了 OpenTelemetry，span 由各模块手动创建。之后加入的扩展、项目记忆、通知 outbox、会话创建里的 LLM 调用都没有补埋点，现在有几类请求的延迟和失败只能从日志里拼：

- 会话创建（路由 LLM、标题 LLM、建会话）没有任何 span，入站消息的 span 里大段时间说不清去向。
- 扩展的 `beforeTurn` / `afterTurn` 是用户代码，慢了、失败了都看不到是哪个扩展。
- 通知异步投递，既没有 span，也关联不回发出它的任务或 Pipeline。
- 飞书出站请求、项目启动时的仓库同步、Agent 安排的定时唤醒都没有追踪；编排器工具一次调用产生两个并列的 span。
- 数据库没有任何 span，看不到查询延迟。

问题不在于 span 难写，而在于**埋点长在每个功能里**：

| 现象 | 位置 |
| --- | --- |
| 调用项目代码的样板（建 span、超时、中止、`dispose`、记错误）每处各写一遍，span 名和属性各不相同 | 7 处 `createContext`：扩展、TS 任务、TS 节点、Hook、Agent 工具、监听器、Pipeline 清理 |
| 跨异步边界手动传 trace，每加一个队列都要重新想父级和 link | `captureTraceContext` / `withTraceContext` / `detached` / `activeTraceparent` / `linksTo` 分布在 6 个文件 |
| 出站 HTTP 各自包 span，大多数也没有超时 | Telegram 有 span 和超时；路由、标题、4 个通知 provider、飞书客户端都没有 |

OTel 官方的自动埋点（http、undici、pg）依赖 Node 的模块加载钩子，在 Bun 上不可靠，不能靠装库解决。

**思路**：把埋点收进少数几个所有功能都必须经过的机制——执行项目代码、跨异步边界、出站 HTTP、数据库、日志。功能代码不直接接触 OTel，新功能只要遵守三条已有或顺延的规则就自动可追踪：

1. 执行项目代码时走 `Execution`，带上 `Origin`（Origin 本来就是必需的）。
2. 排队或持久化的工作带上 `Cause`。
3. 状态变化发领域事件（本来就是规则）。

## 2. 目标与非目标

- **目标**：
  - `features/`、`application/`、扩展、记忆、通知和以后的新功能不 import `@opentelemetry/*`，也不 import 追踪 helper；由架构测试强制。
  - 项目代码的每次执行都有 span，名字和属性由 `Origin` 决定，超时、中止和结果的处理统一。
  - 所有出站 HTTP 经过一个基础客户端 `HttpClient`，自动产生 span，带默认超时；项目代码通过 `ctx.http` 使用同一个客户端。
  - 数据库默认产生两层 span：Store 操作层和 SQL 查询层（含连接池等待）。
  - 异步边界用统一的 `Cause` 表达，通知和定时唤醒的链路不再断开。
  - `warn` / `error` 日志自动成为当前 span 的事件；编排器工具一次调用只有一个 span。
  - 为 metrics 留好扩展点：以后加指标只改测量原语一处。
- **非目标**：
  - 不实现 metrics，不接 OTel Logs。
  - 不追踪运行时内部：Codex、Claude 子进程里的模型调用，Pi 进程内的模型调用，也不向它们传播 `traceparent`。
  - 不覆盖 WebSocket 长连接 SDK 的内部请求（飞书 `WSClient`、企业微信 `WSClient`），它们收到的消息由入站 span 覆盖。
  - 不给项目代码提供自定义 span 的 API。
  - 服务配置的 `tracing.*` 结构不变。

## 3. 设计方案

### 3.1 总览

| 机制 | 位置 | 产生的 span | 取代的写法 |
| --- | --- | --- | --- |
| 测量原语 `measure` / `begin` | `platform/observability` | 所有 span 都经由它创建 | `withSpan` / `startSpan` 等 helper |
| `Execution` | `core/context`，由 `ProjectRuntime.execute` 暴露 | `task <id>`、`hook <id>`、`listener <id>`、`extension <id> <stage>`、`pipeline.node <id>`、`pipeline.cleanup <name>`、`tool <name>` | 7 处 `createContext` 及各自的 span、超时代码 |
| `Cause` | `core/context` | 决定上面 span 的父级或 link | 6 个文件里手动传 trace 的代码 |
| `HttpClient` | `platform/http` | `<operation>` 或 `HTTP <METHOD>`（CLIENT） | 各客户端的 `fetch` 和手写 span |
| `traceStore` / `TracedPool` | `platform/persistence` | `store.<method>`、`<VERB> <table>`、`pg.pool.connect` | 无（新增） |
| `Logger` | `platform/observability` | 当前 span 上的 `log` 事件 | 无（新增） |
| `TurnTrace` | `core/session`（保留） | `invoke_agent`、`execute_tool <name>`、`command` | 改用 `begin` |

改造后一次飞书消息触发的 trace：

```text
inbound feishu                                   (入站 CONSUMER)
├─ store.claimInboundMessage
│  └─ INSERT inbound_messages                    (SQL CLIENT)
├─ router.classify                               (HttpClient CLIENT，路由 LLM)
├─ titles.generate                               (HttpClient CLIENT，标题 LLM)
└─ invoke_agent                                  (回合，排队时的 Cause 是父级)
   ├─ workspace.prepare
   ├─ extension memory beforeTurn                (Execution)
   │  └─ store.agentMemory.loadPool
   ├─ tool send_notification                     (Execution，GenAI execute_tool 属性)
   │  └─ notify.feishu                           (outbox 投递，Cause 是工具调用)
   ├─ execute_tool shell / command               (运行时原生工具和命令)
   └─ extension memory afterTurn
```

### 3.2 测量原语

`platform/observability` 是唯一 import `@opentelemetry/*` 的地方。对外只有：

| API | 用途 |
| --- | --- |
| `measure(op, fn, { cause? })` | 一次调用即一次操作：HTTP 请求、Execution、Store、SQL、出站请求 |
| `begin(op, { cause? })` → `handle` | 生命周期由事件驱动的操作：`invoke_agent`、`execute_tool`、`command`。`handle.end(outcome)`，`handle.context` 供子操作作父级 |
| `captureCause()` → `Cause` | 入队时记下来源 |
| `background(fn)` | 长期循环（回合泵、任务调度、Pipeline 调度、outbox 泵）在根上下文里运行，不继承启动它的请求 |
| `setupTelemetry(config)` → `TelemetryHandle` | 取代 `setupTracing`；现在只注册 TracerProvider |

- **`op` 是描述符**：`{ name, category, kind, attributes }`。`category` 取值固定：`http.server`、`messaging.consume`、`execution`、`agent.turn`、`http.client`、`mcp`、`db.operation`、`db.query`。`name` 只用有限个数的模板（路由模板、tool 名、节点 ID），实例 ID 一律放属性。
- **结果统一**：`ok`、`error`、`timeout`、`aborted`，写进 span 状态和 `outcome` 属性；`error` 时另记 `error.type`（异常类名或 `AppError` 的 code）。中止原因由 `Execution` 区分超时与外部取消。
- **`Cause`**：不透明值，内含进程内的上下文和序列化后的 `traceparent`。规则只有一条——**进程内传递的 Cause 作父级；从存储里读出的只剩 `traceparent`，开新根 span 并 link 过去**。
- 删除的 helper：`withSpan`、`startSpan`、`captureTraceContext`、`withTraceContext`、`detached`、`linksTo`、`activeTraceparent`、`annotateActiveSpan`。`activeTraceIds` 只留给 `Logger` 和网关的 `x-trace-id`。

### 3.3 Execution：执行项目代码的唯一入口

```ts
// ProjectRuntime 上唯一的入口，取代 createContext / ScopedContext
runtime.execute(origin, { timeoutMs, signal, cause, logger, renderScopes }, (ctx) => handler(input, ctx));
```

`execute` 依次完成：按 Origin 开 span → 组合超时与外部信号 → 建 `ProjectContext`（日志字段、审计归属不变）→ 运行 → 记结果 → 释放 MCP 连接等资源。

| Origin | span 名 | 属性 |
| --- | --- | --- |
| `task` | `task <taskId>` | `originSpanAttributes`，即 `task.id`、`task.execution_id` |
| `pipeline` | `pipeline.node <nodeId>` | `pipeline.id`、`pipeline.run_id`、`pipeline.node_id`、`pipeline.node_run_id`，另加 `pipeline.version` |
| `pipeline_cleanup` | `pipeline.cleanup <cleanup>` | `pipeline.cleanup_key` 等 |
| `hook` | `hook <hookId>` | `hook.id`、`hook.delivery_id` |
| `listener` | `listener <listenerId>` | `listener.id`、`event.id`、`event.type` |
| `extension` | `extension <extensionId> <stage>` | `extension.id`、`extension.stage`、`session.id`、`turn.id` |
| `session`（Agent 调用工具） | `tool <name>` | `gen_ai.operation.name: execute_tool`、`gen_ai.tool.name`、`gen_ai.tool.call.id` |

- 所有 span 另带 `project.id`。属性映射集中在 `src/domain/origin.ts` 的 `originSpanAttributes`，新增 Origin 种类时只改这里。
- `PipelineCleanupOrigin` 增加 `cleanup`（清理名）：span 名不能用 `key`，它可以是 `preview:<envId>` 这类动态值。
- 工具调用的 Origin 仍是 `session`，`execute` 接受一个可选的 `operation` 覆盖 span 名和 GenAI 属性；这是唯一的覆盖入口。
- 迁移的 7 个调用点：`core/session/extensions.ts`、`features/tasks/executors/ts.ts`、`features/pipelines/ts-node.ts`、`features/pipelines/settle.ts`、`features/hooks/deliver.ts`、`features/listeners/registry.ts`、`application/agent-tools/agent-tools.ts`。同时删除 `tasks/engine.ts`、`pipelines/engine.ts`、`pipelines/settle.ts`、`listeners/registry.ts`、`tools/registry.ts` 里的 span 和 Hook 对 HTTP span 的补属性。
- 行为保持不变：审计记录（`tool_executions`、任务执行记录）、日志字段、超时错误信息、Agent 任务仍走会话。迁移先做行为不变的抽取，再切换 span。

### 3.4 Cause：异步边界

| 边界 | Cause 的传递 | 结果 |
| --- | --- | --- |
| 回合排队 | 内存（`QueuedTurn`） | `invoke_agent` 是提交者的子 span |
| 任务排队 | 内存；cron 触发没有 Cause | 派发者的子 span；cron 每次是新 trace |
| 监听器 | `EventBus.publish` 自动捕获 | 发布事件的 span 的子 span（Design 14 是新根加 link，这里统一为进程内即父级） |
| 通知 outbox | `queue` 时自动捕获，内存 | 投递是调用 `notify` 的那次执行的子 span |
| Pipeline 节点启动 | `pipeline_node_runs.traceparent`（已有） | 新根 span，link 到创建节点运行的操作 |
| Agent 安排的定时唤醒 | `scheduled_jobs.traceparent`（新增） | 新根 span，link 到安排它的回合 |
| Pipeline 清理 | 不传 | 新根 span |

回合重启后不恢复、outbox 也不落库，所以它们只需要内存里的 Cause。只有跨重启的工作持久化 `traceparent`：它只是指向来源 span 的指针，追踪数据本身只经 OTLP 发往追踪后端，数据库里不存 trace。

### 3.5 HttpClient：所有出站请求的基础客户端

`src/platform/http/` 提供 `HttpClient`，在 `orchestrator.ts` 创建一个实例，经依赖注入交给所有需要出站的对象。

| API | 用途 |
| --- | --- |
| `request(url, init & { operation?, timeoutMs? })` → `Response` | 通用请求，状态码由调用方处理 |
| `json<T>(url, init & { operation?, timeoutMs? })` → `T` | 非 2xx 抛 `HttpError`（带状态码和操作名），否则解析 JSON |
| `fetch` | 与 `fetch` 签名相同，交给接受自定义 fetch 的 SDK（MCP 的 `StreamableHTTPClientTransport`） |

- **span**：CLIENT；名字是调用方给的操作名（`router.classify`、`titles.generate`、`notify.feishu`、`feishu.reply`、`telegram.getUpdates`），没给时是 `HTTP <METHOD>`。属性 `http.request.method`、`server.address`、`server.port`、`http.response.status_code`、`error.type`。
- **不记 URL 路径、查询串和请求头**：Telegram 的 Bot token 在路径里，webhook 地址本身就是凭据。
- **注入 `traceparent`**，下游若支持 W3C Trace Context 就能接上。
- **默认超时 30 秒**，调用方可覆盖（Telegram 长轮询 40 秒），与调用方的 `signal` 组合；超时的结果是 `timeout`。
- **迁移**：路由 LLM、标题 LLM、4 个通知 provider、飞书客户端、Telegram 客户端（删除手写 span），MCP 的 HTTP 传输改用 `http.fetch`。各处的 `fetchFn` 参数删除，测试改为注入带假传输层的 `HttpClient`。
- **项目代码**：`ProjectContext` 增加 `http`，与执行绑定（继承 `ctx.signal`），`example/` 的出站调用改用它。直接用全局 `fetch` 的项目代码仍能运行，只是不被追踪。
- **约束**：架构测试禁止 `src/` 里在 `platform/http` 以外直接调用全局 `fetch`。

### 3.6 数据库 span

| 层 | 实现 | span | 回答的问题 |
| --- | --- | --- | --- |
| 操作层 | `traceStore(store)`：组合根给 `Store` 及子仓库 `pipelines`、`agentMemory` 套 Proxy | `store.<method>`（INTERNAL），如 `store.appendEvent`、`store.pipelines.claimNodeRun` | 哪个业务操作慢，属于哪个回合、任务或节点 |
| 查询层 | `TracedPool extends pg.Pool`，覆盖 `query` 与 `connect` | `<VERB> <table>`（CLIENT），如 `SELECT sessions`、`INSERT events`、`BEGIN` | 哪条 SQL 慢、返回多少行 |
| 连接池 | `TracedPool.connect` | `pg.pool.connect`，仅在需要排队等待时产生 | 是否在等连接 |

- **默认开启**，不加配置项。
- **只在已有父 span 时产生**，不开根 span：闲置会话扫描、到期任务扫描等轮询不会每隔几秒产生孤立 span；轮询发现的工作在 `Execution` 或回合里执行，其中的查询自然被覆盖。
- **属性**：`db.system.name: postgresql`、`db.namespace`、`server.address`、`server.port`、`db.operation.name`、`db.collection.name`、`db.query.text`、`db.response.returned_rows`。
- **不泄露数据**：`db.query.text` 是参数化 SQL，值由 Drizzle 单独传递；现有两处 `sql.raw` 只拼常量。连接串只记主机、端口和库名。
- **span 名**取 SQL 的首个动词和首张表，解析不出时只用动词。
- `MemoryStore` 也经过 `traceStore`，测试能断言操作层 span；`close` 不产生 span。
- 数量估计：一个回合主要是每个落库事件一次 `appendEvent`（增量事件不落库），几十个 span 量级；量过大时再加配置只保留操作层。

### 3.7 日志与 span

`Logger` 写 `warn` / `error` 时，如果有活动 span，同时记一个 `log` 事件（级别、消息、`error.type`）。不改 span 状态（记了错误日志不等于这次操作失败），也不带其余字段，避免把业务数据写进 trace。日志行里的 `traceId` / `spanId` 保持不变。

### 3.8 Agent 回合与工具

- `TurnTrace` 保留 GenAI 语义约定（首字延迟、token 用量、模型），改用 `begin`。
- **一次工具调用一个 span**：运行时事件里属于编排器工具的调用（名字在会话的 `SessionTools.specs` 中）不再开 `execute_tool`，由 `Execution` 的 `tool <name>` 承担；运行时原生工具、运行时自己的 MCP 调用和命令仍由 `TurnTrace` 产生。
- `SessionTools.call` 的选项增加可选的 `callId`，适配器有调用 ID 时传入，用于 `gen_ai.tool.call.id`。

### 3.9 Metrics 扩展点

- 所有 span 都经过 `measure` / `begin` → `end`，以后在这里按 `category` 记耗时 histogram、按 `outcome` 计数，调用方不变。指标在原语里直接记录，不从 span 推导，因此不受采样影响。
- 命名和结果取值已在原语里定死，`category` 将来即指标名，`outcome` 即标签。
- `EventBus` 预留一个 telemetry 订阅位，将来从领域事件推导业务指标（回合 token、任务与 Pipeline 成功率），功能代码不需改动。
- `TelemetryHandle` 将来同时持有 MeterProvider；配置将来增加与 `tracing` 同级的 `metrics`。

### 3.10 架构约束

| 模块 | 可以使用 |
| --- | --- |
| `platform/observability` | `@opentelemetry/*` |
| `platform/http`、`platform/persistence`（`traceStore`、`TracedPool`）、`platform/mcp`、`core/context`（`Execution`）、`core/session`（`TurnTrace`、回合泵）、网关中间件、入站服务 | `measure`、`begin`、`captureCause`、`background` |
| 其余模块，包括 `features/*`、`application/*`（入站服务除外） | 只用 `Execution`、`Cause`、`HttpClient`，不 import 测量原语 |

`tests/architecture.test.ts` 增加两条检查：`@opentelemetry/*` 只出现在 `platform/observability`；测量原语只出现在上表允许的模块；`src/` 里全局 `fetch` 只出现在 `platform/http`。

### 3.11 API 变更

- **项目 SDK**：`ProjectContext` 增加 `http`（`HttpClient` 的 `request` / `json` / `fetch`）。其余不变。
- **HTTP API**：无变化，`x-trace-id` 照旧。
- **内部接口**：`ProjectRuntime.createContext` / `ScopedContext` 由 `execute` 取代；`PipelineCleanupOrigin` 增加 `cleanup`；`SessionTools.call` 增加可选 `callId`；`setupTracing` 改名 `setupTelemetry`；各处 `fetchFn` 参数删除。
- **服务配置**：无变化。

### 3.12 数据库变更

- `scheduled_jobs` 增加可空列 `traceparent`（`varchar(55)`），创建定时唤醒时写入，触发时读出作为 Cause。`MemoryStore` 与 `PostgresStore` 同步实现。已有数据为空，触发时开新根 span，不需要回填。

### 3.13 实施步骤

1. `refactor: measure operations through one telemetry primitive`：`measure` / `begin` / `Cause` / `background`、`setupTelemetry`，现有埋点改用它，行为不变；架构测试限制 OTel import。
2. `refactor: run project code through one execution entry`：`Execution` 取代 `createContext`，7 个调用点迁移，span 名和属性按 Origin 统一；扩展和 Hook 由此获得 span。
3. `feat: send every outbound request through one http client`：`HttpClient`、`ctx.http`、默认超时，迁移全部出站调用和 MCP 传输，更新 `example/`；架构测试禁止裸 `fetch`。
4. `feat: trace store operations and sql queries`：`traceStore`、`TracedPool`。
5. `feat: carry the cause of queued and scheduled work`：通知 outbox、监听器、`scheduled_jobs.traceparent` 与迁移。
6. `feat: attach warnings to spans and trace each tool call once`：`Logger` 事件、`TurnTrace` 去重、`callId`。
7. `docs: document native telemetry`：新增 `architecture/observability.md`，更新 `operations.md`、`project-context-and-tools.md`；Design 14 标为 `Superseded`。

## 4. 测试覆盖点

- **测量原语**：未开启 tracing 时 `measure` 正常执行且无 trace ID；结果取值（正常、抛错、超时、外部取消）对应的 span 状态与 `outcome`、`error.type`；进程内 Cause 作父级，存储里读出的 `traceparent` 产生新根和 link，格式错误时忽略。
- **Execution**：每种 Origin 的 span 名和属性；超时与外部取消区分；抛错后资源仍被释放；审计记录与日志字段与迁移前一致；Pipeline 清理用清理名而非 key 命名。
- **Cause**：回合 span 的父级是提交它的请求；监听器是发布事件 span 的子 span；通知投递是 `notify` 所在执行的子 span；定时唤醒重启后触发仍 link 到安排它的回合；cron 任务每次是新 trace。
- **HttpClient**：span 名与属性；URL 路径、查询串、请求头不进入 span；注入 `traceparent`；默认超时与调用方覆盖；`json` 在非 2xx 时抛 `HttpError`；MCP 的 HTTP 请求出现在 `mcp` span 之下。
- **数据库**：Store 方法与子仓库方法都产生 span；SQL span 的名字解析与参数化文本；没有父 span 时不产生；连接池排队时出现 `pg.pool.connect`；事务内的 `BEGIN` / `COMMIT`。
- **日志与工具**：`warn` / `error` 成为 span 事件且不改状态、不带业务字段；编排器工具一次调用只有一个 span，带 `gen_ai.tool.call.id`；原生工具和命令仍有 span。
- **架构测试**：OTel import、测量原语、全局 `fetch` 的使用范围。
- **实测**：在开发环境打开 tracing，确认一次飞书消息、一次 TS 任务、一次 Pipeline 节点在追踪后端呈现上面的结构。

## 5. 实现说明

- **与原提案的差异**：
  - **来源用 `TraceRef` 而不是不透明的 `Cause`**：一个 W3C `traceparent` 字符串就足以让后续工作成为子 span 或 link 回去，而且能放进领域事件和数据库记录。消费方自己选 `parent`（进程内）或 `links`（存储读出）。领域事件原有的 `cause` 字段表示监听器因果链，名字不再复用。函数是 `currentTrace`、`withinTrace`、`background`。
  - **`execute` 只负责 span、超时、外部取消和结果**，是 `core/context` 的函数而不是 `ProjectRuntime.execute`；`project.id` 由调用方传入（`deliverHook` 因此多了 `projectId` 参数）。构建 `ProjectContext` 仍由调用方用 `createContext` 完成：任务引擎的执行 span 同时覆盖不需要上下文的 Agent 任务，各处的上下文选项（日志、模板变量、时区）也不同。
  - **`HttpClient` 是全局共享实例** `httpClient`，各出站方以可选参数 `http` 接受替身（取代原来的 `fetchFn` / `fetch` 注入），没有经依赖注入层层传递。默认传输层在调用时才取全局 `fetch`，替换全局 `fetch` 的旧测试无需改动。`withSignal` 给 `ctx.http` 绑定执行的信号；`fetch` 形式不加默认超时（SDK 自管超时，响应可能是长期 SSE 流）。
  - **出站请求只在 trace 内记录**（与数据库相同），Telegram 长轮询不会每 40 秒产生一个根 span。Telegram 客户端保留自己的超时以区分超时与网络错误，向 `HttpClient` 传 `timeoutMs: 0`。
  - **工作区 span 移入 `WorkspaceManager`**：`workspace.prepare`（真正创建会话或 Pipeline 工作区时）、`workspace.sync_base`、`workspace.script <init|sync>`。项目启动时的仓库同步和脚本因此也有 span；回合不再包一层空的 `workspace.prepare`。
  - **通知投递是一个 `notification.deliver` 操作**，挂在发送者下面，各 provider 的 HTTP 请求在它之下。
  - **定时唤醒是一个 `scheduled_job` 根操作**，link 到安排它的 span，它提交的回合挂在它下面。迁移为 `0014`。
  - **工具调用 ID**：Codex 与 Pi 调用编排器工具时传 `callId`；Claude 与 ACP 经 MCP 调用，拿不到调用 ID，span 上不带 `gen_ai.tool.call.id`。
  - **架构测试**允许 `platform/`、`core/`、`agents/`、`interfaces/`、入站服务与组合根使用测量原语；`features/` 与其余 `application/` 不允许。
- **同步更新的文档**：新增 [architecture/observability.md](../../architecture/observability.md)；更新 [architecture/README.md](../../architecture/README.md)、[docs/README.md](../../README.md)、[guides/operations.md](../../guides/operations.md)、[references/project-context-and-tools.md](../../references/project-context-and-tools.md)（`ctx.http`）、`AGENTS.md`；[Design 14](../14-opentelemetry-tracing/README.md) 标为 `Superseded`；`example/` 的 TS 任务改用 `ctx.http`。
