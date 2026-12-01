# Design 20: Pipeline 的结束与收尾（finish 与 cleanups）

| Field             | Value                                                                                                                                                                                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Accepted                                                                                                                                                                                                                                                                                    |
| **Target Module** | `src/pipeline/`（`machine.ts`、`engine.ts`、`scheduler.ts`、`sdk.ts`、`loader.ts`、`context.ts`、`ts-node.ts`，新增 `settle.ts`）、`src/persistence/`、`src/domain/origin.ts`、`src/events/`、`src/listeners/presets.ts`、`src/tools/builtin/`、`src/gateway/`、`web/`、`projects/example/` |
| **Date**          | 2026-12-01                                                                                                                                                                                                                                                                                  |

---

## 1. 背景与动机

### 1.1 问题

Pipeline 现在只有一种“正常结束”：一路 `next` 走到最后的 `node.end`。实际用下来有两类需求没有落脚点：

- **节点判断“不用继续了”。** 比如入口的 code 节点拉取工单后发现它不是本流水线要处理的类型，只能 `fail`：运行变成失败，触发失败告警，在列表里像出了故障。别的写法也都是凑合：一路 `next` 透传“跳过”让每个下游节点自己判断（下游若是 Agent 还白开一个会话），或者 `request_confirmation` 让人去点取消。Agent 节点发现问题在主干上已经修好时，同样只能停下来等人取消。
- **节点申请的资源没有地方释放。** 预览环境、锁、临时分支、外部工单状态这类资源，申请它的节点知道要释放，但运行可能在任何节点结束：走完、被取消、将来的提前结束。现在没有“运行结束时一定执行”的钩子，只能在最后加一个 code 节点，而取消和失败都会绕过它。

### 1.2 现状

“结束”相关的逻辑有三个结构性问题，直接加功能会把它们放大：

| 问题                         | 现状                                                                                                                                                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 结束逻辑分散                 | 走到 `node.end` 在 `advance()` 里结束（[`machine.ts`](../../../src/pipeline/machine.ts) `advance`），取消在 `cancel()` 里结束，各自拼 `status`、`finishedAt`、`remove_workspace`。再加一种结束方式就是第三份拷贝。                                |
| 收尾不持久                   | `PipelineEffect` 在状态提交后由当前进程尽力执行一次（[`engine.ts`](../../../src/pipeline/engine.ts) `runEffects`），失败只打 warn，进程恰好此时退出就再也不会执行。删除工作区已经有这个隐患；用户的清理逻辑要调外部系统，更不能放在这里。         |
| 运行没有“结局”，终点是伪节点 | `completed` 区分不了“正常走完”和其他结局。`node.end` 是一个伪节点：进入它时生成一条立即 `completed` 的 node run，唯一的作用是表示结束；loader 要校验“最后一个必须是 end”，状态机要处理“下一个是终点”，prompt 要解释终点，Web 要画一个 Done 节点。 |

另外，运行状态和动作名在 `types.ts`、网关 contract、`list_pipeline_runs` / `pipeline_list_history` 的枚举、Web 类型里各写一份，加一个值要改五处。

### 1.3 思路

不是加两个功能，而是把“运行怎么结束”理顺，finish 和 cleanups 是理顺后自然多出的能力：

- 运行的生命周期拆成**流程阶段**和**收尾阶段**。所有结束方式（走完、提前结束、取消）都经过状态机里唯一的 `endFlow`，记下**结局**（`outcome`），进入 `settling`；
- 收尾阶段是**持久化的工作**，由 scheduler 驱动、重启后继续：倒序执行已登记的清理，删除工作区，再进入最终状态；
- `finish` 是节点（和人）的第五个出口；清理（`ctx.defer`）是 code 节点登记、收尾阶段执行的具名函数；
- 去掉 `node.end`：最后一个节点 `next` 就是正常结束。

不考虑兼容：删除 `node.end`、`terminal`、`remove_workspace` effect，迁移所有调用方和已有数据。

---

## 2. 目标与非目标

### 目标

1. 节点可以直接结束运行：code 节点返回 `finish`，Agent 节点调用 `pipeline_finish`，人在任何未结束的状态下可以“结束”（区别于“取消”）。
2. code 节点可以登记清理函数，运行进入任何结局（走完、提前结束、取消）时都会执行，服务重启不丢，失败可见、可重试。
3. 运行记录自带结局：谁、在哪个节点、以什么方式、为什么结束。
4. 所有结束方式共用一条路径；删除工作区等收尾工作变成持久的。
5. 去掉 `node.end` 伪节点；状态与动作名只有一份定义。

### 非目标

- `await next()` 式的洋葱调用链（见第 8 节）。
- Agent 节点直接登记清理。Agent 的副作用由它前后的 code 节点申请和登记。
- 清理的严格一次执行。清理是**至少一次**，函数要写成幂等的。
- 失败（`failed`）时执行清理。`failed` 可以重试，资源要留给重试用；人决定取消或结束时才清理。
- 并行分支、子流程。

---

## 3. 总体架构

```
                    流程阶段（flow）                                   收尾阶段（settle）

  queued ──▶ running ⇄ waiting                                    ┌─────────────────────────┐
               │  ▲                                               │ settling                │
               ▼  │              endFlow(outcome)                 │  1. 倒序执行清理          │
      waiting_confirmation  ─────────────────────────────────▶   │  2. 删除工作区            │ ──▶ completed
               │  ▲            · 最后一个节点 next → completed     │  3. settled 命令          │ ──▶ cancelled
               ▼  │            · finish（节点/人）  → finished     └─────────────────────────┘
            failed（可重试）    · cancel（人）       → cancelled
```

- **流程阶段**的状态和规则不变：`queued`、`running`、`waiting`、`waiting_confirmation`、`failed`。
- **`endFlow`** 是状态机里唯一结束流程的函数：写 `run.outcome`，收掉当前 node run，状态切到 `settling`，发出 `start_settle` effect。
- **收尾执行器**（`PipelineSettler`，新增 `src/pipeline/settle.ts`）处理 `settling` 的运行。effect 只是“立即开始”的提示；真正的驱动是持久状态：scheduler 定期找 `settling` 的运行和到期的清理重试，启动时恢复。
- **最终状态**由结局决定：`completed` / `finished` → `completed`，`cancelled` → `cancelled`。

---

## 4. 详细技术设计

### 4.1 状态、结局与唯一的定义（`src/pipeline/types.ts`）

```ts
export const PIPELINE_RUN_STATUSES = [
  "queued",
  "running",
  "waiting",
  "waiting_confirmation",
  "failed",
  "settling",
  "completed",
  "cancelled",
] as const;
export type PipelineRunStatus = (typeof PIPELINE_RUN_STATUSES)[number];

/** Flow commands (approve, reject, retry, finish, cancel) apply only while the flow is open. */
export function isFlowOpen(status: PipelineRunStatus): boolean; // 前五个
/** Nothing will change any more. */
export function isFinal(status: PipelineRunStatus): boolean; // completed、cancelled

export const PIPELINE_OUTCOME_KINDS = ["completed", "finished", "cancelled"] as const;

export interface PipelineRunOutcome {
  readonly kind: (typeof PIPELINE_OUTCOME_KINDS)[number];
  /** The node the flow ended at. */
  readonly nodeId: string;
  readonly action: PipelineActionName;
  readonly actorType: PipelineActorType;
  readonly actorId?: string | undefined;
  readonly summary: string;
  readonly reason?: string | undefined;
  readonly at: string;
}

export interface PipelineRunRecord {
  // ...
  /** Set when the flow ends; absent while it is open. */
  readonly outcome?: PipelineRunOutcome | undefined;
}
```

- `isActivePipelineRunStatus` 删除，调用方改用 `isFlowOpen` / `isFinal`（统计里的“活跃运行”= 非 final）。
- 动作名同样导出 `PIPELINE_ACTION_NAMES` 常量数组。网关 contract、`list_pipeline_runs` 的 `status`、`pipeline_list_history` 的 `action` 都用 `z.enum(PIPELINE_RUN_STATUSES)` / `z.enum(PIPELINE_ACTION_NAMES)`，不再各写一份。Web 是独立的包，它的类型手工同步，这是唯一的副本。
- 新增动作：`pipeline_finish`（节点）、`human_finish`（人）、`system_settled`（收尾完成）。

### 4.2 状态机（`src/pipeline/machine.ts`）

#### `endFlow`

```ts
function endFlow(
  state: PipelineMachineState,
  outcome: Omit<PipelineRunOutcome, "nodeId" | "at">,
  context: PipelineActionContextPayload,
  env: PipelineMachineEnv,
): PipelineTransition;
```

- `runPatch`：`status: "settling"`、`outcome`、`statusSummary: outcome.summary`、`latestNodeOutputs`（当前节点的输出）。`activeNodeRunId` 保留，指向结束时的 node run。
- `nodeRunPatch`：node run 还没结束时收掉它，`finalAction: outcome.action`；结局是 `cancelled` 时 node run 记 `cancelled`，否则 `completed`。已经 `failed` 的 node run 不动。
- `record`：一条 `outcome.action` 记录，`toStatus: "settling"`，`result: { outcome: outcome.kind }`。
- `effects`：node run 正在执行时先 `stop_node`；有会话时 `archive_session`；最后 `start_settle`。

所有结束方式都调它：

| 来源                                       | 前置条件                                | `outcome.kind` | `action`                          |
| ------------------------------------------ | --------------------------------------- | -------------- | --------------------------------- |
| 最后一个节点 `next`（Agent、code、人批准） | 原有规则；`gate: "manual"` 仍先等人批准 | `completed`    | `pipeline_next` / `human_approve` |
| 节点 `finish`（code 结果、Agent 工具）     | 节点 `allowFinish`；不受 `gate` 影响    | `finished`     | `pipeline_finish`                 |
| 人结束（`finish` 命令）                    | `isFlowOpen(run.status)`                | `finished`     | `human_finish`                    |
| 人取消（`cancel` 命令）                    | `isFlowOpen(run.status)`                | `cancelled`    | `human_cancel`                    |

`advance()` 不再处理“进入终点”：当前节点是最后一个时直接 `endFlow`。`cancel()` 只剩构造 outcome。`remove_workspace` effect 删除。

#### 新命令

```ts
| { readonly kind: "finish"; readonly summary: string; readonly reason?: string; readonly actorId?: string }
| { readonly kind: "settled"; readonly cleanups: { readonly done: number; readonly failed: number } }
```

- `finish`：人发起，规则同 `cancel`，结局不同。“结束”表示事情已经有了结论，“取消”表示放弃。
- `settled`：收尾执行器发出，要求 `status === "settling"`。`runPatch`：最终状态、`finishedAt`、`statusSummary`（结局的 summary，不写清理失败数，见第 10 节）；记一条 `system_settled`（`toStatus` 为最终状态，`result` 为清理计数）。
- 流程命令（`approve`、`reject`、`retry`、`finish`、`cancel`、`ts_result`、`register_decision` 等）在 `settling` 和最终状态下一律拒绝（`PipelineConflictError`）。

#### 节点的 `finish`

- TS 结果新增一种：

  ```ts
  | {
      readonly action: "finish";
      readonly summary: string;
      readonly reason?: string | undefined;
      readonly content?: string | undefined;
      readonly metadata?: Record<string, unknown> | undefined;
    }
  ```

- `PipelineFlowActionName` 增加 `pipeline_finish`；`validateFlowAction` 检查 `node.allowFinish`，不允许时抛 `PipelineValidationError`（Agent 可以自行改正；code 节点按现有规则转成节点失败）。
- 节点的五个出口：

  | 动作                   | 含义                                       |
  | ---------------------- | ------------------------------------------ |
  | `next`                 | 交给下一个节点；最后一个节点上就是正常结束 |
  | `prev`                 | 退回上游返工                               |
  | `request_confirmation` | 暂停，等人决定                             |
  | `fail`                 | 出错暂停，可以重试                         |
  | `finish`               | 条件不满足或已无必要，直接结束运行         |

### 4.3 收尾执行器（`src/pipeline/settle.ts`）

```ts
export class PipelineSettler {
  /** Settles a run now; safe to call repeatedly and concurrently for the same run. */
  settle(runId: string): Promise<void>;
  /** Runs in `settling` and cleanups whose retry is due. */
  pollDue(asOf: Date): Promise<number>;
}
```

一次 `settle(runId)`：

1. 同一运行在进程内单飞（`Map<runId, Promise>`）。读运行，不是 `settling` 就返回。
2. 取该运行 `pending` 且到期（`nextAttemptAt` 为空或已过）的清理，按登记顺序**倒序**逐个执行（见 4.5）。成功记 `done`；失败 `attempts + 1`，未到上限就按退避写 `nextAttemptAt` 继续下一个，到上限记 `failed` 并发出 `pipeline.cleanup.failed`。
3. 还有 `pending`（等重试）就结束这一轮，等 scheduler 到期再来。
4. 没有 `pending` 了：删除工作区（`workspaces.removePipelineWorkspace`，失败打 warn，`workspaceStatus` 保持 `active` 留给人处理，不挡住运行进入最终状态）。
5. 发 `settled` 命令，带上 `done` / `failed` 计数。

驱动：

- `start_settle` effect 让引擎立即 `settle(runId)`（后台，不阻塞转换）。
- `PipelineScheduler` 的定时轮询同时调用 `settler.pollDue`，闹钟取“最早的节点轮询”和“最早的清理重试”中较早的一个。
- `PipelineEngine.start()` 恢复 `running` node run 之后，对所有 `settling` 的运行调用 `settle`。
- 引擎停止时等待进行中的清理结束（受各自 `timeoutMs` 限制）。

### 4.4 清理的 SDK（`src/pipeline/sdk.ts`）

```ts
export interface CleanupSpec<I extends PipelineInputSchema | undefined> {
  readonly input?: I;
  /** Per attempt. Default 60s. */
  readonly timeoutMs?: number;
  /** Attempts before the cleanup is marked failed. Default 3. */
  readonly maxAttempts?: number;
  run(ctx: CleanupContext, data: InferInput<I>): Promise<void>;
}

export function defineCleanup<I>(spec: CleanupSpec<I>): CleanupSpec<I>;

definePipeline({
  id: "preview",
  name: "Preview",
  cleanups: { deletePreview }, // 名字 → 清理函数，持久化时只存名字
  nodes: [/* ... */],
});
```

`NodeContext` 新增：

```ts
/**
 * Registers a cleanup to run once the flow ends (completed, finished or cancelled), last
 * registered first. Registering the same key again replaces its data and keeps its place.
 */
defer<I>(cleanup: CleanupSpec<I>, data: InferInput<I>, options?: { key?: string }): Promise<void>;
/** Withdraws a registration, e.g. after a later node released the resource itself. */
undefer(key: string): Promise<void>;
```

- `cleanup` 传的是对象本身，类型由它的 `input` 推出；引擎在 pipeline 的 `cleanups` 里按**对象身份**找到名字，找不到就抛错（没注册的清理是写错了，当场失败）。
- `key` 默认是清理的名字，即每次运行每种清理一条；同一种资源有多个时传显式 `key`（如 `preview:${envId}`）。
- `data` 用清理的 `input` 校验后存储。
- 只有 code 节点的 `NodeContext` 有 `defer` / `undefer`；`CleanupContext` 没有。
- loader 校验 `cleanups` 的值都是 `defineCleanup` 的结果、名字合法。清理函数和 handler 一样从**当前定义**读取，不进拓扑快照；运行收尾时清理名已经不存在，该清理按失败处理（错误写明“cleanup X is not defined”）。

`CleanupContext`：

```ts
export interface CleanupContext extends ProjectContext {
  readonly origin: PipelineCleanupOrigin;
  readonly run: {
    readonly id: string;
    readonly pipelineId: string;
    readonly title: string;
    readonly externalKey?: string;
    readonly metadata: Readonly<Record<string, unknown>>;
  };
  readonly outcome: PipelineRunOutcome;
  /** The run's workspace; it is removed only after every cleanup. */
  readonly workspace: string | undefined;
  readonly key: string;
  readonly attempt: number;
}
```

`src/domain/origin.ts` 新增一种来源：

```ts
export interface PipelineCleanupOrigin {
  readonly kind: "pipeline_cleanup";
  readonly pipelineId: string;
  readonly runId: string;
  readonly key: string;
}
```

`originRef` 为 `{ kind: "pipeline_cleanup", id: `${runId}:${key}` }`，`originLabel` 为 `pipeline:${runId}`（它启动的会话、运行仍归在这次运行名下），日志字段与 span 属性带 `pipeline.run_id` 和 `pipeline.cleanup_key`。清理的日志写进它自己的执行记录（4.5），不混进 node run 的日志。

### 4.5 存储（`src/persistence/`）

新表 `pipeline_run_cleanups`：

| 列                                        | 说明                                                      |
| ----------------------------------------- | --------------------------------------------------------- |
| `id`                                      | 自增主键                                                  |
| `run_id`、`project_id`                    |                                                           |
| `key`                                     | `(run_id, key)` 唯一                                      |
| `cleanup_name`                            | pipeline `cleanups` 里的名字                              |
| `data`                                    | jsonb，已校验                                             |
| `sequence`                                | 首次登记的顺序；重复登记不变，执行时倒序                  |
| `registered_by`                           | 登记它的 node run                                         |
| `status`                                  | `pending` / `done` / `failed`                             |
| `attempts`                                | 已尝试次数                                                |
| `next_attempt_at`                         | 下次重试时间，空表示立即                                  |
| `last_error`                              |                                                           |
| `logs`                                    | jsonb，最近一次尝试的日志（条数上限同 node run 日志缓冲） |
| `created_at`、`updated_at`、`finished_at` |                                                           |

索引：`(run_id, sequence)`；`(project_id, status, next_attempt_at)` 供到期查询。

- `undefer` 直接删除该行。
- 登记不经过状态机（不改流程，也不该和流程转换争运行的 `stateVersion`），和 `ctx.step` 写进度一样直接写存储；只允许在运行 `isFlowOpen` 时登记，否则抛错。
- `pipeline_runs` 新增 `outcome` 列（jsonb，可空）。
- `Store` 新增：`upsertCleanup`、`deleteCleanup`、`listCleanups(runId)`、`listDueCleanups(projectId, asOf)`、`updateCleanup`、`listRunsByStatus(projectId, statuses)`。`MemoryStore` 与 `PostgresStore` 都实现。

### 4.6 去掉 `node.end`

- SDK 删除 `node.end` 和 `TerminalNodeSpec`；`PipelineNodeConfig` / `PipelineNodeSnapshot` 删除 `terminal`，执行器类型删除 `"terminal"`。
- loader：最后一个节点可以是 agent、code、human 任意一种；删除“最后必须是 end”和“非最后不能是 terminal”的校验。
- 最后一个节点的 `pipeline_next` 不带 `data` 参数，描述写明“这是最后一个节点，调用即结束运行”；`buildAgentNodePrompt` 对最后一个节点同样说明。`gate: "manual"` 的最后一个节点照常先停下等人批准，批准即结束。
- Web 的拓扑只画真实节点，运行详情用结局徽标表示结束。
- 迁移 `projects/example` 的流水线；`pipeline-sdk.md` 写明迁移方式（删掉末尾的 `node.end`），供各项目自行迁移。

### 4.7 节点配置 `allowFinish`

- 进拓扑快照（和 `allowPrev` 一样是流程规则，改它会生成新版本）。
- 默认值：code 节点 `true`（返回 `finish` 是作者写在代码里的决定）；Agent 节点 `false`（防止模型拿结束当捷径，需要显式打开）；human 节点不适用（人用 `human_finish`）。
- 打开时 Agent 会话才在 prompt 的动作说明里看到 `pipeline_finish`；工具本身对所有 pipeline 节点会话可见，未打开时调用被状态机拒绝并告知原因，和 `pipeline_prev` 一致。

### 4.8 Agent 工具与 prompt（`src/tools/builtin/pipeline-node.ts`、`src/pipeline/context.ts`）

- 新增 `pipeline_finish({ summary, reason, content?, metadata? })`，和其他流程动作一样登记为本轮的决定，轮次结束时生效。
- 节点 prompt 的“可用动作”和 `MISSING_ACTION_REMINDER` 都由同一个函数按节点能力（是否最后一个、`allowPrev`、`allowFinish`）生成，不再手写动作列表。
- `pipelineActionNameSchema` 改用 `PIPELINE_ACTION_NAMES`。

### 4.9 事件与 Listener（`src/events/`、`src/listeners/presets.ts`）

- `pipeline.run.changed` 照常在每次状态变化时发出，因此一次结束会发两次：→ `settling`、→ 最终状态。`PipelineRunView` 增加 `outcome`。
- 新事件 `pipeline.cleanup.failed`：`{ run, key, cleanupName, attempts, error }`，清理到达重试上限时发出一次。
- `pipelineStatusAlerts` 增加 `cleanupFailures?: boolean` 选项，打开时同时订阅 `pipeline.cleanup.failed`。
- 现有 listener 按 `completed` 判断“做完了”的写法不变：`completed` 现在意味着收尾也已完成。

### 4.10 网关、工具与 Web

| 位置                                      | 变更                                                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `POST /pipeline-runs/{id}/finish`         | 人结束运行：`{ summary, reason? }`                                                                                             |
| `POST /pipeline-runs/{id}/cleanups/retry` | 把该运行 `failed` 的清理重置为 `pending` 并立即执行；运行状态不变（已是最终状态时也可以，单独执行清理）                        |
| `GET /pipeline-runs/{id}`                 | 返回 `outcome` 和清理列表                                                                                                      |
| `get_pipeline_run` 工具                   | 增加 `outcome`、`cleanups`（key、名字、状态、尝试次数、错误）                                                                  |
| `list_pipeline_runs` 工具                 | `status` 枚举来自 `PIPELINE_RUN_STATUSES`，自然包含 `settling`                                                                 |
| Web                                       | “收尾中”状态；结局徽标（完成 / 提前结束 / 已取消）；未结束的运行有“结束”按钮（与“取消”并列）；清理面板（状态、错误、重试按钮） |

---

## 5. 语义边界

| 情况                                    | 行为                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------- |
| 节点重试或返工时重复 `defer` 同一个 key | 替换 `data`，保留首次登记的顺序                                             |
| `defer` 之后节点失败、人重试            | 登记保留；重试的节点再登记就是替换                                          |
| 运行 `failed` 后被人取消或结束          | 进入收尾，清理照常执行                                                      |
| 取消时节点正在执行                      | `stop_node` 中止它；它在中止前登记的清理照常执行                            |
| 清理执行中服务重启                      | 该次尝试不计数，启动后重新执行（所以要幂等）                                |
| 清理超时                                | 计一次失败，按退避重试                                                      |
| 一个清理一直失败                        | 不阻塞其他清理；到上限记 `failed`、发事件；运行照常进入最终状态，可手动重试 |
| 收尾中再收到流程命令（审批、取消等）    | 拒绝                                                                        |
| 清理里启动会话或别的运行                | 允许，`createdBy` 记为 `pipeline:<runId>`                                   |
| 最后一个节点 `gate: "manual"`           | 节点 `next` 后停下等人批准，批准即正常结束                                  |
| `externalKey` 重复投递                  | 规则不变：已存在的运行（任何状态）直接返回                                  |

---

## 6. 配置

没有新的服务配置。项目代码层面：

| 位置                       | 字段                                    | 默认                       |
| -------------------------- | --------------------------------------- | -------------------------- |
| `definePipeline`           | `cleanups: Record<string, CleanupSpec>` | 无                         |
| `defineCleanup`            | `timeoutMs`、`maxAttempts`              | 60s、3                     |
| `node.agent` / `node.code` | `allowFinish`                           | Agent `false`，code `true` |

清理重试的退避固定为 30s 起、每次翻倍、上限 30min，不做成配置。

---

## 7. 实施阶段与测试计划

每个阶段单独提交，都能通过 `bun run check`。

### 阶段 1：结束路径收敛与持久收尾（行为基本不变）

- `PIPELINE_RUN_STATUSES` / `PIPELINE_ACTION_NAMES` 常量，替换各处重复的枚举。
- `outcome` 列、`settling` 状态、`endFlow`、`settled` 命令、`PipelineSettler`（此时只删工作区），scheduler 与启动恢复接入；删除 `remove_workspace` effect 和 `isActivePipelineRunStatus`。
- 迁移：`pipeline_runs.outcome`；回填已结束运行的结局（`completed` → `{ kind: "completed", nodeId: current_node_id, action: 最后一条记录的动作 }`，`cancelled` 同理）。
- 测试：走完和取消都经过 `settling` 再到最终状态，`outcome` 正确；收尾中服务重启后继续完成；收尾中拒绝流程命令；删除工作区失败会重试。

### 阶段 2：去掉 `node.end`

- SDK、loader、快照、状态机、prompt、Web 拓扑；迁移 `projects/example` 的流水线。
- 迁移：`pipeline_revisions.nodes_snapshot` 去掉终点节点（对应的拓扑哈希一并重算）；停在终点节点上的历史运行把 `current_node_id` 改为最后一个真实节点。
- 测试：最后一个节点 `next`（Agent、code、人批准）直接结束；`gate: "manual"` 的最后节点先停后结束；在途运行在新快照上能走完。

### 阶段 3：finish

- TS 结果 `finish`、`pipeline_finish` 工具、`allowFinish`（进快照）、`finish` 命令与 `POST .../finish`；prompt 与提醒改为按节点能力生成。
- 测试：code 节点 `finish`；Agent `finish` 在轮次结束后生效；未开 `allowFinish` 的 Agent 被拒绝且能改正；`gate: "manual"` 节点的 `finish` 不等人；人在 `waiting_confirmation`、`failed`、`waiting`、`running` 下结束；`human_finish` 与 `human_cancel` 结局不同。

### 阶段 4：cleanups

- `defineCleanup`、`definePipeline.cleanups`、`ctx.defer` / `ctx.undefer`、`pipeline_run_cleanups` 表、`PipelineCleanupOrigin`、执行与重试、`pipeline.cleanup.failed`、`pipelineStatusAlerts({ cleanupFailures })`、`POST .../cleanups/retry`、`get_pipeline_run` 的清理列表。
- 测试：三种结局都执行清理且倒序；重复登记替换数据并保持顺序；`undefer`；未注册的清理当场报错；清理失败重试、到上限发事件且不阻塞其他清理；收尾中重启后继续；清理名从定义里消失时按失败处理；`failed` 不触发清理。

### 阶段 5：Web 与文档

- Web：状态、结局徽标、结束按钮、清理面板（`cd web && bun run check`）。
- 文档：`docs/references/pipeline-sdk.md`（节点出口、`finish`、cleanups、生命周期、去掉 `node.end` 的迁移方式）、`docs/references/listeners.md`；`projects/example` 示范 `finish` 和一个清理。

---

## 8. 备选方案与取舍

| 方案                                         | 不采用的原因                                                                                                                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `await next()` 洋葱链，await 之后写清理      | 要求运行从“一次一个活跃节点”变成挂起节点的栈；`prev` 返工打断调用栈；Agent 节点没有 await 之后的代码；整条链靠重放维持局部变量，确定性约束贯穿几天的生命周期；还要定义回卷、回卷中失败、取消时的顺序。等于重写状态机。 |
| 清理作为 `PipelineEffect`                    | effect 不持久，进程退出即丢；用户清理调外部系统，必须能重试、可见。                                                                                                                                                    |
| 提前结束用新状态（如 `stopped`）             | 状态集合变大，所有按状态过滤的地方都要处理；“怎么结束的”是结局不是状态，用 `outcome` 表达更准确。                                                                                                                      |
| 不加 `settling`，用“清理是否完成”字段        | `completed` 就不再意味着“全部做完”，listener 无法区分；还要多一个字段跟状态保持一致。                                                                                                                                  |
| 清理登记存在运行记录的 JSON 里               | 每条清理单独更新状态，会和流程转换争 `stateVersion`；到期查询也做不了索引。                                                                                                                                            |
| 保留 `node.end`，只加 finish                 | 终点伪节点会一直和 `endFlow` 并存：两种“正常结束”的写法、多一类 node run、loader 和 prompt 的特殊分支。                                                                                                                |
| 清理失败时停在 `settling` 等人               | 一个外部系统不可用会让运行长期卡住、阻塞其他清理和删除工作区；失败已有事件和手动重试，状态继续推进更可预期。                                                                                                           |
| 清理按函数闭包登记（`ctx.defer(() => ...)`） | 闭包无法持久化，重启即丢；按名字 + 数据登记才能在任何进程里执行。                                                                                                                                                      |

---

## 9. 决定

review 时按本文的建议定下：

1. 提前结束不新增状态，最终状态仍是 `completed`，由 `outcome.kind = "finished"` 区分。
2. 新增 `settling` 状态，`completed` 意味着收尾也已完成。
3. 去掉 `node.end`，迁移 `projects/example` 和已有数据。
4. 清理失败不阻塞：运行照常进入最终状态，靠事件告警和手动重试。
5. code 节点的 `allowFinish` 默认 `true`，Agent 节点默认 `false`。
6. 人“结束”在流程未结束的任何时候都可以用，与取消一致。

---

## 10. 实现说明

与上文不同或上文没写到的地方：

- **五个阶段一次完成。** 阶段 1（收敛结束路径）与阶段 2（去掉 `node.end`）合在一起实现，否则要先给 `node.end` 的伪节点运行补一套 `settling` 逻辑再删掉。
- **重试的退避** 是 30s 起每次翻倍（30s、1min、2min……），上限 30min；第 6 节已改为这个说法。
- **到期查询覆盖所有已结束的运行。** `listRunsWithDueCleanups` / `getNextCleanupAttemptAt` 查的是 `settling`、`completed`、`cancelled` 运行上 `pending` 的清理，而不只 `settling`：手动重试一个已结束运行的失败清理后，它的退避重试也要由 scheduler 驱动。流程未结束的运行上登记的清理不在其中。
- **手动重试重置尝试次数**（`attempts = 0`），给失败的清理一整轮新的尝试；运行状态不变。接口只重置状态，清理在后台执行，接口立即返回，与 `retry` / `finish` / `cancel` 一致。
- **排好重试后通知 scheduler。** 写入 `nextAttemptAt` 不经过状态转换，scheduler 的闹钟原本只在转换后和闹钟触发后重设，所以收尾执行器排好重试后调用 `retryScheduled`（接 `scheduler.refresh()`）。`PipelineEngineDeps.cleanupRetryBaseMs` 可以改首次重试的间隔（默认 30s），测试用它走真实闹钟。
- **删工作区失败不重试。** 打 warn、保持 `workspaceStatus: "active"`，运行照常进入最终状态，和改动前 `remove_workspace` effect 失败时一样；它是编排器自己的东西，删不掉需要人看。
- **`statusSummary` 不写清理失败数。** 最终状态的运行改不了摘要，而手动重试能让失败的清理变成成功；失败看清理列表、`pipeline.cleanup.failed` 事件和 Web 的收尾清理面板。
- **Web 在 `settling` 时轮询运行详情**（排重试、清理完成都没有事件）。
- **清理名已不在定义里** 时直接记为 `failed`（不重试），因为重试也不会成功。
- **服务停止时** 正在执行的清理被中止，这次尝试不计数，重启后重新执行；`PipelineEngine.stop()` 先停 scheduler，再停收尾执行器，再中止 code 节点。
- **`pipelineStatusAlerts`** 改为订阅 `pipeline.run.changed`（和可选的 `pipeline.cleanup.failed`），状态在 `filter` 里判断而不是 `where`，因为 `where.status` 对清理失败事件不适用；返回类型随之变为 `DefinedListener<"pipeline.run.changed" | "pipeline.cleanup.failed">`。完成通知会写明“提前结束”。
- **项目概览统计** 的流水线计数新增 `settling`。
- **数据迁移**（`0009`）：已结束的运行按最后一条动作记录回填 `outcome`；已完成的运行 `current_node_id` / `active_node_run_id` 改为最后一个真实节点；删除 `executor_type = 'terminal'` 的节点运行；修订快照去掉终点节点、`terminal` 字段，补上 `allowFinish`（code 节点为 true）。快照的 `topology_hash` 不重算：它只用来和当前定义比较，定义的哈希因快照结构变化本来就会不同，服务启动时为每条流水线登记新修订。
- **Web Studio**：看板最后一列是“Ended”，放所有流程已结束（`settling` 及之后）的运行，替代原来的终点节点列；运行页有 **Finish** 按钮、提前结束的徽标，总览有结局说明和“收尾清理”面板（含 **Retry failed**）；阶段侧栏末尾的 End 行显示“Cleaning up / Done / Finished early / Cancelled”。
