# Session 与 Agent Runtime

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/core/session/`, `src/agents/` |
| **最后更新** | `2026-12-04`（`Base Commit: aec9805`） |
| **相关文档** | [运行时与项目配置](../references/runtime-setup.md) · [Extensions](../references/extensions.md) · [ADR-0002](../designs/adrs/ADR-0002-native-runtime-config-boundary.md) |

Session 子系统负责把“一个长期存活的对话会话”拆解成持久化状态、进程内回合队列、运行时绑定和实时事件流；Runtime 层则把 Codex、Claude Code、Pi、ACP（`agy`）四种差异很大的底层编码 Agent 统一成同一套接口和规范事件，使上层的 Web Studio、聊天通道、任务和流水线无需关心具体运行时。

## 1. 职责与边界

- **负责**：会话生命周期（创建、重命名、外部会话绑定、空闲挂起与归档、关闭、启动对账）；单会话串行回合队列与控制（`submit`、`steer`、`interrupt`、`compact`、`approve`）；每轮调用项目扩展、组装结构化回合输入；运行时实例懒加载、会话恢复与事件归一化；实时流回放与游标管理；Token 用量统计；Agent 延迟唤醒任务（`ScheduledJobs`）。
- **不负责**：用户权限守卫（如禁止手工往 `source === "task"` 会话发消息，由 `src/application/services/sessions.ts` 拦截）；工具定义、权限过滤与审计（在 `src/core/tools/` 和 `src/application/agent-tools/agent-tools.ts`，适配器只拿 `RuntimeContext.tools` 回调）；Git worktree 的底层命令细节（在 `src/platform/workspace/`）。
- **依赖方向**：严格单向——`SessionLifecycle` → `SessionTurns` → `SessionExtensions` / `AgentRuntimes` → `SessionEvents` → `SessionStream / Store / EventBus`。少量反向调用（如运行时事件回推、回合结束通知流水线、空闲归档检查是否有待执行定时唤醒）全部通过构造函数显式注入回调，不引入内部事件总线。

## 2. 核心概念与状态

| 概念 | 说明 | 存储位置 | 维护方 |
| --- | --- | --- | --- |
| `SessionEntity` / `SessionRoute` | 会话持久化状态的唯一内存缓存，包含状态、运行时参数、外部 IM 绑定和各端游标；**不存放队列或进程句柄** | `sessions` 表 + 全局 `SessionManager` | `SessionManager` |
| `SessionSlot` | 单个会话的进程内执行现场：FIFO 回合队列（默认上限 64）、当前活跃回合 `ActiveTurn`、串行 pump、准入锁与维护锁 | `SessionTurns.slots` 内存 Map | `SessionTurns`（空闲后自动释放） |
| `AgentRuntimes` | 解析 `(runtime, model, reasoningEffort)`、按需拉起运行时实例并记录本进程已绑定的会话集合 | 进程内存 | `AgentRuntimes` |
| `SessionStream` | 合并历史事件回放与内存实时推送的订阅层，维护各 `source` 消费游标 | 内存 pub/sub + `events` 表 | `MemorySessionStream` |
| `SessionExtensions` | 为每轮调用项目扩展：查询上下文纪元、并行执行 `instructions` / `beforeTurn`、写 `turn.context`、异步执行 `afterTurn` | 无状态，纪元从事件流查询 | `SessionTurns` 持有 |
| `TurnInput` / `ContextBlock` | 交给运行时的一轮输入：扩展贡献的上下文块加用户原文；`TurnRecord.input` 只存原文 | 块存于 `turn.context` 事件 | `SessionExtensions` |
| 上下文纪元 | 运行时会话的一段连续上下文，以 `session.started`、`session.runtime_reset`、`compaction.completed` 为边界 | 由 `events` 表推导 | — |
| `TurnTrace` | 单次回合的 OpenTelemetry GenAI 追踪器，记录首字延迟、工具/命令子 span 与 Token 用量（不记录敏感命令和正文） | 挂在 `ActiveTurn` 上 | `SessionTurns` |
| `ScheduledJobRecord` | 对话 Agent 通过 `schedule_job` 预约的延迟唤醒回合 | `scheduled_jobs` 表 | `ScheduledJobs` |

## 3. 运行流程

### 3.1 单回合执行流程

```mermaid
sequenceDiagram
  participant Caller as 调用方（App / Task / Pipeline）
  participant Turns as SessionTurns
  participant WS as SessionWorkspaces
  participant AR as AgentRuntimes
  participant Ext as SessionExtensions
  participant RT as RuntimeAdapter
  participant Ev as SessionEvents

  Caller->>Turns: submit(sessionId, input)
  Turns->>Ev: 写入并广播 turn.queued
  Turns->>Turns: 入队并启动单会话 pump
  Turns->>WS: prepare(route)
  Turns->>AR: bind(entity, workspacePath)
  AR->>RT: resumeSession 或 startSession
  Turns->>Ev: 写入并广播 turn.started
  Turns->>Ext: prepare(turn)
  Ext->>Ev: 查询当前纪元的 turn.context
  Ext->>Ext: 并行调用扩展 instructions / beforeTurn
  Ext->>Ev: 写入 turn.context（有块时）
  Ext-->>Turns: TurnInput { blocks, text }
  Turns->>RT: startTurn(runtimeSessionId, turnId, TurnInput)
  loop 流式事件
    RT-->>Turns: delta / tool / command / message
    Turns->>Ev: 增量仅广播，终态写库并广播
  end
  RT-->>Turns: turn.completed（含 usage）
  Turns->>Ev: 写 turn.completed 并发布 EventBus turn.finished
  Turns--)Ext: finished(turn)：异步调用扩展 afterTurn
  Turns-->>Caller: 回调 onTurnFinished / waitForIdle 返回
```

1. **准入与排队（`submit`）**：按会话串行校验状态（拒绝 `archived`、`closing`、停服中、维护中或队列已满），持久化 `queued` 回合记录并推入 `SessionSlot.queue`，保留调用方的 OTel `traceContext`。
2. **预热与绑定（`runTurn`）**：单会话 pump 逐个出队；先准备 worktree（普通会话缺失时自动重建，`pipeline` 会话只校验不重建），再由 `AgentRuntimes.bind` 绑定运行时会话。如果底层会话已丢失或运行时类型变化，则自动开新底层会话并发出 `session.runtime_reset`。
3. **准备输入（`prepareInput`）**：标记 `in_progress` 并发出 `turn.started` 后，由 `SessionExtensions.prepare` 调用项目扩展：当前纪元里还没给过指令的扩展先给 `instructions`，所有扩展给 `beforeTurn`，同一阶段并行、结果按注册顺序排列，每次调用受超时限制，失败只记录不影响本轮。块写入 `turn.context` 事件，送达的块与原文组成 `TurnInput`。准备期间若回合被中断，不会再交给运行时。详见 [Extensions](../references/extensions.md)。
4. **早到事件缓冲**：`startTurn` 尚未返回前（例如快速适配器同步吐事件），回调会被暂存在 `active.early`，等拿到 `runtimeTurnId` 后按序重放。
5. **回合结算（`finishTurn`）**：幂等结束 `TurnTrace`，校验并落库 `TurnUsage`，更新会话 `lastActiveAt` 与持久化检查点；对准备过输入的回合异步调用扩展 `afterTurn`（不阻塞下一轮，停服时等待其结束）；最后在非停服状态下触发 `onTurnFinished`（流水线会话由此推进状态机）。

### 3.2 会话生命周期与空闲回收

- **状态流转**：实际运行中会流转经过 `active`、`suspended`、`closing`、`closed`、`archived`。进入 `archived` 后不能再恢复（IM 通道收到新消息时会自动新建会话）；`suspended` 会话在下次 `submit` 时透明唤醒并恢复为 `active`。
- **空闲清扫（`sweepIdle`）**：`ProjectRuntime` 每 60 秒扫描一次普通会话（自动排除 `task` 和 `pipeline` 会话），通过 `turns.maintain()` 跳过繁忙会话：
  - 空闲超过 `idleTimeoutMs`（默认 30 分钟）：释放运行时会话，转为 `suspended`。
  - 空闲超过 `archiveTimeoutMs`（默认 60 分钟）：若该会话仍有 `PENDING` 的 `scheduled_jobs` 则**暂缓归档**（允许先 `suspended`）；否则释放运行时、删除独立 worktree 并转为 `archived`。
- **`archive` 与 `close` 的区别**：
  - `archive`（流水线节点完成后使用）：停掉当前回合、释放运行时并标记 `archived`，**保留 worktree**（因为整条流水线共享它）。
  - `close({ retain })`：先转 `closing`、排空回合、释放运行时并删 worktree；`retain: true`（任务会话或启动对账）保留为 `closed` 供只读查阅，`retain: false`（用户主动关闭）则删除/软删会话及其定时唤醒任务，并通知 `SessionStream` 断开所有订阅者。

### 3.3 实时流、瞬态事件与用量统计

- **瞬态与持久化分离**：`SessionEvents` 为每条事件分配单调递增的 `sequence`。`agent.message.delta`、`agent.reasoning.delta`、`command.output`（及旧别名 `item.reasoning.textDelta`）属于瞬态事件，**只实时推送到 `SessionStream`，不写入数据库 `events` 表**；其余规范事件（完整消息、工具调用、命令起止、文件变更、审批、生命周期）全部落库。
- **无漏消息回放**：`MemorySessionStream.stream()` 先订阅内存实时通道再查数据库历史事件，合并时按 `sequence > highestSequence` 去重，并在内存里推进对应 `source`（如 `web`、`feishu`）的游标。HTTP SSE 路由每 3 秒发一次 `: keep-alive`。
- **统一 Token 用量**：各适配器将厂商用量归一化为互斥桶 `totalTokens = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens`（`reasoningTokens` 是 `outputTokens` 的子集），并记录该回合最后一次 LLM 调用的上下文窗口占用 `contextUsedTokens / contextWindowTokens`。

### 3.4 运行时适配器对比

所有适配器都读取各自的原生配置目录；项目级只覆写 `type`、`model`、`reasoningEffort`、`mcpServers` 和 `.skills/`。仅当会话使用项目默认运行时，才继承项目级 `model` / `reasoningEffort`；显式切换为其他运行时，只使用会话传入值或该运行时的原生默认配置。

| 适配器 | 进程与传输 | 编排器工具接入方式 | 能力差异 |
| --- | --- | --- | --- |
| **`codex`** | 每项目一个懒启动的 `codex app-server` 子进程（stdio JSON-RPC） | `thread/start` 注册 `dynamicTools`，处理 `item/tool/call` 请求 | 支持全部能力（`steer` / `compaction` / `approvals` / `sandbox`）；只读模式用 `sandbox: "read-only"` |
| **`claude`** | 每会话一个长存活 Claude Code 子进程（Agent SDK 流式输入模式） | 进程内 SDK MCP 服务 `orchestrator`（自动放行审批） | 不支持 `sandbox`；只读模式限制内置工具为 `Read/Grep/Glob`；Skills 映射为本地插件目录 |
| **`pi`** | 同进程 TypeScript SDK（`createAgentSession`） | 原生 `customTools` | 不支持 `approvals`（`respondToApproval` 为空操作）；只读模式限制为 `read/grep/find/ls` |
| **`acp`（`agy`）** | 每项目一个懒启动的 ACP 子进程（NDJSON stdio） | 本地回环 HTTP MCP 桥（`127.0.0.1:0` + 随机 Bearer Token，自动放行审批） | `agy` 不支持 `steer` / `structuredOutput` / `sandbox`；只读模式切到 `plan` 并只放行 `read/search/think` 权限 |
| **`fake`** | 内存模拟（仅测试，标记为 `internal`） | 不调用工具 | 用于无网络/无登录单测 |

**回合输入**：`startTurn` 接收结构化的 `TurnInput`，适配器把每个上下文块作为独立的一段原生输入发送（Codex 的 `input` 项、Claude 的 content block、ACP 的 `ContentBlock`、Pi 的一条隐藏 custom message、每块一段 content），块在原文之前，不在任何一层拼成一个字符串。

### 3.5 Agent 延迟唤醒（`ScheduledJobs`）

- 仅普通对话会话（`owner === undefined`）的 Agent 可调用 `schedule_job` / `cancel_job`，预约 `delay_minutes` 分钟后向当前会话提交一条新回合，并记录创建时的 `createdTurnId`。
- `ProjectRuntime` 每 30 秒轮询到期任务（单进程防重入）。认领前做两项检查：会话已结束则标为 `ABANDONED(session_closed)`；若会话最新回合已不再是 `createdTurnId`（说明人已经继续聊过了）则标为 `ABANDONED(stale_turn_superceded)`。
- 通过检查的任务会并发独立触发（不互相阻塞），执行完成记 `COMPLETED`，失败或中断记 `ABANDONED`。

## 4. 关键约束

1. **持久化状态与运行现场分离**：`SessionEntity` 只存可持久化字段和游标；队列、活跃回合、锁全部留在 `SessionTurns` 的 `SessionSlot` 中。
2. **适配器零感知工具注册表**：任何 `RuntimeAdapter` 都只通过 `RuntimeContext.tools`（`specs` + `call`）交互，不直接依赖 `ToolRegistry` 或 `Store`。
3. **单会话严格串行**：同一会话同时最多执行一个回合，准入写入、回合 pump 与运行时事件回调各自串行，避免事件乱序。
4. **任务会话对外只读**：`SessionService.submitTurn` 统一拦截 `source === "task"`，只允许任务执行器内部提交回合。
5. **`_global_` 全局只读**：`_global_` 会话强制 `readOnly: true` 且不挂载任何内置或自定义工具，也不运行扩展。
6. **扩展只贡献、不改写**：扩展贡献的上下文块与用户原文分开传递和存储；扩展需要的“本会话已注入过什么”从事件流查询，不在进程内缓存。

## 5. 并发、失败与恢复

- **扩展失败**：扩展抛错或超时只记为失败的块（写入 `turn.context`）和 `warn` 日志，回合照常执行；`afterTurn` 的错误只记日志。
- **控制超时保护**：`interrupt` 和 `quiesce` 等待回合结束受 `controlTimeoutMs`（默认 10 秒）限制；`quiesce` 超时后会强制结算为 `interrupted`，防止关会话或停服卡死。
- **底层进程意外退出**：适配器发出 `runtime.disconnected`，`SessionTurns` 清理 `AgentRuntimes` 绑定并将当前活跃回合标为 `failed("agent runtime exited")`，下一回合会自动重新拉起进程。
- **启动对账（`reconcile`）**：`ProjectRuntime.start()` 会把上次异常退出时停在 `closing` 的会话，以及尚未关闭的 `source === "task"` 会话统一按 `retain: true` 收尾关闭。
- **优雅停服**：先 `stopAccepting()` 拒绝新回合，待流水线和任务排空后停止所有运行时子进程、把未结束回合标为 `failed("runtime stopped")`，最后等待 `ScheduledJobs` 收尾。

## 6. 已知限制与历史资料

- **已知限制**：
  - 进程发生非优雅崩溃时，已处于 `RUNNING` 状态的 `scheduled_jobs` 不会在启动时自动重置（只会被跳过，不会重复执行）；仍在 `PENDING` 状态的任务重启后会照常触发。
  - `SessionTurns` 的回合队列仅存于内存，服务重启时仍在 `queued` 的回合不会自动重放。
- **相关设计**：[Design 02](../designs/02-pi-agent-sdk-integration/README.md) · [Design 04](../designs/04-claude-code-integration/README.md) · [Design 05](../designs/05-native-runtime-config-and-single-repo-workspace/README.md) · [Design 06](../designs/06-acp-and-agy-runtime/README.md) · [Design 08](../designs/08-model-usage-tracking/README.md) · [Design 18](../designs/18-project-runtime-split/README.md)
- **相关决策**：[ADR-0001](../designs/adrs/ADR-0001-explicit-callbacks-over-internal-event-bus.md) · [ADR-0002](../designs/adrs/ADR-0002-native-runtime-config-boundary.md)
