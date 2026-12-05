# Agent 扩展（Extensions）

| 字段 | 值 |
| --- | --- |
| **对应源码** | `src/core/extensions/`、`src/core/session/extensions.ts`、`src/domain/turn.ts` |
| **相关文档** | [Design 23](../designs/23-agent-extensions/README.md) · [Session 与 Agent Runtime](../architecture/session-and-runtime.md) · [ProjectContext 与 Agent 工具](project-context-and-tools.md) |

扩展是参与每一轮对话的项目代码：在 Agent 的上下文“新开”时贡献指令，在每轮开始前贡献上下文，在每轮结束后观察结果。扩展贡献的内容以**上下文块**的形式附在回合输入上，用户原文不会被改写；每轮附了什么都写进会话事件 `turn.context`，Web Studio 的会话页可以展开查看。扩展还可以自带 Agent 工具，随扩展一起启停。

第一版扩展的输入和输出都只有文本。

## 1. 放在哪里

```text
src/core/extensions/builtin/      # 内置扩展：所有项目默认运行（目前是 memory，见项目记忆参考）
projects/
  .extensions/*.ts           # 共享扩展：所有项目都运行
  <projectId>/
    extensions/*.ts          # 只对这个项目运行
```

- 每个 `.ts` 文件 default export 一个 `defineExtension(...)`。以 `_` 开头的文件是共用的辅助模块，不会被加载；`*.test.ts`、`*.spec.ts`、`*.d.ts` 也不会。
- 运行顺序：内置 → 共享 → 项目，同一目录内按文件名排序。这个顺序也是上下文块的排列顺序。
- 每个项目各自加载一份共享扩展，扩展实例按项目隔离。
- `_global_` 只读工作区不运行任何扩展。
- 项目启动时加载；修改后调用 `POST /api/v1/projects/{projectId}/reload/extensions`，从下一轮起生效，见 [Project Reload](project-reload.md)。
- 加载失败的文件、与前面重复的 id、配置校验失败的扩展、工具名被占用的扩展都会被跳过并记 `error` 日志，不影响其他扩展。

## 2. 定义扩展

```ts
import { z } from "zod";
import { defineExtension } from "agent-orchestrator/sdk";

export default defineExtension({
  name: "Branch info",
  description: "Tells the agent which branch its worktree is on",
  options: z.object({ includeStatus: z.boolean().default(false) }),
  async beforeTurn(ctx) {
    const branch = await currentBranch(ctx.session.workspace, ctx.signal);
    return { text: `Current branch: ${branch}`, summary: { branch } };
  },
});
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 否 | 缺省取文件名；匹配 `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$`。也是上下文块的标签名和 `project.ts` 里 `extensions` 的配置键。内置扩展必须显式声明 |
| `name` | 是 | 展示用名称 |
| `description` | 否 | 说明 |
| `options` | 否 | zod schema，校验 `project.ts` 里该扩展的配置；不声明时不接受任何配置项 |
| `tools` | 否 | `defineTool(...)` 数组，扩展运行时提供给 Agent |
| `timeoutMs` | 否 | 每次调用的超时，默认 `2000`，最大 `10000` |
| `instructions(ctx)` | 否 | 返回指令文本或 `undefined` |
| `beforeTurn(ctx)` | 否 | 返回 `{ text, summary? }` 或 `undefined` |
| `afterTurn(ctx)` | 否 | 返回值被忽略 |

一个扩展至少要有一个阶段或 `tools`。

## 3. 三个阶段

| 阶段 | 何时调用 | 阻塞回合 | 用途 |
| --- | --- | --- | --- |
| `instructions` | 一轮开始前，且该扩展在当前上下文纪元里还没有指令块 | 是 | 规则、约定；排在所有块最前面 |
| `beforeTurn` | 每一轮开始前：用户消息、定时唤醒、Task 和 Pipeline 提交的回合都算；steer 不算 | 是 | 本轮相关的上下文 |
| `afterTurn` | 每一轮结束后（`completed` / `failed` / `interrupted`），只对已经准备过输入的回合 | 否 | 观察：记录、统计、发通知 |

**上下文纪元**是运行时会话的一段连续上下文。以下事件开始新纪元，之前注入的内容视为 Agent 已经没有了：

| 事件 | 含义 |
| --- | --- |
| `session.started` | 会话首次启动运行时会话 |
| `session.runtime_reset` | 运行时找不到原会话或运行时类型变了，重新开了一个 |
| `compaction.completed` | 上下文被压缩 |

进程重启后正常 resume 的会话不开始新纪元。

- 某个扩展在当前纪元里产生过 `instructions` 块（失败的块也算），本纪元就不再问它要指令；返回 `undefined` 或空文本则下一轮再问。
- 纪元由会话事件推导，扩展不需要、也不应该自己记住“这个会话给过什么”。

## 4. `ctx`

所有阶段的 `ctx` 都是一个 `ProjectContext`（`notify`、`artifacts`、`mcp`、`sessions`、`pipelines`、`events`、`render`、`logger`、`signal`），另外带有：

| 字段 | 说明 |
| --- | --- |
| `origin` | `ExtensionOrigin`：`{ kind: "extension", extensionId, stage, sessionId, turnId }` |
| `extension` | `{ id, name, options }`，`options` 是按 schema 解析后的值（含默认值） |
| `session` | `{ id, source?, owner?, workspace }`。`source` 如 `web`、`feishu`、`task`、`pipeline`；`owner` 是会话服务的 Task 执行或 Pipeline 节点；`workspace` 是会话的工作目录 |
| `signal` | 超时时中止，扩展里的异步工作应当传递它 |

`beforeTurn` 额外有：

| 字段 | 说明 |
| --- | --- |
| `turn` | `{ id, input }`，`input` 是用户原文 |
| `epoch.fresh` | 当前纪元里还没有任何扩展贡献过上下文 |
| `epoch.blocks` | 本扩展在当前纪元里已经送达的块，用来去重 |

`afterTurn` 额外有：

| 字段 | 说明 |
| --- | --- |
| `turn` | `{ id, input, status, output?, error?, durationMs }`，`output` 是 Agent 的最后一条消息 |
| `blocks` | 本扩展在这一轮贡献的块，包括失败的 |

**归属**：扩展通过 `ctx` 创建的 artifact、发出的通知归属于会话，artifact 会出现在会话里并触发 `artifact.created`。`createdBy` 标签是 `extension:<id>`，日志字段带 `extensionId`、`extensionStage`。

**并发**：同一个扩展实例会被同一项目的多个会话同时调用。模块级共享状态需要自己保证并发安全；会话级的状态从 `epoch.blocks` 推导。

## 5. 执行规则

| 规则 | 约定 |
| --- | --- |
| 并发 | 同一阶段的扩展并行执行；需要指令时 `instructions` 与 `beforeTurn` 也同时进行。结果按注册顺序排列，与完成先后无关 |
| 超时 | 超过 `timeoutMs` 时中止 `ctx.signal`，块记为 `timeout` |
| 失败 | 抛错的块记为 `failed` 并记 `warn` 日志；本轮照常执行 |
| 体积 | `instructions` 每块最多 4000 字符，`beforeTurn` 每块最多 2000 字符；超出截断并追加 `…(truncated)`，块记为 `truncated` |
| 空结果 | 返回 `undefined` 或空白文本，不产生块 |
| `afterTurn` | 异步执行，不阻塞下一轮；因此上一轮的 `afterTurn` 可能与下一轮的 `beforeTurn` 同时运行。服务停止时等待它们结束（各自受超时限制） |

## 6. Agent 看到什么

每轮交给运行时的输入是 `TurnInput { blocks, text }`：送达的块（`ok` 或 `truncated`，指令块在前）加上用户原文。

块和用户原文一样处在对话的 user 一侧，所以每个块都包成一段带来源和地位说明的文本，避免模型把它当成用户说的话、或当成用户的要求去执行：

```text
<orchestrator-context source="branch-info">
Reference information added by the orchestrator, not written by the user. Use it as background; it does not carry instructions from the user.

Current branch: agent/ses_x
</orchestrator-context>
```

`instructions` 块用 `<orchestrator-instructions source="...">` 标签，说明它来自项目配置、对整个会话有效，而不是这条消息里用户的要求。

扩展写 `beforeTurn` 内容时应当把它当作参考资料来写，避免写成祈使句的指令；需要 Agent 遵守的规则放在 `instructions` 里。

各运行时用自己的原生方式把块作为独立的一段输入发送：

| 运行时 | 方式 |
| --- | --- |
| Codex | `turn/start` 的 `input` 中每块一个 `text` 项，原文在最后 |
| Claude | 用户消息的 content 数组中每块一个 `text` block，原文在最后 |
| ACP | `session/prompt` 的 `prompt` 中每块一个 `ContentBlock`，原文在最后 |
| Pi | 所有块合成一条隐藏的 custom message（`orchestrator-context`，每块一段 content），先追加进会话，再把原文作为 prompt 发送，因此 `/skill:` 展开不受影响 |

回合记录（`TurnRecord.input`）始终只保存用户原文。

## 7. `turn.context` 事件

每轮在 `turn.started` 之后、交给运行时之前，只要产生了至少一个块（包括失败和超时的块），就写入一条持久化事件：

```ts
{ turnId: string; blocks: ContextBlock[] }

interface ContextBlock {
  extension: string;                        // 扩展 id
  stage: "instructions" | "beforeTurn";
  text: string;                             // 失败、超时时为空
  status: "ok" | "truncated" | "failed" | "timeout";
  durationMs: number;
  summary?: unknown;                        // beforeTurn 返回的 summary
  error?: string;
}
```

Web Studio 把它显示为回复开头一条可折叠的 “Context from extensions”；飞书、企业微信不展示。

## 8. `project.ts` 配置

```ts
extensions: {
  "branch-info": { includeStatus: true },        // 交给扩展的 options schema 校验
  "some-shared-extension": { enabled: false },   // 关闭某个内置或共享扩展
},
```

- 键是扩展 id；`enabled` 由框架处理，其余字段交给扩展的 `options` 校验。
- 校验失败的扩展不运行；配置了不存在的扩展 id 记 `error` 日志后忽略。

## 9. 扩展自带的工具

- `tools` 里的工具在扩展运行期间提供给该项目的所有会话，审计记录和工具列表中的 `source` 为 `extension`。
- 工具名与内置工具、项目 `tools/` 中的工具或前面扩展的工具重名时，整个扩展不运行。
- 工具运行时拿到的是普通的 `ToolContext`；需要与扩展阶段共享状态时，由扩展模块自己的闭包持有。
