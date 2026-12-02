# Design 21: Pipeline 人工停靠拆分与结构化问询（`gate_approval` / `needs_input` / `loop_breaker`）

| Field | Value |
| --- | --- |
| **Status** | Accepted |
| **Target Module** | `src/pipeline/`（新增 `input-fields.ts`，改动 `types.ts`、`machine.ts`、`engine.ts`、`ts-node.ts`、`sdk.ts`、`context.ts`）、`src/tools/builtin/pipeline-node.ts`、`src/persistence/`、`src/gateway/`、`web/`、`projects/example/` |
| **Date** | 2026-12-01 |

---

## 1. 背景与动机

### 1.1 问题

目前所有需要人工介入的停靠点都挤在同一个状态 `waiting_confirmation` 和同一个主按钮 **Approve**（`POST /approve` → 直接 `advance()` 进入下一节点）下，导致本质不同的三类场景混在一起：

1. **闸门审批（`gate: "manual"` 的 `pipeline_next` / `node.human`）**：当前节点已经完成工作并准备好交接数据，人工只需决定放行（`Approve`）还是打回（`Reject`）。
2. **中途问询（`pipeline_request_input`、被中断的 turn、`system_fallback`）**：当前节点**尚未完成工作**，也没有产出下游节点声明的 `input` 数据。前端此时展示 `Approve`，用户一点同意，状态机直接跳过本节点去 `advance()`，下游一校验 `input` 立即报错；即便下游没有 `input`，跳过未完成的工作在语义上也是错的。
3. **循环熔断（`system_loop_breaker`）**：节点本来试图 `pipeline_prev` 打回上游但达到 `maxLoops` 上限，同样没有前进用的 `data`，点 `Approve` 必然报错。

此外，TS（code）节点目前只能通过返回 `action: "request_confirmation"` 中断退出，无法像 `ctx.step` / `ctx.waitUntil` 一样在运行中途向人要结构化信息并拿到返回值继续往下跑。

### 1.2 思路

不打补丁（不放宽 `input` 校验，也不在 `Approve` 弹窗塞 JSON 输入框），而是**把停靠原因显式建模**，建立一条清晰的不变量：

> **只有已经具备下一节点合法 `data` 的停靠点（`gate_approval`）才允许 `Approve → advance()`；尚未完成工作的停靠点（`needs_input`、`loop_breaker`）不提供 `Approve`，而是通过 `Respond` 把人的输入/指导送回当前节点继续执行。**

---

## 2. 目标与非目标

### 目标

1. 将 `waiting_confirmation` 下的停靠显式拆为三种判别类型：`gate_approval`、`needs_input`、`loop_breaker`，前后端各自有明确的动作集与 UI。
2. 定义一套跨 Agent、TS 代码节点、后端校验与前端动态表单共享的 6 种固定字段 Schema（`select`、`multi_select`、`text`、`textarea`、`number`（支持 `min` / `max` / `integer`）、`boolean`）。
3. 将 Agent 提问工具与动作名统一升级为 **`pipeline_request_input`**；人工提交表单后，将校验过的 JSON 作为一条结构化用户消息注入当前会话并恢复 `running`，由 Agent 自己产出下游 `data` 并调用 `pipeline_next` / `pipeline_prev` / `pipeline_finish`。
4. TS 节点提供持久化可重放的 `const result = await ctx.ask(key, spec)`，人工提交表单后节点重新执行并直接拿到强类型 `Record` 结果继续运行；移除残缺的 `PipelineTsResult` `request_confirmation` 返回值。
5. `loop_breaker` 提供清晰的两个出口：**允许继续打回**（可补充 feedback）或 **补充指导让当前 Agent 改判**（以及通用的 Finish / Cancel）。

### 非目标

- 不引入完整 JSON Schema 2020-12 通用表单引擎（避免嵌套对象、条件联动、`oneOf` 等重复杂度）。
- 不新增多个顶层 `PipelineRunStatus`（看板、统计、Listener 仍统一用 `waiting_confirmation` 聚合所有待人工处理运行）。
- 不做多轮并发提问队列：同一节点运行一次只挂起一个 `humanWait`。

---

## 3. 三种停靠场景对比

| 场景（`humanWait.kind`） | 进入来源 | 允许的人工动作 | 前端 UI |
| --- | --- | --- | --- |
| **`gate_approval`** | `gate: "manual"` 的 `pipeline_next`、`node.human` | `approve`、`reject`、`finish`、`cancel` | 固定审批卡片（展示摘要/产物 + Approve / Reject） |
| **`needs_input`** | Agent `pipeline_request_input`、TS `ctx.ask`、turn `interrupted`、`system_fallback` | `respond`、`finish`、`cancel`（**禁止 `approve`**） | 根据 `fields` 动态渲染的表单卡片（Submit）；Agent 节点仍允许在右侧会话里自由追问 |
| **`loop_breaker`** | `system_loop_breaker` | `reject`（放行继续打回）、`respond`（仅 Agent 节点，补充指导改判）、`finish`、`cancel`（**禁止 `approve`**） | 熔断卡片（展示熔断边/次数/原 feedback + “继续打回” / “补充指导改判”） |

---

## 4. 详细设计

### 4.1 停靠模型与持久化

`PipelineRunStatus` 保持不变（仍为 `waiting_confirmation`），在 `PipelineNodeRunRecord` 上新增一个可空判别联合字段 `humanWait`：

```ts
export type PipelineHumanWait =
  | {
      readonly kind: "gate_approval";
      readonly summary: string;
      /** 仅 `node.human` 显式声明了表单字段时存在（审批时一并填写并合入下游 data）。 */
      readonly fields?: readonly PipelineInputField[] | undefined;
    }
  | {
      readonly kind: "needs_input";
      readonly summary: string;
      readonly question: string;
      readonly fields: readonly PipelineInputField[];
      /** 仅 TS 节点 `ctx.ask(key, ...)` 存在，用于在 `stepState.asks[askKey]` 中落盘回答。 */
      readonly askKey?: string | undefined;
    }
  | {
      readonly kind: "loop_breaker";
      readonly summary: string;
      readonly edge: string;
      readonly loopCount: number;
      readonly maxLoops: number;
      readonly targetNodeId: string;
      readonly originalFeedback?: string | undefined;
    };
```

持久化改动极小：

1. `pipeline_node_runs` 新增可空列 `human_wait jsonb`（迁移时把已有处于 `waiting_confirmation` 的记录按最后一条动作记录回填为对应 `humanWait`，并同步将历史 `pipeline_request_confirmation` 动作记录迁移为 `pipeline_request_input`）。
2. `PipelineStepState` 新增 `asks?: Record<string, PipelineAskStateEntry>`，复用现有的 `step_state` jsonb 列，不需要新表：

```ts
export interface PipelineAskStateEntry {
  readonly status: "waiting" | "answered";
  readonly startedAt: string;
  readonly answeredAt?: string | undefined;
  readonly actorId?: string | undefined;
  readonly values?: Record<string, unknown> | undefined;
}
```

节点离开 `waiting_confirmation`（`approve`、`respond`、`reject`、Agent 直接推进、或流程结束）时统一清空 `humanWait`。

### 4.2 统一的固定字段 Schema（`src/pipeline/input-fields.ts`）

前后端、Agent 工具和 TS `ctx.ask` 共享一套克制的 6 种字段原语：

```ts
interface BaseField {
  readonly name: string; // ^[a-zA-Z_][a-zA-Z0-9_]{0,63}$
  readonly label: string;
  readonly description?: string | undefined;
  readonly required?: boolean | undefined; // 默认 true
}

export type PipelineInputField =
  | (BaseField & {
      readonly type: "select";
      readonly options: readonly [string, ...string[]];
      readonly allowOther?: boolean | undefined;
      readonly defaultValue?: string | undefined;
    })
  | (BaseField & {
      readonly type: "multi_select";
      readonly options: readonly [string, ...string[]];
      readonly defaultValue?: readonly string[] | undefined;
    })
  | (BaseField & {
      readonly type: "text";
      readonly placeholder?: string | undefined;
      readonly defaultValue?: string | undefined;
    })
  | (BaseField & {
      readonly type: "textarea";
      readonly placeholder?: string | undefined;
      readonly defaultValue?: string | undefined;
    })
  | (BaseField & {
      readonly type: "number";
      readonly min?: number | undefined;
      readonly max?: number | undefined;
      readonly integer?: boolean | undefined;
      readonly placeholder?: string | undefined;
      readonly defaultValue?: number | undefined;
    })
  | (BaseField & {
      readonly type: "boolean";
      readonly defaultValue?: boolean | undefined;
    });
```

- **默认退化**：当 Agent 只传 `question` 不传 `fields`（以及 `interrupted` / `system_fallback` / `loop_breaker` 改判）时，自动使用单字段默认值 `[{ name: "reply", label: "回复说明", type: "textarea", required: true }]`。
- **共享校验器**：`validateFieldValues(fields, rawValues)` 在后端统一校验必填项、类型、数值范围（`min` / `max` / `integer`）与枚举值（`allowOther: true` 时允许非空自定义字符串），校验失败抛 `PipelineValidationError`（HTTP 400）。

### 4.3 TS 节点：`await ctx.ask(key, spec)`

在 `src/pipeline/sdk.ts` 导出字段构造器 `field`（`field.select`、`field.multiSelect`、`field.text`、`field.textarea`、`field.number`、`field.boolean`），让 TS 调用处既有编译期类型推导、运行时又产出标准的 `PipelineInputField[]`：

```ts
const { title, env, replicas, notify } = await ctx.ask("release-confirm", {
  summary: "确认发布参数",
  question: "请填写本次发布标题、副本数并选择目标环境。",
  fields: {
    title: field.text("发布标题"),
    env: field.select("目标环境", ["staging", "prod"] as const),
    replicas: field.number("副本数", { min: 1, max: 20, integer: true, defaultValue: 2 }),
    notify: field.boolean("发送通知", { defaultValue: true }),
  },
});
// 静态类型：{ title: string; env: "staging" | "prod"; replicas: number; notify: boolean }
```

执行机制与 `ctx.waitUntil` 完全对称（`src/pipeline/ts-node.ts`）：

1. 首次调用 `ctx.ask(key, spec)`：
   - 若 `stepState.asks[key]?.status === "answered"`，经 `validateFieldValues` 校验后直接返回 `values`；
   - 否则写入 `asks[key] = { status: "waiting", startedAt }`，保存 `stepState`，抛出内部 `AskSignal`。
2. `runTsNode` 捕获 `AskSignal`，返回 `{ kind: "ask", askKey, summary, question, fields, stepState }`。
3. `PipelineEngine` 提交状态机命令 `{ kind: "ask", ... }`，将 run/nodeRun 置为 `waiting_confirmation` 并写入 `humanWait: { kind: "needs_input", ..., askKey }`。
4. 用户提交表单触发 `respond` 命令后，状态机把校验后的 `values` 写入 `stepState.asks[askKey]`（`status: "answered"`），清除 `humanWait`，将 `nodeRun` 重新置为 `queued`。
5. 调度器重新执行 handler：已完成的 `ctx.step` / `ctx.waitUntil` / 之前的 `ctx.ask` 全部命中缓存，当前 `await ctx.ask(...)` 直接拿到结果对象继续执行。
6. 删除 `PipelineTsResult` 中的 `action: "request_confirmation"` 分支，不再保留旧写法。

### 4.4 Agent 节点：`pipeline_request_input`

内置工具与流程动作统一重命名为 **`pipeline_request_input`**（同步迁移 `projects/example/`、`docs/references/` 和测试）：

- 参数：`{ summary, question, fields?, content?, artifacts?, metadata? }`（移除顶层 `data` 和旧的 `options`，枚举选项通过 `fields` 中的 `select` / `multi_select` 声明）。
- 用户在前端提交动态表单后，状态机：
  1. 校验 `values`；
  2. 记录一条 `human_respond` 动作审计（含结构化 `values`）；
  3. 清空 `humanWait`，将 run / nodeRun 状态切回 `running`；
  4. 发出新 effect `{ kind: "send_user_response", sessionId, message }`，引擎复用现有的 `startAgentTurn(nodeRun, sessionId, message)` 把 JSON 格式化为一条清晰的用户消息注入 Agent 会话：

```text
[Human Response]
Question: <question>
Response (JSON):
```json
{ "scope": "仅改前端", "replicas": 3 }
```
Please continue completing this node and invoke the appropriate pipeline flow action when done.
```

因为复用 `startAgentTurn`，新 turn 的 `agentTurnId` 会自动更新，后续的完成检测、漏调提醒与失败处理全部自然生效。

### 4.5 状态机命令、API 与前端 UI

1. **状态机命令（`src/pipeline/machine.ts`）**：
   - `approve`：前置校验 `nodeRun.humanWait?.kind === "gate_approval"`；若 `node.human` 声明了 `fields`，校验并合入 `data` 后 `advance()`。
   - `respond`（新增，对应 `human_respond` 动作）：
     - `needs_input`：校验 `values` → TS 节点写入 `stepState.asks[askKey]` 并置 `queued`；Agent 节点置 `running` 并发 `send_user_response` effect。
     - `loop_breaker`：仅允许 Agent 节点，校验 `reply`（非空字符串）→ 置 `running` 并发 `send_user_response` effect 让当前 Agent 重新决策。
   - `reject`：允许 `gate_approval` 与 `loop_breaker`（对 `loop_breaker` 覆盖熔断继续 `routeBack`）。
2. **HTTP API（`src/gateway/`）**：
   - 新增 `POST /api/v1/pipeline-runs/{runId}/respond`，请求体 `{ values: Record<string, unknown>, actorId?: string }`，返回 `{ run }`。
   - `PipelineNodeRunRecord` 返回中透出 `humanWait`。
3. **Web Studio（`web/`）**：
   - 新增通用组件 `web/src/components/pipeline/DynamicInputForm.tsx`（按 6 种字段渲染单选/多选/文本/多行文本/数值（带 `min`/`max` 校验）/开关，提交 JSON 给 `POST /respond`）。
   - `PipelineRunView` 根据 `activeNodeRun.humanWait?.kind` 精确切换顶部操作栏与停靠面板：
     - `gate_approval`：展示 **Approve** / **Reject** / Finish / Cancel；
     - `needs_input`：展示问题与 `<DynamicInputForm />`（**Submit**），不展示 Approve；
     - `loop_breaker`：展示熔断原因 + **继续打回**（弹窗默认预填 `originalFeedback` 可编辑）+ **补充指导改判**（Agent 节点），不展示 Approve。

---

## 5. 语义边界

| 情况 | 行为 |
| --- | --- |
| 在 `needs_input` 或 `loop_breaker` 时调用 `POST /approve` | 状态机拒绝，返回 HTTP 409（`PipelineConflictError`） |
| 在 `gate_approval` 时调用 `POST /respond` | 状态机拒绝，返回 HTTP 409 |
| 在 `needs_input` 时用户在右侧 Agent 聊天框直接追问 | 会话正常回复；若 Agent 未调流转工具则保持 `needs_input` 等待表单；若 Agent 认为信息已够直接调用 `pipeline_next({ data })`，则自动清除 `humanWait` 并前进 |
| TS 节点连续两次 `ctx.ask` | 只要 `key` 不同即可串行问多次；之前的副作用需包在 `ctx.step` 内（与 `ctx.waitUntil` 约定一致） |
| TS 节点 `ctx.ask` 后失败并点击 Retry | `preserveStepState: true` 保留已回答的 `asks`，不重复问人；`false` 清空重问 |
| `turn interrupted` 或 `system_fallback` | 自动归入 `needs_input`（默认 `reply` 文本框），用户回复即可唤醒 Agent 补调流转工具 |
| `loop_breaker` 发生在 TS 节点 | 只允许 **继续打回（`reject`）** / **Finish** / **Cancel**，不开放 `respond` |

---

## 6. 实施阶段与测试计划

1. **阶段 1：字段契约与持久化**
   - 新增 `src/pipeline/input-fields.ts`（6 种字段类型、`field.*` 构造器、`validateFieldValues`）。
   - `schema.ts` 新增 `pipeline_node_runs.human_wait` 并生成迁移，更新 `MemoryStore` 与 `PostgresStore`；扩展 `PipelineStepState.asks`。
2. **阶段 2：状态机、引擎与 TS `ctx.ask`**
   - `machine.ts` 接入 `humanWait` 校验、`ask` / `respond` 命令与 `send_user_response` effect；`interrupted` / `system_fallback` 收敛到 `needs_input`。
   - `ts-node.ts` 实现 `ctx.ask` + `AskSignal`，移除 `PipelineTsResult` 的 `request_confirmation`。
   - 升级工具 `pipeline_request_input` 与 `context.ts` prompt 提示；新增 `POST /pipeline-runs/{runId}/respond`。
   - 后端测试：三种 `humanWait` 的动作守卫（`needs_input`/`loop_breaker` 拒绝 `approve`）、6 种字段校验（含 `number` `min`/`max`/`integer`）、Agent `pipeline_request_input → respond → pipeline_next({ data })` 闭环、TS 多次 `ctx.ask` 重放与重启恢复、`loop_breaker` 改判与继续打回。
3. **阶段 3：Web Studio、示例与文档**
   - 实现 `<DynamicInputForm />` 并接入 `PipelineRunView` / `PipelineActionModals`。
   - 更新 `projects/example/` 和 `docs/references/pipeline-sdk.md`。
   - 运行 `bun run check`、`bun run build` 与 `cd web && bun run check`。

---

## 7. 备选方案与取舍

| 方案 | 不采用的原因 |
| --- | --- |
| 在 `Approve` 弹窗动态渲染下游 `input` 表单让人手填 | `needs_input` / `loop_breaker` 时本节点尚未完成工作，强行跳到下一节点语义错误 |
| 拆出 3 个顶层 `PipelineRunStatus` | 看板、统计、Listener 预设和查询过滤都要同步改；用 `waiting_confirmation` + `humanWait` 判别联合更简洁且零破坏 |
| 支持完整 JSON Schema 2020-12 | 嵌套对象/数组/条件校验会让前端表单复杂度失控；6 种固定原语覆盖绝大多数场景且极易维护 |
| TS 节点把回调存内存不走重放 | 服务重启即丢失；复用 `stepState` + 重放模型与 `ctx.step` / `ctx.waitUntil` 完全一致，重启不丢状态 |

---

## 8. 实现说明

- 数据库迁移文件为 `database/migrations/0010_lumpy_exiles.sql`，在添加 `pipeline_node_runs.human_wait` 的同时附带了存量数据回填 SQL（将历史 `pipeline_request_confirmation` 重命名为 `pipeline_request_input`，并为已处于 `waiting_confirmation` 的节点行补齐对应 `human_wait`）。
- `node.human` 支持可选的 `fields`（接受 `field.*` 映射或原始 `PipelineInputField[]`）；`Approve` 弹窗在检测到 `humanWait.fields` 时会动态渲染并校验，通过后合并进下游 `data`。
- Agent 回合被中断（`interrupted`）以及未调用流转工具触发 `system_fallback` 均以 `needs_input`（附带默认 `DEFAULT_REPLY_FIELDS` 文本输入框）停靠，防止用户在没有下游 `data` 的情况下误点 Approve。
- Web Studio 在 Agent 节点的 `needs_input` 场景同时提供会话顶部内联折叠表单与右上角 `Respond` 弹窗，在 TS 节点提供内联表单并在 `Step State` 页签新增 `Human Inputs (ctx.ask)` 状态展示；在 `loop_breaker` 场景点 Reject 会自动预填原打回目标节点与原反馈内容。
