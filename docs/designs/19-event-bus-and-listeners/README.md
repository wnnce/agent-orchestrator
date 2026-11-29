# Design 19: 领域事件总线与 Listeners

| Field             | Value                                                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | Accepted                                                                                                                                                                                                     |
| **Target Module** | `src/events/`（新增 `bus.ts`）、`src/listeners/`（新增）、`src/session/`、`src/pipeline/`、`src/task/`、`src/context/`、`src/domain/origin.ts`、`src/project/`、`src/gateway/routes/`、`src/main.ts`、`web/` |
| **Date**          | 2026-11-28                                                                                                                                                                                                   |

---

## 1. 背景与动机

### 1.1 问题

项目代码看不到系统里发生了什么，只能在自己执行的那一刻做事：

- **通知只能顺带发。** 想在关键节点发通知，要么让 Agent 调 `send_notification`（会漏调、多调、格式跑偏），要么在 code 节点里写 `ctx.notify`（`issue-to-pr` 的 `prepare`、`open_pr`、`pr_watch` 各写一套 `ctx.step("notify-...")`），要么为一条通知加一个没有业务意义的 code 节点。Agent 节点结束后（design 出了方案、review 需要人工）没有地方挂通知。
- **内置通知是写死的开关。** `definePipeline({ notifyOn })`（缺省为 `waiting_confirmation`、`failed`、`completed`）和项目的 `notifyOnTurnCompleted` 只能按状态开关，文案固定，拿不到 PR 链接、Issue 类型这类业务字段，也不覆盖 Task。`notifyOnTurnCompleted` 目前没有项目在用。
- **运维告警没有落脚点。** Turn 因 runtime 掉登录失败（`Not logged in`）、定时任务失败、Pipeline 卡在等人确认，这些都应该能告警，现在只能靠人去看。
- **以后的需求同样没有入口。** 按 Pipeline 状态同步 GitHub 标签、统计、出站 webhook、Web 实时刷新、项目间联动，都需要“观察系统变化”的能力。

### 1.2 现状

| 组件                                                          | 现状                                                                                                                                                  |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`EventHub`](../../../src/events/hub.ts)                      | 单个 Session 的事件流：高频 `agent.message.delta` / `command.output`、落库回放、cursor。服务聊天框和飞书/企微流式卡片                                 |
| [`PipelineEventHub`](../../../src/pipeline/hub.ts)            | 78 行的内存 pub/sub，`payload` 无类型。只给 Web 的 Pipeline SSE 用，Web 收到任何事件只做 `invalidateQueries`。声明的 `pipeline.node.updated` 从未发出 |
| `TaskEngine`                                                  | 不发事件                                                                                                                                              |
| `PipelineEngine.notifyStatus` / `SessionTurns.notifyFinished` | 引擎直接依赖 `NotificationOutbox` 发内置通知                                                                                                          |
| `notification.queued` / `notification.sent`                   | 前者只在 `notifyOnTurnCompleted` 时写入 Session 事件日志；后者从未发出。Web 和渠道都忽略 `notification.*`                                             |

### 1.3 思路

缺的不是“更好的通知”，而是**一条系统变更流和订阅它的入口**。通知只是它的第一个消费者。因此：

- 建一个强类型的领域事件总线 `EventBus`，承载离散的状态变化（控制面），与 Session 流式日志（数据面）分开；
- 项目在 `projects/<id>/listeners/*.ts`、全局在 `projects/.listeners/*.ts` 订阅事件，通过 `ProjectContext` 做任何事；
- 引擎不再发任何通知。删除 `notifyOn`、`notifyOnTurnCompleted` 和引擎内的通知代码，不保留兼容层。常见写法由 SDK 里的 Listener 模板提供。

---

## 2. 目标与非目标

### 目标

- `EventBus`（`src/events/bus.ts`）：强类型、进程内、`publish` 同步且不阻塞，由 `src/main.ts` 创建并注入。
- 每类事件只有一个发出点：Session/Turn 事件由 `SessionEvents` 发出，Pipeline 事件由 `PipelineEngine` 的状态转换发出，Task 事件在执行记录写入后发出。
- 项目级与全局 Listeners：`defineListener`、`ListenerContext`、`ListenerOrigin`；声明式订阅条件；按事件主体保序、跨主体并行；有上限、超时、统计。
- 事件起因（`cause`）与传播深度限制，防止 Listener 之间无限连锁。
- 删除 `PipelineEventHub`，Web 的 Pipeline SSE 改为消费 `EventBus`。
- 删除 `notifyOn`、`notifyOnTurnCompleted`、`PipelineEngine.notifyStatus`、`SessionTurns.notifyFinished`、`notification.*` 事件；`SessionTurns` 与 `PipelineEngine` 不再依赖 `NotificationOutbox`。
- `send_notification` 工具和 `ctx.notify` 不变：Agent 和项目代码仍可随时主动发通知。

### 非目标

- **不合并 Session 流式日志。** delta、回放、cursor 留在 `EventHub`（本设计改名为 `SessionStream`，见 4.10），不进 `EventBus`。
- **不用事件驱动引擎编排。** 引擎之间的推进（Turn 结束推进 Pipeline 节点等）继续用构造时注入的显式回调（[Design 18](../18-project-runtime-split/README.md)）。总线只服务旁路响应。
- **不做持久化与至少一次投递。** 事件在内存中派发（at-most-once），重启时未处理完的丢弃。必须执行的动作走 Pipeline 或 Hook。
- **不做热加载。** Listener 改动后重启生效，与 `hooks/`、`tools/` 一致。
- **不做出站 webhook、YAML 通知规则。** 前者以后可作为总线的内置消费者；后者与 Listener 重复，同一件事只留一种写法。

---

## 3. 总体架构

```text
  生产者（状态落库后发布）                                    消费者
  SessionEvents（Session 事件唯一写入点）──┐               ┌──▶ Pipeline SSE（Web 看板）
  PipelineEngine（状态转换）             ──┼──▶ EventBus ──┼──▶ 项目 Listeners  projects/<id>/listeners/
  TaskEngine（执行记录写入后）           ──┤   （控制面）   └──▶ 全局 Listeners  projects/.listeners/
  ctx.events.publish（自定义事件，4.8）  ──┘

  [数据面，不变] SessionEvents ──▶ SessionStream（delta / 回放 / cursor）──▶ 聊天框、飞书、企微
```

两条边界：

1. **控制面 vs 数据面**：`SessionStream` 面向“看一次对话的过程”，每秒几十条；`EventBus` 面向“响应状态变化”，每秒个位数。
2. **编排 vs 响应**：引擎内部推进用显式回调，确定、可测；通知、SSE、项目联动、外部同步订阅总线。

---

## 4. 详细技术设计

### 4.1 事件信封（`src/events/types.ts`）

```ts
export interface EventSubject {
  readonly kind: "session" | "turn" | "pipeline_run" | "task_execution" | "custom";
  readonly id: string;
}

/** 由 Listener 的动作引起的事件带上它：哪个 Listener、处理哪个事件时、第几层。 */
export interface EventCause {
  readonly listenerId: string;
  readonly eventId: string;
  readonly depth: number; // 由 Listener 直接引起为 1
}

export interface DomainEventEnvelope<T extends string, D> {
  readonly id: string; // evt_<uuid>
  readonly type: T;
  readonly at: string; // ISO-8601
  readonly projectId: string;
  readonly subject: EventSubject;
  readonly cause?: EventCause | undefined;
  /** 发布时的 W3C traceparent，消费者的 span 以 link 关联到它。 */
  readonly traceparent?: string | undefined;
  readonly data: D;
}
```

- **`subject`** 是事件所属的实体。排序、合并、去重、在 UI 里跳到实体都按它做，不必每种事件各写一套。
- **`data` 是视图，不是记录。** 只放 Listener 需要的字段，不透出 `PipelineRunRecord`、`EventRecord` 等持久化结构；改 schema 不破坏项目代码。所有字段 `readonly`。

### 4.2 事件目录（`DomainEventMap`）

事件分两类：

- **状态事件**：携带实体当前的完整视图，后一条覆盖前一条。积压时同一主体只保留最新一条。
- **发生事件**：每一条都有独立意义，不合并。

| 事件                      | 类别 | `subject`      | `data`                                                                                                                        | 发出点                                                                               |
| ------------------------- | ---- | -------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `session.created`         | 发生 | session        | `session: SessionView`                                                                                                        | `SessionEvents` 写入 `session.started` 时                                            |
| `session.ended`           | 发生 | session        | `session: SessionView`、`reason: "closed" \| "archived"`、`detail?`                                                           | 写入 `session.closed` / `session.archived` 时                                        |
| `turn.finished`           | 发生 | turn           | `session: SessionView`、`turnId`、`status: "completed" \| "failed" \| "interrupted"`、`error?`、`outputPreview?`（前 500 字） | 写入 `turn.completed` / `turn.failed` / `turn.interrupted` 时                        |
| `pipeline.run.changed`    | 状态 | pipeline_run   | `run: PipelineRunView`、`previousStatus?`                                                                                     | 创建 run 与每次状态转换后（替代 `pipeline.run.created/updated/completed/cancelled`） |
| `pipeline.node.finished`  | 发生 | pipeline_run   | `run: PipelineRunView`、`nodeId`、`nodeRunId`、`action`、`summary?`、`data?`、`metadata?`                                     | 写入节点动作记录后（替代 `pipeline.action.recorded`）                                |
| `task.execution.finished` | 发生 | task_execution | `taskId`、`taskName`、`executionId`、`status: "success" \| "failed"`、`durationMs`、`error?`、`sessionId?`                    | `TaskEngine` 写入执行记录后                                                          |

```ts
export interface SessionView {
  readonly sessionId: string;
  readonly title?: string;
  readonly source: string; // api / dispatch / pipeline / task / feishu / ...
  readonly owner?: SessionOwner;
  readonly runtime?: string;
}

export interface PipelineRunView {
  readonly runId: string;
  readonly pipelineId: string;
  readonly pipelineName: string;
  readonly title: string;
  readonly status: PipelineRunStatus;
  readonly currentNodeId: string;
  readonly statusSummary?: string;
  readonly externalKey?: string;
  readonly externalUrl?: string;
  readonly createdBy: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly metadata: Readonly<Record<string, unknown>>;
}
```

命名刻意与 `SessionStream` 里的事件区分（`turn.finished` 而不是 `turn.completed`），避免同名的两套事件。结果差异用 `status` 字段表达，不拆成多种事件类型，订阅条件也因此简单。`turn.started`、`task.execution.started` 等暂不提供，有需求再加。

### 4.3 `EventBus`（`src/events/bus.ts`）

```ts
export type EventWhere = Readonly<
  Partial<
    Record<"pipelineId" | "status" | "source" | "taskId" | "nodeId", string | readonly string[]>
  >
>;

export interface Subscription<T extends DomainEventType = DomainEventType> {
  /** 一个项目；`"*"` 为所有项目（全局 Listener、调试用）。 */
  readonly projectId: string | "*";
  readonly types: readonly T[];
  readonly where?: EventWhere | undefined;
}

export interface EventBus {
  /** 同步、只做内存操作：补齐 id / at / traceparent，找到匹配的订阅者并调用，然后返回。 */
  publish<T extends DomainEventType>(event: NewDomainEvent<T>): DomainEvent<T>;
  subscribe<T extends DomainEventType>(
    subscription: Subscription<T>,
    handler: (event: DomainEvent<T>) => void,
  ): Unsubscribe;
  /** SSE 用。缓冲区有上限，状态事件按主体合并；仍溢出时结束迭代，由客户端重连。 */
  stream<T extends DomainEventType>(
    subscription: Subscription<T>,
    options: { readonly signal: AbortSignal; readonly bufferSize?: number },
  ): AsyncIterable<DomainEvent<T>>;
}

/** 生产者只依赖这一项。 */
export type EventPublisher = Pick<EventBus, "publish">;
```

`MemoryEventBus` 要点：

1. **索引**：订阅表按 `projectId → type` 建两级索引，`"*"` 单独一张表。发布时只看本项目和通配两组，不遍历其他项目。
2. **`where` 只做等值 / 包含判断**，在索引命中之后执行，代价是几次属性比较。`where` 的键对应各事件 `data` 上的固定字段（`pipelineId` 取 `run.pipelineId`、`status` 取各事件的状态字段，以此类推），映射写在 `bus.ts` 一处。
3. **订阅者必须立刻返回**。`handler` 只负责入队（Listener 的队列、SSE 的缓冲区），不做 I/O。同步抛出的异常被捕获并记 `warn`，不影响其他订阅者和生产者。
4. **不复制事件**：所有订阅者拿到同一个只读对象。
5. **依赖必填**：`EventBus` 由 `ProjectManager` 创建并持有（与原来的 `PipelineEventHub` 一样，全进程一个），传给每个 `ProjectRuntime`，是 `ProjectRuntimeDeps` 的必填项；Gateway 通过 `projects.eventBus` 拿到它；测试显式传入 `new MemoryEventBus()`。生产者依赖 `EventPublisher`。

### 4.4 发出点

#### Session 与 Turn：`SessionEvents`

`SessionEvents` 是所有 Session 事件的唯一写入点（[`src/session/events.ts`](../../../src/session/events.ts)）。在它写入（并发布到 `SessionStream`）之后，按 4.2 的映射把 `session.started`、`session.closed`、`session.archived`、`turn.completed/failed/interrupted` 这几种映射为领域事件发到 `EventBus`。`SessionLifecycle` 和 `SessionTurns` 不新增任何发布代码。

为此 `emit` 的第一个参数从 `SessionRef` 改为 `SessionRoute`（调用方本来就传 `entity.toRoute()` 或 Store 里取出的 route），以便组装 `SessionView` 和读取 `metadata.cause`。

#### Pipeline：`PipelineEngine`

现在 `PipelineEngine.publish` 在三处调用：`startRun` 之后、`transition` 写入动作记录后、每次转换后。改为：

- 动作记录写入后 → `pipeline.node.finished`；
- `startRun` 与每次转换后 → `pipeline.run.changed`（带 `previousStatus`）。

`runEventType` 与 `PipelineStreamEvent` 删除。

#### Task：`TaskEngine`

在两处 `recordTaskExecution` 之后（成功/失败、执行器抛错）发 `task.execution.finished`。

### 4.5 Listener SDK（`src/listeners/sdk.ts`）

```ts
export interface ListenerContext extends ProjectContext {
  readonly origin: ListenerOrigin;
  readonly listener: { readonly id: string; readonly name: string };
}

export interface ListenerSpec<T extends DomainEventType> {
  /** 项目内唯一；省略时取文件名。 */
  readonly id?: string | undefined;
  readonly name: string;
  readonly description?: string | undefined;
  readonly on: T | readonly [T, ...T[]];
  /** 声明式条件，可被总线索引，也会在列表接口里展示。 */
  readonly where?: EventWhere | undefined;
  /** 声明式条件表达不了时才用；只对已命中的事件调用，必须是同步的纯判断。 */
  readonly filter?: ((event: DomainEvent<T>) => boolean) | undefined;
  /** 同时处理的不同主体数，默认 4。同一主体的事件总是按顺序处理。 */
  readonly concurrency?: number | undefined;
  /** 单次处理超时，默认 30_000ms。 */
  readonly timeoutMs?: number | undefined;
  readonly handle: (event: DomainEvent<T>, ctx: ListenerContext) => Promise<void> | void;
}

export function defineListener<const T extends DomainEventType>(
  spec: ListenerSpec<T>,
): DefinedListener<T>;
```

`handle` 的 `event` 按 `on` 收窄为对应的联合类型。示例：

```ts
// projects/<id>/listeners/alerts.ts
export default defineListener({
  name: "失败与待确认提醒",
  on: ["pipeline.run.changed", "turn.finished", "task.execution.finished"],
  where: { status: ["failed", "waiting_confirmation"] },
  async handle(event, ctx) {
    await ctx.notify({ title: titleOf(event), text: describe(event), level: "warn" });
  },
});
```

#### `ListenerContext` 的能力

`ListenerContext` 就是 `ProjectContext` 加上 `listener`，与 Hook、Task、Pipeline 代码节点拿到的是同一套能力：

| 能力                                         | 用途                                                            |
| -------------------------------------------- | --------------------------------------------------------------- |
| `ctx.project`（`id`、`dir`、`env`、`vars`）  | 读项目配置，例如用 `env.GITHUB_TOKEN` 直接 `fetch` 外部 API     |
| `ctx.notify`                                 | 按项目通知配置发送，来源记为该 Listener                         |
| `ctx.sessions.start`                         | 开一个 Agent 会话，可指定 runtime 与模型                        |
| `ctx.pipelines.start / find / list / signal` | 启动 Pipeline、按 `externalKey` 查找、唤醒 `waitUntil` 中的节点 |
| `ctx.mcp.call / list`                        | 调用项目的 MCP 工具                                             |
| `ctx.artifacts.create`                       | 产物归属到这次处理                                              |
| `ctx.render`                                 | 用与 Agent 提示词相同的变量渲染模板                             |
| `ctx.logger`、`ctx.signal`                   | 带 Listener 与事件字段的日志；超时或停机时中断                  |
| `ctx.events.publish`                         | 发布自定义事件（4.8）                                           |

约束：

- `ctx.signal` 默认 30 秒超时。Listener 只做发通知、调接口、启动东西这类短动作，长时间的工作交给 `sessions.start` / `pipelines.start`。
- 全局 Listener 拿到的是 `_global_` 项目的上下文：通知走全局配置；`sessions.start` 开的是只读全局会话；`pipelines.*` 会报错。v1 不提供在全局 Listener 中操作某个具体项目的能力。
- 没有 Task 的 `state`、代码节点的 `step` / `waitUntil`，它们属于特定的执行过程。
- `ProjectContext` 上没有的操作（向已有会话追加 turn、批准 / 驳回 / 取消 run）Listener 也没有；有需要时加到 `ProjectContext`，让所有上下文都能用。

#### 模板（`src/listeners/presets.ts`）

取代原来的开关，项目一行代码即可得到等价行为：

```ts
// projects/<id>/listeners/pipeline-alerts.ts
export default pipelineStatusAlerts({ statuses: ["failed", "waiting_confirmation", "completed"] });

// projects/<id>/listeners/turn-alerts.ts
export default turnFailureAlerts();
```

模板只是返回 `DefinedListener` 的函数，引擎里没有任何开关。v1 只提供这两个。

#### 加载（`src/listeners/loader.ts`）

与 [`src/hooks/loader.ts`](../../../src/hooks/loader.ts) 同一套规则：扫描目录下的 `.ts`，跳过 `_` 开头、`.test.ts`、`.spec.ts`、`.d.ts`；校验 brand 与 zod schema（`name` 非空、`on` 为合法事件类型、`id` 符合 `HOOK_ID_RE` 同款规则、`where` 键合法）；单个文件出错记日志并跳过，不阻塞项目启动。

| 位置                           | 订阅范围                     | 上下文                                      |
| ------------------------------ | ---------------------------- | ------------------------------------------- |
| `projects/<id>/listeners/*.ts` | 本项目（`projectId: <id>`）  | 本项目的 `ProjectContext`                   |
| `projects/.listeners/*.ts`     | 所有项目（`projectId: "*"`） | `_global_` 项目的上下文：通知走全局通知配置 |

全局 Listener 与已有的 `projects/.skills` 是同一种约定，适合跨项目的运维告警。

### 4.6 派发（`src/listeners/registry.ts`）

`ProjectListeners` 在 `ProjectRuntime.start()` 加载 Listener 并向总线订阅；每个 Listener 一个执行器：

1. **按主体保序、跨主体并行**：内部按 `subject` 分组。同一主体的事件排成 FIFO，前一条处理完才处理下一条；不同主体之间并行，同时处理的主体数不超过 `concurrency`。例如一个通知要 2 秒、20 个不同 run 同时出事件：串行队列要 40 秒，这里约 10 秒，而同一个 run 的“PR 已创建”仍在“已合并”之前发出。
2. **上限与合并**：每个 Listener 最多积压 100 条。新来的状态事件若同主体同类型已有未开始的一条，直接替换；超出上限的发生事件丢弃并记 `warn`、计入 `dropped`。
3. **执行**：每次处理用 `AbortSignal.timeout(timeoutMs)` 构造 `ListenerContext`（`createContext(origin, { signal })`），`untilAborted` 兜底，`finally` 里 `dispose()`。出错或超时只记 `error`、计入 `failed`，继续处理后续事件。
4. **tracing**：每次处理一个 `SpanKind.CONSUMER` span（`listener <id>`），以 `linksTo(event.traceparent)` 关联触发它的 span，不挂在其下，不拉长原链路。`ctx.notify`、`ctx.sessions.start` 等挂在这个 span 下。
5. **统计**：内存计数 `delivered`、`failed`、`dropped`、`skipped`（深度超限），以及最近一次错误与时间，供列表接口展示。

### 4.7 起因与深度（`ListenerOrigin`）

[`src/domain/origin.ts`](../../../src/domain/origin.ts) 新增第五种 `Origin`：

```ts
export interface ListenerOrigin {
  readonly kind: "listener";
  readonly listenerId: string;
  readonly eventId: string;
  readonly depth: number; // = (触发事件的 cause?.depth ?? 0) + 1
}
```

`originRef` → `{ kind: "listener", id: eventId }`；`originLabel` → `listener:<listenerId>`；日志字段与 span 属性带 `listener.id`、`event.id`。

Listener 能做的一切都经过它的 `ListenerContext`，所以起因不需要隐式传递：

- **直接产生的事件**：`ctx.events.publish`（4.8）发布的事件，`cause` 取自 `origin`。`ctx.notify` 不产生事件，Listener 发通知永远不会引起连锁。
- **之后才发生的事件**：`ctx.sessions.start` / `ctx.pipelines.start` 创建实体时，把 `cause` 写进实体已有的 `metadata`（Session 的 `metadata.cause`，PipelineRun 的 `metadata.cause`）。之后这个实体的事件由发出点读出并带上。不改数据库表。
- **深度限制**：`depth > 3` 的事件不派发给任何 Listener，计入 `skipped` 并记 `warn`。不默认屏蔽“自己引起的事件”：“我启动的 Pipeline 完成时通知我”是正常需求。

`ProjectRuntime.createContext` 的 `sessionSourceMetadata` 增加 `case "listener"`，记录 `sourceListenerId`、`sourceEventId`。

### 4.8 自定义事件（`ctx.events.publish`）

[Design 16](../16-project-context-and-tools/README.md) 因“没有订阅方”删除了 `ctx.emit`；有了 Listener，自定义事件有了订阅方：

```ts
interface ProjectContext {
  readonly events: {
    /** 发布本项目的自定义事件，`type` 以 `x.` 开头。 */
    publish(type: `x.${string}`, data: unknown, subject?: { readonly id: string }): void;
  };
}
```

- 典型用法：Hook 收到 GitHub webhook 后只发布 `x.github.issue_ready`，“启动 Pipeline”“发通知”“改标签”各由一个 Listener 处理，Hook 不再知道下游要做什么。
- 自定义事件按项目隔离，`subject.kind` 为 `custom`，`data` 类型为 `unknown`，Listener 用 zod 校验。
- at-most-once 的边界必须写进文档：重启会丢事件，必须执行的动作（如“Issue 就绪就一定开发”）不能只靠自定义事件触发。

### 4.9 Pipeline SSE 与列表接口

- `GET /api/v1/projects/{projectId}/pipeline-events` 改为 `eventBus.stream({ projectId, types: ["pipeline.run.changed", "pipeline.node.finished"], where }, { signal })`，`pipelineId` / `runId` 查询参数映射为 `where` 与流内过滤。SSE `event` 为领域事件类型，`data` 为事件 JSON。Web 的 `PIPELINE_STREAM_EVENT_TYPES` 与类型同步改；三个视图收到事件仍只做 `invalidateQueries`。
- 新增 `GET /api/v1/projects/{projectId}/listeners`（`_global_` 返回全局 Listener），返回 `{ projectId, listeners: [{ id, name, description?, on, where?, stats }] }`；Web Studio 项目概览与 hooks 并列展示。

### 4.10 命名

`src/events/` 下同时有两个“event”会混淆。`EventHub` 只服务单个 Session 的流式日志，改名为 `SessionStream`（`MemoryEventHub` → `MemorySessionStream`），`src/events/` 只放领域事件总线。这是纯重命名，单独提交。

### 4.11 删除内置通知

| 删除                                                          | 位置                                                                                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `notifyOn`、`DEFAULT_NOTIFY_ON`                               | `src/pipeline/{sdk,loader,types}.ts`、`src/gateway/contracts/pipelines.ts`、`web/src/types`、`docs/references/pipeline-sdk.md` |
| `PipelineEngine.notifyStatus` 与 `notifications` 依赖         | `src/pipeline/engine.ts`                                                                                                       |
| `notifyOnTurnCompleted`                                       | `src/domain/{schemas,types}.ts`                                                                                                |
| `SessionTurns.notifyFinished` 与 `notifications` 依赖         | `src/session/turns.ts`                                                                                                         |
| `notification.queued`、`notification.sent`                    | `src/domain/events.ts`、Web 解析器注释、测试 fixture                                                                           |
| `PipelineEventHub`、`pipelineEvents`、`pipeline.node.updated` | `src/pipeline/hub.ts`、`ProjectManager`、`ProjectRuntime`、Web                                                                 |

`NotificationOutbox` 只作为 `ctx.notify` 的实现存在。[Design 18](../18-project-runtime-split/README.md) 中“turn 通知须在 `waitForIdle` 返回前入队”的约束随 turn 通知一起消失。

### 4.12 启停顺序

- `ProjectRuntime.start()`：在现有步骤之后加载并订阅 Listener，使项目启动期间的事件也能被接收。
- `ProjectRuntime.stop()`：清定时器 → `turns.stopAccepting()` → `pipelines.stop()` → `tasks.stop()` → `turns.stop()` → `scheduledJobs.stop()` → **`listeners.stop()`**（取消订阅，限时 10 秒排空已入队的处理）→ `notifications.drain()`。停机时产生的终态事件仍能被处理，Listener 发出的通知能送达。
- `ProjectManager.stop()` 现在并行停所有项目，改为先并行停其他项目、最后停 `_global_`，使全局 Listener 能收到其他项目停机时的事件。

---

## 5. 性能

| 维度       | 设计                                                                             | 量级                                                                                |
| ---------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 事件量     | 只有离散生命周期事件进总线；delta 留在 `SessionStream`                           | 每 turn 1 条，每次节点转换 1–2 条，每次任务 1 条；几十个并发 Session 也是每秒个位数 |
| 发布开销   | 同步、零 I/O；两级索引定位订阅者，`where` 为属性比较，订阅者只入队；不复制事件   | 每次发布微秒级，与 Listener 数量线性相关、与其他项目无关                            |
| 主流程隔离 | Listener 的 `handle` 全部异步执行；通知的网络请求不计入 turn 或节点转换的耗时    | 生产者不等待任何 Listener                                                           |
| 过滤       | 索引与 `where` 在创建上下文之前；`filter` 只对命中事件调用；MCP 连接懒创建       | 不匹配的事件不建上下文、不建 span                                                   |
| 内存       | 每个 Listener 积压上限 100，状态事件按主体合并；SSE 缓冲有上限，溢出断开重连     | 有界                                                                                |
| 慢消费者   | 按主体保序、跨主体并行，`concurrency` 默认 4；超时 30 秒                         | 一个慢 Listener 不影响其他 Listener 和主流程                                        |
| 数据库     | 事件不落库，发布时不反查；仅 Listener 创建实体时在已有 `metadata` 里多写 `cause` | 无新增读写                                                                          |
| tracing    | 每次处理一个以 link 关联的 consumer span                                         | 原链路长度不变                                                                      |

---

## 6. 配置

- `config.yaml`：无变化。
- `project.yaml`：删除 `notifyOnTurnCompleted`。项目 schema 是严格对象，仍写着它的配置会在加载时报错。
- `definePipeline`：删除 `notifyOn`。
- 新增目录约定：

```text
projects/
  .listeners/            # 全局 Listener，订阅所有项目
  .skills/
  <projectId>/
    project.yaml
    hooks/               # 外部 → 项目（入站 HTTP）
    listeners/           # 系统事件 → 项目（本项目事件）
    pipelines/
    tasks/
    tools/
```

迁移：没有声明 `notifyOn` 的 Pipeline 原本默认在 `waiting_confirmation`、`failed`、`completed` 时通知，删除后不再通知。需要原行为的项目加一个 `pipelineStatusAlerts` Listener。本地项目中 `agent-orchestrator`（`notifyOn: ["failed"]`）与 `shortlink`（`["failed", "completed"]`）需要迁移；`projects/example` 随本设计一起加示例。

---

## 7. 实施阶段与测试计划

先建新机制、最后删旧机制，中间不出现没有通知的阶段。每个阶段单独提交，`bun run check`、`bun run build`、`cd web && bun run check` 通过。

1. **`refactor: rename the session event hub to session stream`**：4.10 的纯重命名。
2. **`feat: add a domain event bus`**：`src/events/{types,bus}.ts`；三个发出点；Pipeline SSE 改为消费总线、Web 同步；删除 `PipelineEventHub`、`pipeline.node.updated`。
   - `tests/event-bus.test.ts`：按项目 / 类型 / `where` 匹配；通配订阅；订阅者抛错隔离；`stream` 的取消、缓冲上限与状态事件合并；`traceparent` 捕获。
   - 发出点：`session-execution`、`session-lifecycle`、`pipeline`、`task` 测试断言各状态变化发布了正确的事件与视图，且只发布一次。
   - Gateway：`pipeline-events` 的事件格式与 `pipelineId` / `runId` 过滤。
3. **`feat: load project and global listeners`**：`ListenerOrigin`；`src/listeners/{sdk,loader,registry,presets,index}.ts`；`cause` 写入与读出；列表接口与 OpenAPI 契约；Web 概览展示；`projects/example/listeners/`；`docs/references/listeners.md`。
   - Loader：合法加载、忽略规则、非法 schema / id / brand 跳过、重名处理。
   - Registry：`on` / `where` / `filter` 路由；同主体保序、跨主体并行与 `concurrency` 上限；积压上限、状态事件替换、`dropped` 计数；超时中断与 `dispose`；span link；统计。
   - 起因：Listener 启动的 Session / Pipeline 事件带 `cause`；深度超限不派发并计入 `skipped`；`ctx.notify` 不产生事件。
   - 全局 Listener 收到所有项目的事件；停机顺序为先排空 Listener、再排空通知。
4. **`refactor: replace built-in notifications with listeners`**：4.11 的删除；`projects/example` 用 `pipelineStatusAlerts` 保留原默认行为；更新 `pipeline-sdk.md`。删除 `notifyOn` / `notifyOnTurnCompleted` 相关测试，补充“引擎不再发通知”的断言。
5. **`feat: publish custom project events`**：4.8 的 `ctx.events.publish`。测试：`x.` 前缀校验、按项目隔离、`cause` 传递、Listener 收到并用 zod 校验。
6. **本地项目迁移**（仓库外）：`agent-orchestrator`、`shortlink` 的 `notifyOn` 改为 Listener，同步到容器。

实际验证：在 `agent-dev` 用 `agent-orchestrator` 项目跑一次 `issue-to-pr`，确认失败与待确认提醒、Web 看板实时刷新、列表接口统计；停服务时确认停机期间的事件仍被处理。

---

## 8. 备选方案与取舍

| 方案                                                     | 结论                         | 原因                                                                                                                 |
| -------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 在 `definePipeline` 加 `on` 回调                         | 不做                         | 只覆盖 Pipeline，覆盖不了 Turn、Task 告警；本质是“只订阅一条 Pipeline 的 Listener”，以后需要可在 Listener 上做语法糖 |
| 持久化事件表 + 消费位点（至少一次）                      | 不做                         | 新增表、消费锁、清理策略；而通知的最后一跳 outbox 本身在内存里，事件可靠也不能保证通知可靠                           |
| 在 Store 层（装饰器）统一发布                            | 不做                         | 永不漏发，但很多写入是局部更新，Store 不知道之前的状态，需要额外读取；也让持久化层承担业务语义                       |
| 各生产者在业务代码里分别发布                             | 不做                         | Session 事件已有唯一写入点 `SessionEvents`，在别处再发一遍迟早漏发或重复                                             |
| 把 Session 流式日志也并入总线                            | 不做                         | 高频 delta、回放、cursor 会让总线承担持久化与游标语义，性能与复杂度都不值                                            |
| 每个 Listener 一个串行队列                               | 改为按主体分组               | 慢通知 + 突发事件时整体排队；按主体保序已满足顺序需求                                                                |
| 只用 `filter` 函数订阅                                   | 改为 `where` + 可选 `filter` | 函数无法索引、无法在接口和 UI 里展示                                                                                 |
| 用 AsyncLocalStorage 隐式传递起因                        | 不做                         | Listener 的一切动作都经过带 `ListenerOrigin` 的上下文，显式即可；延迟发生的事件无论如何都要从实体 `metadata` 读      |
| 默认屏蔽 Listener 自己引起的事件                         | 改为深度限制                 | 会误伤“我启动的 Pipeline 完成时通知我”                                                                               |
| 保留 `notifyOn` / `notifyOnTurnCompleted` 作为默认订阅者 | 不做                         | 两种写法并存；模板函数一行即可得到原行为                                                                             |
| 在 `project.yaml` 声明通知规则                           | 不做                         | 与 Listener 重复，表达力有限                                                                                         |

## 9. 实现说明

按第 7 节的 5 个阶段实现（`884b88f`、`8f0c83b`、`57e010c`、`da4a85f` 与本节所在的提交），第 8 节的待确认项都按“做”处理。与上文的出入如下，以实现为准：

| 项                         | 上文                     | 实现                                                                                                                                  |
| -------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `EventBus` 由谁创建        | `main.ts` 创建           | `ProjectManager` 创建并持有（与原 `PipelineEventHub` 相同）；Gateway 经 `projects.eventBus` 取用                                      |
| `session.*` 的 `data`      | `SessionView` 平铺       | 与 `turn.finished` 一致，放在 `data.session` 下                                                                                       |
| `TaskEngine` 的发布依赖    | 必填                     | `TaskEngineOptions.events`，与它可选的 `store` 一致；`ProjectTasks` 总是传入                                                          |
| 全局 Listener 的加载       | 随 `_global_` 运行时启动 | `_global_` 运行时从不 `start()`；`ProjectManager.start()` 在启动其他项目前直接加载 `projects/.listeners/`，`stop()` 最后停 `_global_` |
| 深度限制                   | `depth > 3` 的事件不派发 | 连续最多 3 个 Listener：`cause.depth ≥ 3` 的事件不派发（处理它的 Listener 会是第 4 层）                                               |
| Listener 的注册            | 只从目录加载             | 另有 `ProjectListeners.add(listener)` 与 `toLoadedListener`，`load(dir)` 基于它们；测试直接注册                                       |
| 自定义事件的 `subject`     | 可选                     | 不传时每个事件一个 `evs_<uuid>`；`where` 对自定义事件不适用，只能用 `filter`                                                          |
| Pipeline 的 `notifyOn`     | 删除                     | 删除，并且 loader 拒绝 `definePipeline` 不认识的顶层字段，残留的 `notifyOn` 加载时报错而不是静默失效                                  |
| 工具审计契约的 `ownerKind` | —                        | 改用 `ORIGIN_KINDS`，与领域类型一致                                                                                                   |

后续可做：五个项目模块加载器（pipeline、tools、tasks、hooks、listeners）各有一份相同的文件过滤与导入超时，可以抽成一个共享的加载器。

### 待确认

1. **自定义事件（4.8、阶段 5）**是否进入 v1。它是扩展性的主要来源，也最容易被用来承载“必须执行”的流程。
2. **全局 Listener** 是否进入 v1（阶段 3），还是先只做项目级。
3. **`EventHub` → `SessionStream` 重命名**（阶段 1）是否现在做。
