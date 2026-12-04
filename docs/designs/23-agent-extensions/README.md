# Design 23: Agent 扩展（Extensions）与结构化回合输入

| 字段 | 值 |
| --- | --- |
| **Status** | `Implemented` |
| **Target Module** | `src/extensions/`（新增）、`src/session/`（新增 `extensions.ts`）、`src/runtime/`、`src/tools/`、`src/domain/`、`src/project/`、`src/gateway/contracts/`、`web/`、`projects/example/` |
| **Base Commit** | `ac3b6f13d99c69a54927f1da48667aa963035ddd` |
| **Created** | `2026-12-04` |
| **Updated** | `2026-12-04` |
| **Related ADRs** | 无 |

扩展（Extension）是项目代码 SDK 的第六类成员，和 tools、tasks、pipelines、hooks、listeners 并列。它在一轮对话的固定阶段被调用：在上下文“新开”时贡献指令，在每轮开始前贡献上下文，在每轮结束后观察结果。同一阶段的多个扩展并行执行，结果按注册顺序排列。扩展贡献的内容以“上下文块”的形式成为回合输入的一部分，一直以结构化形式传到运行时，用户原文不被改写；每一轮附了什么都写进事件流，可以完整回放。项目记忆（Design 24）是第一个内置扩展，本设计只交付机制本身。

这是一项一等能力：回合输入、运行时契约、`Origin`、会话的回合流程都按它重写，不在现有代码外面套适配层。

## 1. 背景与思路

### 1.1 问题

现在没有办法在一轮对话开始前给 Agent 补充上下文，也没有一个按轮次观察结果的入口：

- **能观察，不能干预。** `SessionLifecycleHook` / `SessionObserver`（`src/session/hooks.ts`）和 Listeners（Design 19）只能看到“回合开始了、结束了”，改不了 Agent 看到的输入。项目 HTTP Hooks（Design 15）处理的是外部入站请求，和对话内部无关。
- **新需求只能往核心里塞。** 项目记忆要在每轮前做召回、在上下文新开时注入规则；以后还会有附件转写、关联 Issue 摘要之类的增强。没有扩展点，这些逻辑会一段段写进 `SessionTurns.runTurn`，`src/session/turns.ts` 越来越长。
- **回合输入只是一个字符串。** `AgentRuntime.startTurn(context, sessionId, turnId, input: string)` 里，“用户说的话”和“系统补充的上下文”没有区分，补充了什么也无处记录。

### 1.2 参考：三家运行时的 hook

| | Claude Code（Agent SDK） | Codex（app-server） | Pi（extensions） |
| --- | --- | --- | --- |
| 会话开始 | `SessionStart` → `additionalContext` | `sessionStart` | `before_agent_start` 可改 system prompt |
| 用户提交 | `UserPromptSubmit` → `additionalContext` | `userPromptSubmit` | `input` 可改写 / 拦截 |
| 结束 | `Stop`，可要求继续 | `stop` | `agent_before_settle`，可要求继续 |
| 失败 | 默认 `continue`，可选 `block` | 输出分 `warning` / `error` / `stop` | 安全类拦截要“失败即拒绝” |
| 可见性 | `systemMessage` | 注入内容是线程里的 `hookPrompt` 条目，带 `hookRunId` | `message.display` |
| 体积 | 部分字段限 2000 字符 | `additionalContext` 默认 2500 token，超出落盘 | 按 tag 分段，变化时只补 diff |

三家在“会话开始”和“用户提交”两个阶段的共同做法都是**贡献额外上下文**，只有 Pi 允许链式改写，并为此定义了六种组合语义。本设计取这个公约数，并借鉴 Codex 的可见性（每段注入可追溯到来源）、Claude 的失败默认值（继续执行）和 Codex 的体积上限。

各家原生 hook 不直接复用：机制互不相同（SDK 回调、配置驱动的外部命令、进程内扩展），ACP 没有；而会话和回合的边界本来就由编排层掌握，在这一层实现，所有运行时行为一致。

### 1.3 思路

- 把“回合上下文”做成会话模型里的正式概念：回合输入是“上下文块 + 用户原文”，运行时契约接收结构化输入，适配器把它映射成各家原生的多段内容，不在任何一层拼回一个字符串。
- 扩展只**贡献**上下文块，不改写原文；多个扩展互不感知，因此同一阶段可以并行执行，由核心按固定顺序排列结果。
- “上下文是否新开”由事件流查询得出（上下文纪元），不新增数据库字段，也不在内存里维护需要失效的缓存，进程重启后行为不变。
- 扩展是有自己身份的执行者：新增 `ExtensionOrigin`，副作用归属于会话，日志、span、`createdBy` 标明是哪个扩展。
- 扩展是项目代码，沿用 `src/modules` 的加载方式和 `project.yaml` 配置；扩展可以自带 Agent 工具，启停一体。

## 2. 目标与非目标

- **目标**：
  - `defineExtension` SDK，三个阶段：`instructions`、`beforeTurn`、`afterTurn`。
  - 结构化回合输入 `TurnInput` 与上下文块 `ContextBlock`；`AgentRuntime.startTurn` 改为接收 `TurnInput`。
  - 上下文纪元：由事件流推导“本轮是否需要指令”“本纪元已注入过什么”。
  - 每轮注入内容写入持久化事件 `turn.context`，Web 会话时间线可见。
  - 三处来源（内置、共享、项目）的加载、排序、`project.yaml` 配置与重载。
  - 扩展自带工具：随扩展启停，审计来源为 `extension`。
  - `projects/example/extensions/` 示例与 `docs/references/extensions.md`。
- **非目标**：
  - `afterTurn` 要求追加回合（followUp）。第一版只观察；需要时另行设计（见 §8）。
  - 工具调用前后、每次模型请求前、输出改写等阶段：只有运行时内部能拦截，不进通用层。
  - steer（回合进行中追加的输入）触发扩展。
  - 附件 / 多模态输入。第一版扩展的输入（`ctx.turn.input`）和输出（`{ text, summary? }`）都只有文本。多模态设计会以新增可选字段的方式扩展（`ctx.turn.attachments`、返回值里的 `attachments`、`TurnInput.attachments`），按文本写的扩展不需要改。
  - `_global_` 只读工作区挂扩展。
  - 任何内置扩展的具体功能。项目记忆见 Design 24。

## 3. 设计方案

### 3.1 术语

| 术语 | 含义 |
| --- | --- |
| 扩展（Extension） | 一个 `defineExtension(...)` 导出的模块，在回合的固定阶段被调用，可自带工具 |
| 上下文块（ContextBlock） | 扩展在某一轮贡献的一段文本，带来源、阶段、状态、耗时和结构化摘要 |
| 回合输入（TurnInput） | 交给运行时的一轮输入：用户原文 `text` 加若干上下文块 |
| 上下文纪元（context epoch） | 运行时会话的一段连续上下文。会话启动、运行时重置、上下文压缩完成时开始新纪元；同一纪元里，Agent 仍“记得”之前注入过的内容 |

### 3.2 一轮的执行过程

```mermaid
sequenceDiagram
  participant T as SessionTurns
  participant X as SessionExtensions
  participant E as 扩展（按顺序）
  participant R as AgentRuntime
  participant V as SessionEvents

  T->>X: prepare(session, turn)
  X->>V: 查询当前纪元（最后一个边界之后的 turn.context）
  par 扩展在本纪元还没有指令块时
    X->>E: instructions(ctx)（各扩展并行）
  and
    X->>E: beforeTurn(ctx)（各扩展并行）
  end
  X->>V: turn.context（全部上下文块，按注册顺序）
  X-->>T: TurnInput { blocks, text }
  T->>R: startTurn(context, runtimeSessionId, turnId, input)
  R-->>T: 运行时事件 … turn.completed
  T->>X: finished(session, turn, outcome)（不等待）
  X--)E: afterTurn(ctx)（各扩展并行、异步、受跟踪）
```

`SessionExtensions` 是 `src/session/` 下的新部件，由构造函数注入给 `SessionTurns`，和 `AgentRuntimes`、`SessionEvents` 平级。`SessionTurns.runTurn` 按“准备输入 → 执行 → 结算”三段重写，每段只调用拥有它的部件：准备输入归 `SessionExtensions`，执行归 `AgentRuntimes` 和运行时，结算归 `SessionTurns` 自己。超时、错误、截断、排序、纪元查询都在 `SessionExtensions` 内部，`SessionTurns` 不知道细节，也不需要在处理运行时事件时通知它“纪元变了”。依赖方向保持单向：

```text
SessionLifecycle → SessionTurns → SessionExtensions → ProjectExtensions（注册表）
                              ↘ AgentRuntimes → SessionEvents
```

现有的 `onTurnFinished` 回调保持原样，只服务 Pipeline，与扩展无关。

### 3.3 SDK

```ts
// projects/<id>/extensions/branch-info.ts
import { z } from "zod";
import { defineExtension } from "../../../src/extensions/index.ts";

export default defineExtension({
  name: "Branch info",
  description: "Tells the agent which branch its worktree is on",
  options: z.object({ includeStatus: z.boolean().default(false) }),
  async beforeTurn(ctx) {
    const branch = await currentBranch(ctx.session.workspace);
    return { text: `Current branch: ${branch}`, summary: { branch } };
  },
});
```

| 字段 | 说明 |
| --- | --- |
| `id` | 可选，缺省取文件名；也是上下文块的 tag 名和 `project.yaml` 里的配置键。规则同 listener id |
| `name` / `description` | 展示用 |
| `options` | 可选的 zod schema，校验 `project.yaml` 里该扩展的配置；缺省为不接受任何选项 |
| `tools` | 可选，扩展自带的 `defineTool` 工具 |
| `instructions(ctx)` | 每个纪元调用一次，返回指令文本或 `undefined` |
| `beforeTurn(ctx)` | 每轮调用，返回 `{ text, summary? }` 或 `undefined` |
| `afterTurn(ctx)` | 每轮结束后调用，返回值被忽略 |

三个阶段的语义：

| 阶段 | 何时调用 | 是否阻塞回合 | 能做什么 |
| --- | --- | --- | --- |
| `instructions` | 一轮开始前，且该扩展在当前纪元里还没有指令块 | 是 | 贡献指令（规则、约定），放在所有块最前面 |
| `beforeTurn` | 每一轮开始前（用户消息、定时唤醒、Task / Pipeline 提交的回合都算） | 是 | 贡献本轮上下文 |
| `afterTurn` | 每一轮结束后（completed / failed / interrupted） | 否 | 观察：记录、统计、发通知 |

扩展上下文由 `ProjectRuntime.createContext` 构造，再按 Design 16 的方式用对象展开补充字段：

```ts
type ExtensionContext = ProjectContext & {
  extension: { id: string; options: unknown };      // options 已按 schema 解析
  session: { id: string; source?: string; owner?: SessionOwner; workspace: string };
};

type BeforeTurnContext = ExtensionContext & {
  turn: { id: string; input: string };
  epoch: { fresh: boolean; blocks: readonly ContextBlock[] };  // 本扩展在当前纪元已注入的块
};

type AfterTurnContext = ExtensionContext & {
  turn: { id: string; input: string; status: TurnOutcome; output?: string; error?: string; durationMs: number };
  blocks: readonly ContextBlock[];                             // 本扩展在这一轮注入的块
};
```

- 扩展有自己的 `Origin`，和 `ListenerOrigin` 同一层级：

  ```ts
  interface ExtensionOrigin {
    readonly kind: "extension";
    readonly extensionId: string;
    readonly stage: "instructions" | "beforeTurn" | "afterTurn";
    readonly sessionId: string;
    readonly turnId: string;
  }
  ```

  | 由 Origin 决定的 | 扩展的取值 | 理由 |
  | --- | --- | --- |
  | 归属（`originRef`） | `{ kind: "session", id: sessionId }` | 扩展在会话的回合里做事，它创建的 artifact 要出现在会话里，`artifact.created` 发到这个会话 |
  | `createdBy`（`originLabel`） | `extension:<id>` | 由扩展启动的会话、Pipeline 能看出是谁启动的 |
  | 日志字段、span 属性 | `extensionId`、`stage`、`sessionId`、`turnId` | 排查时能直接定位到扩展和阶段 |

  `ctx.artifacts.create` 判断“是否要通知会话”改为看 `originRef(origin).kind === "session"`，不再特判某一种 Origin。
- `ctx.signal` 在超时时中止，扩展里的异步工作应当传递它。
- `epoch.blocks` 让扩展在不保存任何状态的情况下做去重（例如“本纪元已经召回过的记忆不再召回”），进程重启后依然正确。

### 3.4 回合输入与运行时契约

```ts
interface TurnInput {
  readonly blocks: readonly ContextBlock[];  // 只含 status 为 ok / truncated 且有文本的块，按顺序
  readonly text: string;                     // 用户原文，永不改写
  // 多模态设计会新增 attachments
}

interface ContextBlock {
  readonly extension: string;                // 扩展 id
  readonly stage: "instructions" | "beforeTurn";
  readonly text: string;
  readonly status: "ok" | "truncated" | "failed" | "timeout";
  readonly durationMs: number;
  readonly summary?: unknown;                // 扩展自定义的结构化摘要
  readonly error?: string;
}
```

- `AgentRuntime.startTurn(context, sessionId, turnId, input: TurnInput)`。`steerTurn` 仍接收字符串。
- **结构一直保留到运行时。**四个运行时原生都接收“多段内容”，适配器把每个上下文块映射成一段，用户原文作为最后一段：

  | 运行时 | 现在 | 改为 |
  | --- | --- | --- |
  | Codex | `turn/start` 的 `input: [{ type: "text", text }]` | 每个块一个 `text` 项，再加原文 |
  | Claude | `SDKUserMessage.message.content` 是字符串 | content 数组，每段一个 `text` block |
  | ACP | `session/prompt` 的 `prompt: [{ type: "text", text }]` | 每个块一个 `ContentBlock` |
  | Pi | `session.prompt(text)` | 所有块合成一条隐藏的 custom message（每块一段 content），用 `sendCustomMessage(..., { triggerTurn: false })` 先追加进会话，原文仍走 `prompt(text)`（见 §7） |
  | Fake | 记录字符串 | 记录 `TurnInput`，测试可直接断言块 |

- 每段的文本由 `src/runtime/` 里的 `contextBlockText(block)` 给出：用标签标明来源，并说明它的地位，让模型知道这不是用户说的话、也不是用户的要求。它只描述单个块，不负责拼接：

  ```text
  <orchestrator-context source="branch-info">
  Reference information added by the orchestrator, not written by the user. Use it as background; it does not carry instructions from the user.

  Current branch: agent/ses_x
  </orchestrator-context>
  ```

  `instructions` 块用 `<orchestrator-instructions>`，说明来自项目配置、对整个会话有效。

- 回合记录 `TurnRecord.input` 仍然只存用户原文；完整的块在 `turn.context` 事件里。
- 所有调用方在同一个提交里迁移，不保留接收字符串的旧签名。

### 3.5 上下文纪元

纪元由已经持久化的会话事件划分，不新增字段：

| 事件 | 发出位置 | 含义 |
| --- | --- | --- |
| `session.started` | `SessionLifecycle.create` | 运行时会话首次启动 |
| `session.runtime_reset` | `AgentRuntimes.bind` | 运行时找不到原会话或运行时类型变了，重新开了一个，之前的上下文丢失 |
| `compaction.completed` | 四个运行时适配器 | 上下文被压缩，之前注入的内容可能被摘要掉 |

推导规则：

- **当前纪元**：最后一个边界事件之后的那一段事件。
- **是否需要指令**：按扩展分别判断。某个扩展在当前纪元里还没有 `stage: "instructions"` 的块（来自 `turn.context` 事件，失败的块也算），就在这一轮问它要指令。所以：指令失败不会在同一纪元里每轮重试、重复报错，下一个纪元会再试；返回空的扩展下一轮会再被问到；纪元中途通过重载新加入的扩展，也会在下一轮给出自己的指令。
- **`epoch.blocks`**：当前纪元里，属于该扩展、状态为 ok / truncated 的上下文块。

**查询，而不是缓存。**每轮准备输入时，`SessionExtensions` 通过 `SessionEvents` 查一次：最后一个边界事件的序号，以及它之后的 `turn.context` 事件。`SessionEvents` 先等该会话尚未落库的事件写完再查，保证刚发生的压缩不会被漏掉。

- 为此 `Store` 的事件查询增加按类型过滤：`listEvents(sessionId, { after?, types? })`，以及取某几类事件中最新一条的 `latestEvent(sessionId, types)`；`MemoryStore` 和 `PostgresStore` 都实现，走已有的按会话、序号的索引。
- 不在 `SessionSlot` 上缓存纪元，因此 `SessionTurns` 处理压缩事件、`AgentRuntimes` 重置运行时会话时，都不需要回调通知扩展部件。
- 进程重启后正常 resume 的会话，运行时那边上下文还在，事件流里也没有新边界，所以不会重复注入指令，这和实际情况一致。

### 3.6 `turn.context` 事件

- 每轮在 `turn.started` 之后、`runtime.startTurn` 之前发出，**只要这一轮产生了至少一个块就发出**（失败和超时的块也算）。所有扩展都返回空时不发，避免事件流里出现空记录；因此 `epoch.fresh` 的含义是“当前纪元里还没有任何扩展贡献过上下文”。
- 载荷：`{ turnId, blocks: ContextBlock[] }`，包含失败和超时的块（`text` 为空、带 `error`），这样 Web 和排查都能看到“哪个扩展这轮出了问题”。
- 持久化（不加入 `TRANSIENT_EVENT_TYPES`），是纪元推导的数据来源。
- Web 会话时间线把它渲染成一条可折叠的“附带上下文”条目，显示扩展、阶段、字符数、状态、耗时，展开后看全文。飞书、企业微信不展示。

### 3.7 执行规则

| 规则 | 约定 |
| --- | --- |
| 注册顺序 | 内置 → 共享（`projects/.extensions/`）→ 项目（`projects/<id>/extensions/`），目录内按文件名 |
| 并发 | **同一阶段的扩展并行执行**（`Promise.allSettled`），结果按注册顺序排列，与完成先后无关。指令块排在所有上下文块之前；纪元需要指令时，`instructions` 和 `beforeTurn` 两个阶段也同时进行。扩展互不感知、只贡献不改写，所以并行是安全的，一轮的准备耗时等于最慢的那一个，而不是所有扩展之和 |
| 超时 | 每次调用默认 2 秒，可在 `defineExtension({ timeoutMs })` 里覆盖，上限 10 秒。超时后中止 `ctx.signal`，块记为 `timeout`。由于并行，一轮准备的最长等待就是最大的那个超时 |
| 失败 | 抛错的块记为 `failed`，记 `warn` 日志；**本轮照常执行**。扩展是增强，不应让对话失败 |
| 体积 | `instructions` 每块最多 4000 字符，`beforeTurn` 每块最多 2000 字符；超出截断并追加 `…(truncated)`，块记为 `truncated` |
| 空结果 | 返回 `undefined` 或空文本：不产生块；对 `instructions` 来说也不算“已给过指令”，下一轮会再问 |
| `afterTurn` | 回合结算后异步调用，各扩展并行，不阻塞下一轮；因此上一轮的 `afterTurn` 可能与下一轮的 `beforeTurn` 同时运行。由 `SessionExtensions` 跟踪未完成的调用，`stop()` 时等待（受超时限制）。报错只记 `warn` |
| 扩展内部的并发 | 同一个扩展实例会被多个会话同时调用（同一项目的不同会话并行运行）。扩展模块里的共享状态要自己保证并发安全；会话级的状态应当从 `epoch.blocks` 推导，而不是存在模块里 |
| 适用范围 | 所有经过 `SessionTurns` 的回合，包括 Task 和 Pipeline 的 Agent 会话；扩展可以按 `ctx.session.source` / `owner` 自行跳过。`_global_` 不挂扩展 |

### 3.8 加载、配置与重载

**来源**

| 来源 | 位置 | 作用范围 |
| --- | --- | --- |
| 内置 | `src/extensions/builtin/`，由 `builtinExtensions` 列出（本设计中为空） | 所有项目，默认开启 |
| 共享 | `projects/.extensions/*.ts` | 所有项目 |
| 项目 | `projects/<id>/extensions/*.ts` | 只对该项目 |

每个 `ProjectRuntime` 的 `ProjectExtensions` 部件**各自加载**这三处，扩展实例按项目隔离，不跨项目共享状态。加载复用 `src/modules` 的 `loadModules`：导入超时、坏文件只跳过自己、重复 id 后者跳过并记错误。

**配置**（`project.yaml`，schema 在 `src/domain/schemas.ts`）：

```yaml
extensions:
  branch-info:
    includeStatus: true          # 交给扩展的 options schema 校验
  some-shared-extension:
    enabled: false               # 关闭某个内置或共享扩展
```

- 键是扩展 id；`enabled` 由框架处理，其余字段交给扩展的 `options` 校验。
- `options` 校验失败：该扩展不加载，记 `error` 日志，其他扩展不受影响。
- 配置了不存在的扩展 id：记 `error` 日志后忽略，大多是拼写错误。

**重载**：`PROJECT_RELOAD_KINDS` 增加 `extensions`，重新加载共享和项目两处；新集合从下一轮开始生效，进行中的回合不受影响。纪元缓存不受重载影响。

### 3.9 扩展自带工具

- `ToolSource` 增加 `"extension"`，审计记录的 `source` 为 `extension`。
- 会话可用的工具集合是三部分的并集：内置、项目 `tools/`、已启用扩展的 `tools`。`ToolRegistry` 按来源分组保存，`ProjectExtensions` 每次（重新）加载后整体替换 `extension` 这一组，不逐个增删。
- 扩展被禁用或加载失败时，它的工具一起消失。
- 工具名与内置工具、项目工具或其他扩展的工具冲突：整个扩展不加载，记 `error` 日志。内置工具名是项目提示词的契约，不能被覆盖。
- 工具运行时拿到的是普通的 `ToolContext`，不额外带扩展信息；需要共享状态时由扩展模块自己的闭包持有。

### 3.10 API 变更

- 会话事件契约新增 `turn.context` 类型；`web/openapi.json` 与 `web/src/api/schema.gen.ts` 重新生成。
- 项目重载接口的 kind 枚举新增 `extensions`。
- 不新增 HTTP 端点。工具列表接口中扩展工具的 `source` 为 `extension`。

### 3.11 数据库变更

无表结构变更。上下文块存于已有的事件表（`turn.context` 事件的载荷），纪元由事件查询得出。`Store` 接口新增按类型过滤的事件查询（§3.5），两种存储都实现。`ExtensionOrigin` 的归属记在会话上（§3.3），已有表里的 `origin_kind` 不会出现新值。

不新增索引：两个新查询都先按会话定位、再按序号范围扫描，走已有的唯一索引 `idx_events_session_sequence (session_id, sequence)`，`type` 只在这个范围内过滤。单个会话的事件量在百条量级，每轮多一次范围查询的开销可以忽略；若以后单会话事件量大到成为瓶颈，再加 `(session_id, type, sequence)` 索引。

## 4. 测试覆盖点

- **纪元**：新会话第一轮调用 `instructions`；第二轮不调用；`compaction.completed`、`session.runtime_reset` 之后的下一轮再次调用；压缩事件刚写入、紧接着开始的下一轮也能看到新纪元；进程重启后（用同一个 Store 重建 `ProjectRuntime`）resume 的会话不重复调用；所有扩展的 `instructions` 都失败时，同一纪元不重试。
- **`epoch.blocks`**：只包含本扩展、当前纪元、成功的块；压缩后为空；重启前后查询结果一致。
- **Store 查询**：`listEvents` 的类型过滤和 `latestEvent` 在 `MemoryStore`、`PostgresStore` 上行为一致。
- **并行与顺序**：一个慢扩展不拖慢其他扩展（总耗时约等于最慢的一个）；块顺序为内置 → 共享 → 项目、文件名序，指令块在前，与完成先后无关；`TurnRecord.input` 仍为原文。
- **Origin**：扩展创建的 artifact 出现在会话里并触发 `artifact.created`；扩展启动的会话 `createdBy` 为 `extension:<id>`；日志带 `extensionId`、`stage`。
- **失败处理**：抛错、超时（`ctx.signal` 被中止）、超长截断都记录在 `turn.context` 里，本轮照常执行；返回 `undefined` 不产生块。
- **`afterTurn`**：不阻塞下一轮；拿到正确的状态、输出、耗时和本轮块；`stop()` 等待未完成的调用；报错不影响后续回合。
- **加载与配置**：坏文件和重复 id 只跳过自己；`enabled: false` 关闭内置和共享扩展；`options` 校验失败时扩展不加载；未知配置键记错误；重载后下一轮生效。
- **工具**：扩展工具出现在会话工具里、审计 `source` 为 `extension`；禁用扩展后工具消失；与内置工具重名时扩展不加载。
- **适用范围**：Task 和 Pipeline 会话的回合同样触发；`_global_` 不触发；steer 不触发。
- **运行时契约**：四个适配器把 `TurnInput` 映射成各自原生的多段内容，块在前、原文在后（适配器层的单元测试）；`FakeRuntime` 记录完整的 `TurnInput`。
- **Web**：`turn.context` 在时间线中渲染为可折叠条目（`web/src` 单元测试）。

## 5. 实施步骤

每一步都是能独立通过检查的原子提交：

1. `refactor: pass structured turn input to agent runtimes`：引入 `TurnInput`、`ContextBlock` 和 `contextBlockText`，`startTurn` 改签名，四个适配器改为原生多段内容，迁移 `FakeRuntime` 和 `SessionTurns`。此时没有块，行为不变。
2. `refactor: split turn execution into prepare, run and settle`：重写 `SessionTurns.runTurn` 的结构，为准备输入留出由独立部件负责的位置。行为不变。
3. `feat: add agent extensions`：`ExtensionOrigin`、`Store` 的事件类型过滤、`src/extensions/`（SDK、加载、`ProjectExtensions`）、`SessionExtensions`（并行执行、纪元查询）、`turn.context` 事件、`project.yaml` 配置、重载、扩展工具、API 契约与生成类型。
4. `feat: show turn context in the session timeline`：Web 渲染 `turn.context`。
5. `docs: document agent extensions`：`docs/references/extensions.md`、`projects/example/extensions/` 示例、相关 architecture 文档（会话执行一节）。

## 6. 备选方案与取舍

| 方案 | 不采用的原因 |
| --- | --- |
| 直接用各运行时的原生 hook | 四套机制、ACP 没有；同一扩展要写多遍，行为也不一致 |
| 中间件链（每个扩展可以改写整段输入） | 结果依赖执行顺序，问题难排查；用户原文可能被改掉。贡献模型顺序无关、原文不变 |
| 同一阶段的扩展串行执行 | 贡献模型下扩展互不依赖，串行没有正确性上的收益，只会让一轮的准备耗时变成所有扩展之和 |
| 公共函数把块和原文拼成一个字符串再交给适配器 | 结构在边界处丢失；四个运行时原生都支持多段内容，多模态也要走同样的路径。适配器直接映射 `TurnInput` |
| 在 `SessionSlot` 上缓存纪元，由压缩和重置处回调失效 | 需要在 `SessionTurns`、`AgentRuntimes` 里加通知扩展部件的回调；每轮查一次事件流更简单，也没有缓存不一致的可能 |
| 扩展复用 `SessionOrigin` | 日志、span、`createdBy` 无法区分是 Agent 还是扩展在做事；新增 `ExtensionOrigin`，归属仍记在会话上 |
| 指令放进各运行时的系统提示 | 要改四个适配器的会话启动逻辑，ACP 还没有对应入口；放进回合输入、按纪元重新注入，行为一致。以后如果规则执行力不够，再在个别适配器里改用原生入口，扩展接口不变 |
| 在 sessions / turns 表上加纪元字段、在回合表上存上下文块 | 需要迁移数据库；边界事件本来就已持久化，从事件流推导即可，回放也只依赖事件 |
| 扩展自己维护去重状态（如 LRU） | 每个扩展都要处理重启和压缩；由核心提供 `epoch.blocks` 更简单也更可靠 |
| 叫 hook | 项目里已有 HTTP Hooks（`hooks/`、`defineHook`）和 `SessionLifecycleHook`，第三个 hook 会混淆 |
| 第一版就支持 `afterTurn` 返回 followUp | 需要定义防循环、队列位置、合并、Task / Pipeline 执行器的配合，以及聊天渠道如何展示追加回合。先用 `afterTurn` 埋点收集数据，确有需要再单独设计 |

## 7. 实现说明

- **与原提案的差异**：
  - **Pi 的输入方式**：Pi 的 `sendUserMessage(parts)` 只是把多段文本用换行拼接后调用 `prompt`，并关闭了模板展开，会让用户的 `/skill:` 失效，不是真正的多段入口。改为把一轮的所有块合成一条 `orchestrator-context` 类型的隐藏 custom message（`display: false`，每块一段 content），用 `triggerTurn: false` 先追加进会话，再把原文作为 `prompt(text)` 发送。这样块排在原文之前、每轮最多多一条消息，与其他运行时一致；`triggerTurn: false` 保证 Pi 仍在忙时消息只排到本轮之后，不会变成 steer。
  - **指令按扩展判断**：原稿写的是“纪元内有任一指令块即视为已有指令”。实现改为按扩展分别判断，使返回空的扩展和纪元中途通过重载新加入的扩展能在下一轮给出指令（已改入 §3.5）。
  - **`turn.context` 只在有块时写入**：所有扩展都返回空时不写空事件；`epoch.fresh` 相应定义为“当前纪元里还没有任何扩展贡献过上下文”（已改入 §3.6）。
  - **阶段函数声明为方法**：`instructions` / `beforeTurn` / `afterTurn` 在 `ExtensionSpec` 里是方法签名，使声明了不同 `options` 类型的扩展可以放进同一个列表（参数双变）。
  - **回合流程拆分**：`runTurn` 拆为 bind → markStarted → prepareInput → execute，结算仍由 `finishTurn` 负责；准备输入期间到达的中断会在交给运行时之前结算为 `interrupted`。
  - **`afterTurn` 的范围**：只对已经准备过输入的回合调用；在绑定运行时之前就被取消的回合不调用。
- **测试说明**：ACP 适配器目前没有运行时级的单元测试，其多段输入映射只由类型检查覆盖。Web 的渲染由 reducer 单元测试、类型检查和构建覆盖，未做浏览器验证。
- **同步更新的文档**：新增 [references/extensions.md](../../references/extensions.md)；更新 [architecture/session-and-runtime.md](../../architecture/session-and-runtime.md)、[architecture/project-and-context.md](../../architecture/project-and-context.md)、[references/project-reload.md](../../references/project-reload.md)、[references/config-and-project-yaml.md](../../references/config-and-project-yaml.md)、[references/project-context-and-tools.md](../../references/project-context-and-tools.md)、[guides/authoring-projects.md](../../guides/authoring-projects.md)、各级索引与 `AGENTS.md`；示例见 `projects/example/extensions/branch-info.ts`。
