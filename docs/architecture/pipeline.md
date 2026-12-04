# Pipeline（项目流水线）

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/features/pipelines/`（入口：`src/features/pipelines/engine.ts`、`src/features/pipelines/machine.ts`） |
| **最后更新** | `2026-12-04`（`Base Commit: aec9805`） |
| **相关文档** | [Pipeline SDK 参考](../references/pipeline-sdk.md) · [ADR-0004](../designs/adrs/ADR-0004-pipeline-human-wait-model.md) |

Pipeline 是面向托管项目的可编排工作流引擎，用来把“调研 → 设计 → 实现 → 审查 → 提 PR → 等待合并 → 清理资源”这类多阶段任务串成一条可中断、可人工介入、可重启恢复的线性流水线。引擎把所有状态迁移收口在一个无 I/O 的纯状态机 `decide()` 中，再通过数据库乐观锁提交并执行副作用。

## 1. 职责与边界

- **负责**：加载并校验项目流水线定义；维护不可变的拓扑快照版本（`pipeline_revisions`）；按状态机推进节点、控制单节点并发、处理打回循环熔断与人工停靠；支持代码节点的持久化步骤缓存与轮询等待；在流水线结束后执行 LIFO 清理并回收共享 worktree。
- **不负责**：Agent 会话的底层 turn 调度和运行时协议（交给 `src/core/session/` 和 `src/agents/`）；跨项目事件通知和外部系统联动（只向 `EventBus` 发布事件，由 `src/features/listeners/` 处理）；HTTP 鉴权与路由参数解析（在 `src/interfaces/gateway/`）。
- **依赖方向**：`PipelineEngine` 通过注入的 `PipelineSessionPort`、`PipelineStore`、`WorkspaceManager`、`EventPublisher` 和 `ProjectRuntime.createContext` 与外界协作。Agent 回合结束由 `ProjectRuntime.reportTurnFinished` 显式回调 `pipelines.onSessionTurnFinished`，引擎**不订阅** `EventBus`。内置 `_global_` 项目不启动 `PipelineEngine`。

## 2. 核心概念与状态

| 概念 | 说明 | 存储位置 | 维护方 |
| --- | --- | --- | --- |
| 拓扑版本（`PipelineRevisionRecord`） | 流水线节点的不可变规则快照（顺序、gate、allowPrev、maxLoops、human fields 等）及 SHA-256 哈希 | `pipeline_revisions` + 内存缓存 | `PipelineEngine.prepareDefinitions` |
| 运行实例（`PipelineRunRecord`） | 单次流水线执行，绑定固定的 `pipelineVersion`、共享 worktree、循环计数、终态结论 `outcome` 与乐观锁 `stateVersion` | `pipeline_runs` | `PipelineEngine` / `machine.ts` |
| 节点尝试（`PipelineNodeRunRecord`） | 某个节点的一次执行尝试，保存强类型 `inputContext`、代码节点 `stepState`、Agent `pendingDecision` 和 `humanWait` | `pipeline_node_runs` | `PipelineEngine` / `runTsNode` |
| 动作审计（`PipelineActionRecord`） | 不可变的流转记录，保存每次前进、打回、问询、人工审批和系统停靠的上下文 | `pipeline_action_records` | `commitTransition` |
| 收尾清理（`PipelineCleanupRecord`） | 代码节点通过 `ctx.defer` 注册的清理任务及其重试状态和日志 | `pipeline_run_cleanups` | `PipelineSettler` |
| 进程内定义绑定（`runDefinitions`） | 运行时内存中的可执行定义（handler、prompt、Zod schema、cleanups），同一条运行固定使用启动时的代码版本 | `PipelineEngine` 内存 Map | `PipelineEngine` |

## 3. 运行流程

### 3.1 运行状态机

一条流水线运行（`PipelineRunStatus`）分为三类状态：

- **进行中（`isFlowOpen`）**：`queued`、`running`、`waiting`（代码节点 `ctx.waitUntil` 轮询挂起）、`waiting_human`（等待人工审批或输入）、`failed`（保留现场，等待人工 `retry` / `finish` / `cancel`）。
- **收尾中**：`settling`（主流程已定型，已写入 `outcome`，正在执行 `ctx.defer` 清理并准备删除 worktree）。
- **终态（`isFinal`）**：`completed`（正常跑完或提前 `finish`）、`cancelled`（人工取消）。

```mermaid
stateDiagram-v2
  [*] --> queued: startRun（首节点为 agent/code）
  [*] --> waiting_human: startRun（首节点为 human）
  queued --> running: Scheduler claim（满足节点并发上限）
  running --> queued: 前进 / 打回到下一个 agent 或 code 节点
  running --> waiting: code 节点 ctx.waitUntil
  waiting --> queued: 到点轮询唤醒 / signalRun
  running --> waiting_human: manual gate / 熔断 / 提问 / 中断 / 未调动作
  waiting_human --> running: agent 节点 respond / revise
  waiting_human --> queued: approve / reject / code 节点 respond
  running --> failed: pipeline_fail / 异常 / 超时 / 进程重启恢复
  failed --> queued: human_retry
  queued --> settling: human_finish / human_cancel
  running --> settling: 末节点完成 / pipeline_finish / 人工 finish 或 cancel
  waiting --> settling: human_finish / human_cancel
  waiting_human --> settling: approve 末节点 / 人工 finish 或 cancel
  failed --> settling: human_finish / human_cancel
  settling --> completed: cleanups 全部结束（outcome 为 completed 或 finished）
  settling --> cancelled: cleanups 全部结束（outcome 为 cancelled）
```

### 3.2 三类节点与流转动作

| 节点类型 | 默认 `gate` | 默认 `allowFinish` | 执行方式 |
| --- | --- | --- | --- |
| `node.agent` | `auto` | `false` | 创建 `source: "pipeline"` 会话，把动态生成的 `pipeline_*` 工具交给 Agent。Agent 调流转工具时先校验并暂存到 `pendingDecision`，回合结束后由 `decideTurnFinished` 真正执行流转。 |
| `node.code`（`executor: "ts"`） | `auto` | `true` | 运行 TypeScript handler，提供 `ctx.step`（结果缓存）、`ctx.waitUntil`（挂起轮询）、`ctx.ask`（挂起问询表单）、`ctx.defer`（注册清理）。 |
| `node.human` | 固定 `manual` | 固定 `false` | 进入即停在 `waiting_human`（`approval/next`），可选声明 `fields` 表单，审批通过时把表单值并入下游 `data`。 |

### 3.3 人工停靠（`humanWait`）与人工操作

节点停在 `waiting_human` 时，`nodeRun.humanWait` 只有两种类型，直接决定界面和接口允许哪些操作：

- **`kind: "approval"`（有待批提案 `proposal`）**：
  - `proposal.action === "next"`：来自 `gate: "manual"` 的 `pipeline_next` 或进入 `node.human`，携带交接用的 `recordId`（及 `node.human` 的 `fields`）。
  - `proposal.action === "prev"`：来自循环熔断（`system_loop_breaker`），携带被拦下的打回 `recordId`、`targetNodeId` 和循环次数 `loop`。
  - 允许操作：`approve`（批准提案：前进或放行打回）、`revise`（仅 `agent` 节点，带反馈退给当前 Agent 重做/改判）、`reject`（直接打回上游）、`finish`、`cancel`。
- **`kind: "input"`（缺信息无法继续）**：
  - 来自 Agent `pipeline_request_input`、代码节点 `ctx.ask`、Agent 回合被中断，或 Agent 经提醒后仍未调用流转工具（`system_fallback`）。
  - 允许操作：`respond`（提交结构化表单答案，Agent 节点注入为新回合，代码节点写入 `stepState.asks[askKey]` 后重新入队重放）、`reject`、`finish`、`cancel`。**禁止 `approve` 和 `revise`**（返回 `409 Conflict`）。

### 3.4 Agent 未调流转工具的兜底

只有引擎自己发起的回合（`agentTurnId`）会推进节点；人工在右侧会话框的临时追问不会误触发失败或兜底。若引擎回合正常结束但 Agent 没有调用任何流转工具：

1. 第一次未调用：将 `reminderSent` 置为 `true`，发一次提醒回合（`missingActionReminder`）。
2. 再次未调用：触发 `system_fallback`，把节点停在 `waiting_human`（`kind: "input"`，默认单文本框），由人介入。

### 3.5 收尾与清理（`settle`）

主流程进入 `settling` 后，`PipelineSettler` 按注册序号的**倒序（LIFO）**执行所有 `pending` 清理：

- 清理期间共享 worktree 仍保持 `active`，清理函数可访问 `ctx.workspace`。
- 单个清理失败且未达 `maxAttempts`（默认 3）时，按指数退避（默认 30s 起，上限 30 分钟）排期重试；重试耗尽或定义缺失则标为 `failed` 并发布 `pipeline.cleanup.failed`。
- 当不再有 `pending` 清理时，尽力删除共享 worktree（失败记 warn 但不阻塞终结），再提交 `system_settled` 进入最终 `completed` 或 `cancelled`。
- 已进入终态的运行如存在失败清理，仍可调用 `retryCleanups` 使用最新发布的清理代码重试，不改变主流程的最终状态。

## 4. 关键约束

1. **纯状态机 + 单事务乐观锁**：所有状态变更都经由 `decide()` 产出补丁和声明式 `PipelineEffect[]`，在 `commitTransition()` 中用 `stateVersion` CAS 提交，提交成功后再执行副作用；发生版本冲突时自动重试最多 5 次。
2. **每条运行固定拓扑版本**：创建运行时绑定 `pipelineVersion`，后续流转规则一律从 `pipeline_revisions` 快照读取，热重载只影响新建运行（及终态运行的清理重试）。
3. **严格线性拓扑，只允许向前回退**：节点按定义顺序推进，`prevTargets` 只能指向当前节点之前的节点，不支持并行分支或 DAG。
4. **强类型数据契约**：声明了 `input` 的节点在进入前必做 Zod 校验；前进（`advance`）按完整 schema 校验，打回（`rework`）将传入的局部 `data` 浅合并到目标节点最近一次 `inputContext` 后再校验；未声明 `input` 的节点一律收到 `{}`。
5. **幂等创建**：`(projectId, pipelineId, externalKey)` 有部分唯一索引，重复 `startRun` 返回 `{ created: false, run }`。
6. **Worktree 晚于清理释放**：所有节点复用 `pipeline/<runId>` worktree，归档单个节点会话时不删 worktree，直到 `settling` 结束前统一清理。

## 5. 并发、失败与恢复

- **节点并发限制**：按 `(projectId, pipelineId, nodeId)` 限制同时 `running` 的数量（默认 `1`，范围 `1..64`）。`PipelineScheduler` 内存中做快路径过滤，Postgres 事务内用 `pg_advisory_xact_lock` 做强一致校验。
- **单定时器调度**：`PipelineScheduler` 合并 `waiting` 节点的 `nextPollAt` 与失败清理的 `nextAttemptAt`，每个项目只维护一个定时器（轮询间隔按 `minPollCoalesceMs` 默认 1s 对齐合并）。
- **循环熔断**：边 `${from}->${to}` 的计数在 `actorType !== "human" && loopCount >= maxLoops`（默认 3）时熔断并停在 `waiting_human`（`approval/prev`）；人工的 `approve` 和 `reject` 仍递增计数，但永不触发熔断。
- **重启恢复**：`PipelineEngine.start()` 启动时会扫描所有 `status = "running"` 的节点尝试，统一以 `runtime_restarted` 标为 `failed`（不自动重放，避免外部副作用重复执行，由人工决定是否带 `preserveStepState` 重试）；同时拉起所有处于 `settling` 状态的运行继续收尾，并启动调度器消费 `queued` / `waiting` 节点。

## 6. 已知限制与历史资料

- **已知限制**：
  - `node.agent` 的 `timeoutMs` 当前仅在加载时校验，运行期暂未对 Agent 节点强制超时（`node.code` 和 `cleanup` 均已强制超时）。
  - `respond`（Agent 节点）与 `revise` 会直接把节点从 `waiting_human` 恢复为 `running`，不重新经过节点并发槽排队。
  - Agent 回合被 `interrupted` 时会直接置入 `waiting_human`（`input`），不额外写入 `pipeline_action_records`。
  - `ctx.waitUntil` 的 `timeoutMs` 在下一次轮询唤醒时惰性检查；若重启前删除或重命名了流水线定义文件，正在运行的实例因缺少内存中的可执行代码将无法继续执行。
  - 状态提交后的副作用（如 `archive_session`）没有独立持久化 outbox，若提交后瞬间崩溃不会自动重放（`launch_node` 和 `start_settle` 由重启扫描兜底）。
- **相关设计**：[Design 09](../designs/09-pipeline-workflow/README.md) · [Design 13](../designs/13-typed-ts-pipeline-sdk/README.md) · [Design 20](../designs/20-pipeline-finish-and-cleanups/README.md) · [Design 21](../designs/21-pipeline-human-wait/README.md)
- **相关决策**：[ADR-0001](../designs/adrs/ADR-0001-explicit-callbacks-over-internal-event-bus.md) · [ADR-0004](../designs/adrs/ADR-0004-pipeline-human-wait-model.md)
