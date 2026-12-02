# Design 21: Pipeline 人工停靠建模与结构化问询（`approval` / `input`）

| Field | Value |
| --- | --- |
| **Status** | Accepted |
| **Target Module** | `src/pipeline/`（新增 `input-fields.ts`，改动 `types.ts`、`machine.ts`、`engine.ts`、`ts-node.ts`、`sdk.ts`、`context.ts`、`loader.ts`）、`src/tools/builtin/pipeline-node.ts`、`src/persistence/`、`src/gateway/`、`web/`、`projects/example/` |
| **Date** | 2026-12-01 |

---

## 1. 背景与动机

### 1.1 问题

原先所有需要人工介入的停靠点都挤在同一个状态 `waiting_confirmation` 和同一个主按钮 **Approve**（`POST /approve` → 直接 `advance()` 进入下一节点）下，本质不同的场景混在一起：

1. **闸门审批（`gate: "manual"` 的 `pipeline_next` / `node.human`）**：当前节点已经完成工作并准备好交接数据，人工只需决定放行还是打回。
2. **中途问询（`pipeline_request_confirmation`、被中断的 turn、`system_fallback`）**：当前节点**尚未完成工作**，也没有产出下游节点声明的 `input` 数据。用户一点 Approve，状态机直接跳过本节点去 `advance()`，下游一校验 `input` 立即报错；即便下游没有 `input`，跳过未完成的工作在语义上也是错的。
3. **循环熔断（`system_loop_breaker`）**：节点试图 `pipeline_prev` 打回上游但达到 `maxLoops` 上限，同样没有前进用的 `data`，点 Approve 必然报错。

此外，TS（code）节点只能通过返回 `action: "request_confirmation"` 中断退出，无法像 `ctx.step` / `ctx.waitUntil` 一样在运行中途向人要结构化信息并拿到返回值继续往下跑。

### 1.2 思路

把停靠原因显式建模。人工能做的事只取决于一个问题：**节点有没有一个可以批准的提议？**

> - **`approval`**：节点提出了“接下来怎么走”的提议（`proposal`），人工批准即执行该提议：`next` 是把工作交给下一节点，`prev` 是执行被熔断拦下的打回。
> - **`input`**：节点还没完成工作，缺一个答案。人工只能回答（`respond`），答案交回当前节点继续执行；这时没有可批准的东西，`approve` 一律拒绝。

循环熔断因此不再是第三种特殊状态，而是“待批准的 `prev` 提议”：批准就是允许打回，不再出现“点 Reject 表示放行打回”这种语义反转。

---

## 2. 目标与非目标

### 目标

1. 将等待人工的停靠显式拆为两种判别类型 `approval`（带 `proposal`）与 `input`，前后端各自有明确的动作集与 UI。
2. 定义一套跨 Agent、TS 代码节点、后端校验与前端动态表单共享的 6 种固定字段 Schema（`select`、`multi_select`、`text`、`textarea`、`number`（支持 `min` / `max` / `integer`）、`boolean`）。
3. Agent 提问工具与动作名统一为 **`pipeline_request_input`**；人工提交表单后，校验过的 JSON 作为一条用户消息注入当前会话并恢复 `running`，由 Agent 自己产出下游 `data` 并调用流转工具。
4. TS 节点提供持久化可重放的 `const result = await ctx.ask(key, spec)`；移除 `PipelineTsResult` 的 `request_confirmation` 返回值。
5. Agent 节点的提议（`next` 或被拦下的 `prev`）可以被人工 **Revise**：带反馈退回给 Agent 重新决策。
6. 状态名改为 `waiting_human`：它涵盖审批、问询和熔断，“confirmation”只是其中之一。

### 非目标

- 不引入完整 JSON Schema 2020-12 通用表单引擎（避免嵌套对象、条件联动、`oneOf` 等复杂度）。
- 不新增多个顶层 `PipelineRunStatus`（看板、统计、Listener 仍统一用 `waiting_human` 聚合所有待人工处理的运行）。
- 不做多轮并发提问队列：同一节点运行一次只挂起一个 `humanWait`。

---

## 3. 停靠场景与动作

| `humanWait` | 进入来源 | 允许的人工动作 |
| --- | --- | --- |
| `approval` + `proposal.action: "next"` | `gate: "manual"` 的 `pipeline_next`；进入 `node.human` | `approve`（交接给下一节点，`node.human` 可附带表单）、`revise`（仅 Agent 节点）、`reject`、`finish`、`cancel` |
| `approval` + `proposal.action: "prev"` | `system_loop_breaker`（`pipeline_prev` 达到 `maxLoops`） | `approve`（允许打回，人工批准不受熔断限制）、`revise`（仅 Agent 节点，让 Agent 改判）、`reject`、`finish`、`cancel` |
| `input` | Agent `pipeline_request_input`、TS `ctx.ask`、turn `interrupted`、`system_fallback` | `respond`、`reject`、`finish`、`cancel`（**禁止 `approve` / `revise`**） |

`reject`（人工打回上游）在任何等待中都可用，只受节点的 `allowPrev` / `prevTargets` 约束；在被拦下的 `prev` 提议上，默认目标是提议的目标节点。

---

## 4. 详细设计

### 4.1 停靠模型与持久化

`PipelineNodeRunRecord` 新增可空判别联合字段 `humanWait`，节点处于 `waiting_human` 时必有：

```ts
export type PipelineProposal =
  | {
      readonly action: "next";
      /** 交接内容所在的记录：manual gate 时是节点自己的 pipeline_next，node.human 时是上游交给它的记录。 */
      readonly recordId?: string;
      /** 仅 node.human：批准时填写的表单，合入下一节点的 data。 */
      readonly fields?: readonly PipelineInputField[];
    }
  | {
      readonly action: "prev";
      /** 被熔断拦下的 pipeline_prev 的记录。 */
      readonly recordId: string;
      readonly targetNodeId: string;
      readonly loop: { readonly edge: string; readonly count: number; readonly max: number };
    };

export type PipelineHumanWait =
  | { readonly kind: "approval"; readonly summary: string; readonly proposal: PipelineProposal }
  | {
      readonly kind: "input";
      readonly summary: string;
      readonly question: string;
      readonly fields: readonly PipelineInputField[];
      /** 仅 TS 节点 ctx.ask(key, ...)。 */
      readonly askKey?: string;
    };
```

提议只保存记录 ID，不复制交接内容：交接内容（`summary`、`content`、`data` 等）已经在 action record 里，Web 也是从记录里展示的。批准时引擎按 `proposal.recordId` 读出记录的 `context` 交给状态机，不再在记录里“反查最后一条带内容的记录”。

持久化：

1. `pipeline_node_runs` 新增可空列 `human_wait jsonb`。
2. `PipelineStepState` 新增 `asks?: Record<string, PipelineAskAnswer>`，复用 `step_state` 列。只记录已回答的问题：

```ts
export interface PipelineAskAnswer {
  readonly answeredAt: string;
  readonly actorId?: string;
  readonly values: Record<string, unknown>;
}
```

3. `node.human` 的 `fields` 属于节点拓扑，进入 `PipelineNodeSnapshot`（参与 `topologyHash`）；状态机进入人工节点时直接从快照读取。

节点离开 `waiting_human`（批准、回答、退回、打回、Agent 直接推进或流程结束）时清空 `humanWait`。

### 4.2 统一的固定字段 Schema（`src/pipeline/input-fields.ts`）

前后端、Agent 工具和 TS `ctx.ask` 共享 6 种字段原语（`select` 可选 `allowOther`；`number` 可选 `min` / `max` / `integer`；各字段可选 `defaultValue`，`required` 默认 `true`）。

- **默认字段**：Agent 只传 `question` 不传 `fields`，或 `interrupted` / `system_fallback` 时，使用单字段 `[{ name: "reply", label: "Reply", type: "textarea", required: true }]`。
- **共享校验器**：`validateFieldValues(fields, rawValues)` 统一校验必填、类型、数值范围与枚举值，失败抛 `PipelineValidationError`（HTTP 400）。

### 4.3 TS 节点：`await ctx.ask(key, spec)`

`src/pipeline/sdk.ts` 导出字段构造器 `field`（`field.select`、`field.multiSelect`、`field.text`、`field.textarea`、`field.number`、`field.boolean`），调用处既有编译期类型推导，运行时又产出标准的 `PipelineInputField[]`：

```ts
const { title, env, replicas } = await ctx.ask("release-confirm", {
  summary: "确认发布参数",
  question: "请填写本次发布标题、副本数并选择目标环境。",
  fields: {
    title: field.text("发布标题"),
    env: field.select("目标环境", ["staging", "prod"]),
    replicas: field.number("副本数", { min: 1, max: 20, integer: true, defaultValue: 2 }),
  },
});
// 静态类型：{ title: string; env: "staging" | "prod"; replicas: number }
```

执行机制与 `ctx.waitUntil` 对称：

1. `ctx.ask(key, spec)`：若 `stepState.asks[key]` 已有回答，校验后直接返回；否则抛出内部 `AskSignal`。
2. `runTsNode` 捕获 `AskSignal`，返回 `{ kind: "ask", askKey, summary, question, fields, stepState }`；引擎提交 `ask` 命令，节点进入 `waiting_human`（`input` 等待，带 `askKey`）。
3. 人工 `respond` 后，状态机把校验后的 `values` 写入 `stepState.asks[askKey]`，节点重新 `queued`。
4. 调度器重新执行 handler：已完成的 `ctx.step` / `ctx.waitUntil` / 之前的 `ctx.ask` 全部命中，当前 `ctx.ask` 返回答案。

### 4.4 Agent 节点：`pipeline_request_input`、`revise`

- 工具参数：`{ summary, question, fields?, content?, artifacts?, metadata? }`（不再有顶层 `data` 和 `options`）。
- `respond` 与 `revise` 都通过状态机 effect `{ kind: "resume_agent", sessionId, reply }` 恢复 Agent。`reply` 是结构化数据（`{ kind: "input", question, values }` 或 `{ kind: "revise", proposal, feedback }`），由 `context.ts` 的 `humanReplyMessage` 写成用户消息，与其他 prompt 文本放在一起；引擎用 `startAgentTurn` 发出，新 turn 的完成检测、漏调提醒与失败处理照常生效。

```text
[Human Response]
Question: <question>
Response (JSON):
```json
{ "scope": "仅改前端", "replicas": 3 }
```
Continue this node and invoke the appropriate pipeline flow action when you are done.
```

### 4.5 状态机命令、API 与前端 UI

1. **状态机命令（`src/pipeline/machine.ts`）**，都先通过 `waitingFor(state)` 取得等待（运行不在等待人工或没有 `humanWait` 时返回 409）：
   - `approve`：仅 `approval`。`next`：`node.human` 声明了 `fields` 时先校验并合入 `data`，然后 `advance()`；`prev`：以人工身份执行 `routeBack()`，不受熔断限制。动作记为 `human_approve`。
   - `revise`：仅 `approval` 且为 Agent 节点，`feedback` 必填；记为 `human_revise`，恢复 Agent。
   - `respond`：仅 `input`。校验 `values`；有 `askKey` 时写入 `stepState.asks` 并置 `queued`，否则恢复 Agent。记为 `human_respond`。
   - `reject`：任何等待；默认目标为被拦下的 `prev` 提议的目标。
2. **HTTP API（`src/gateway/`）**：
   - `POST /api/v1/pipeline-runs/{runId}/respond`，请求体 `{ values, actorId? }`。
   - `POST /api/v1/pipeline-runs/{runId}/revise`，请求体 `{ feedback, actorId? }`。
   - `PipelineNodeRunRecord` 返回中透出 `humanWait`；`PipelineNodeSnapshot` 透出 `fields`。
3. **Web Studio（`web/`）**：
   - 通用组件 `DynamicInputForm` 按 6 种字段渲染表单。
   - `PipelineRunView` 按 `humanWait` 切换操作栏与停靠横幅：`approval/next` 显示 Approve / Revise（Agent）/ Reject；`approval/prev` 显示熔断信息与“允许打回” / “让 Agent 改判”（Agent）/ Reject；`input` 显示问题与表单。

---

## 5. 语义边界

| 情况 | 行为 |
| --- | --- |
| 在 `input` 时调用 `approve` 或 `revise` | 409（`PipelineConflictError`） |
| 在 `approval` 时调用 `respond` | 409 |
| 在 TS 节点或 `node.human` 上调用 `revise` | 409：只有 Agent 能改自己的提议 |
| `waiting_human` 但没有 `humanWait` | 所有人工动作 409（只会出现在异常数据上，直接失败而不猜测） |
| 等待时用户在右侧 Agent 会话里直接追问 | 会话正常回复；Agent 若调用流转工具则按该动作推进并清除 `humanWait`，否则保持等待 |
| TS 节点连续两次 `ctx.ask` | `key` 不同即可串行多次；之前的副作用需包在 `ctx.step` 内 |
| TS 节点 `ctx.ask` 后失败并 Retry | `preserveStepState: true` 保留已回答的 `asks`，不重复问人；`false` 清空重问 |
| 被拦下的 `prev` 发生在 TS 节点 | 可 Approve（允许打回）/ Reject / Finish / Cancel，没有 Revise |

---

## 6. 实施与测试

- `tests/pipeline-machine.test.ts`：两类等待的动作守卫、manual gate 与熔断分别生成的提议、批准 `prev` 越过熔断、`revise` 恢复 Agent 及其限制、`respond` 恢复 Agent 与 TS 重放、人工节点表单合入。
- `tests/pipeline.test.ts`：Agent `pipeline_request_input → respond → pipeline_next({ data })` 闭环、TS 多次 `ctx.ask` 重放、熔断后 `revise` 让 Agent 改判、HTTP `respond` / `revise` / `approve` 的状态码。
- `tests/pipeline-input-fields.test.ts`、`tests/pipeline-context.test.ts`：字段校验与回复消息。

---

## 7. 备选方案与取舍

| 方案 | 不采用的原因 |
| --- | --- |
| 在 Approve 弹窗动态渲染下游 `input` 表单让人手填 | `input` 等待时本节点尚未完成工作，强行跳到下一节点语义错误 |
| 三种等待 `gate_approval` / `needs_input` / `loop_breaker`（本设计的第一版） | 熔断本质是“待批准的打回”。单列一类后，放行打回只能借用 Reject，语义反了；批准时还要从记录里反查交接内容 |
| 在 `humanWait` 里内联交接内容 | 与 action record 重复，`content` 可能很大；只存 `recordId` 足够 |
| 拆出多个顶层 `PipelineRunStatus` | 看板、统计、Listener 预设和查询过滤都要同步改；`waiting_human` + `humanWait` 更简洁 |
| 支持完整 JSON Schema 2020-12 | 前端表单复杂度失控；6 种固定原语覆盖绝大多数场景 |
| TS 节点把回调存内存不走重放 | 服务重启即丢失；复用 `stepState` + 重放模型与 `ctx.step` / `ctx.waitUntil` 一致 |

---

## 8. 实现说明

- 迁移 `database/migrations/0010_magical_quasimodo.sql` 添加 `pipeline_node_runs.human_wait`，并回填存量数据：历史 `pipeline_request_confirmation` 改名为 `pipeline_request_input`；已在等待的人工节点和 manual gate 回填为 `approval/next`（`recordId` 取触发记录或最后一条 `pipeline_next`），其余（包括熔断）回填为带默认 `reply` 字段的 `input`；最后把存储的 `waiting_confirmation` 状态改为 `waiting_human`。回填为 `input` 的熔断在 Agent 节点上回答即恢复 Agent；在 TS 节点上回答会 409，用 Reject / Finish / Cancel 处理。
- 第一版实现采用三种等待，随后按第 7 节的理由重构为 `approval` / `input`，并新增 `revise`；两版之间迁移 0010 尚未在任何环境执行，因此直接重新生成。
- Web Studio 在 Agent 节点的 `input` 等待同时提供会话顶部内联表单与右上角 Respond 弹窗；TS 节点提供内联表单，并在 `Step State` 页签展示已回答的 `ctx.ask`。
