# ProjectContext 与 Agent 工具参考

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/domain/origin.ts`, `src/core/context/`, `src/core/tools/` |
| **最后更新** | `2026-12-04` |

本文定义所有项目代码共享的 `ProjectContext` 能力、`Origin` 类型、`defineTool` 自定义工具接口，以及编排器内置的 18 个 Agent 工具清单。如与源码存在差异，以源码为准并同步更新本文。

## 1. `Origin`（调用来源）

每次项目代码执行都绑定一个显式 `Origin`（`src/domain/origin.ts`），决定日志字段、OTel span 属性、通知/产物归属和流水线默认 `createdBy`：

| `kind` | 关键字段 | 审计引用 ID（`originRef`） |
| --- | --- | --- |
| `"session"` | `sessionId`, `turnId?` | `sessionId` |
| `"task"` | `taskId`, `taskKey`, `executionId` | `executionId` |
| `"pipeline"` | `pipelineId`, `runId`, `nodeId`, `nodeRunId` | `nodeRunId` |
| `"pipeline_cleanup"` | `pipelineId`, `runId`, `key` | `${runId}:${key}` |
| `"hook"` | `hookId`, `deliveryId?` | `deliveryId ?? hookId` |
| `"listener"` | `listenerId`, `eventId`, `depth` | `eventId` |
| `"extension"` | `extensionId`, `stage`, `sessionId`, `turnId` | 记为会话：`{ kind: "session", id: sessionId }`，见 [Extensions](extensions.md#4-ctx) |

---

## 2. `ProjectContext` 公共能力

`TaskContext`、`NodeContext`、`CleanupContext`、`ToolContext`、`HookContext`、`ListenerContext` 均通过对象展开继承以下字段（支持直接解构，每次能力调用前自动检查 `signal.throwIfAborted()`）：

| 属性 / 方法 | 签名与说明 |
| --- | --- |
| `project` | `{ id, dir, env, vars }`（`env` 与 `vars` 为浅冻结副本） |
| `origin` | 当前执行的 `Origin` 对象 |
| `logger` | 已绑定 `projectId` 与 `origin` 字段的结构化 `Logger` |
| `signal` | 取消 / 超时 `AbortSignal` |
| `notify(message, options?)` | 发一条单向通知，在后台投递一次、不重试，返回 `{ queued, deliveryId?, targets }`（`queued: false` 表示没有通道接收）。`message` 见下表；`options: { target?: "all" \| string \| string[] }`，按通道 `type` 或 `name` 选择，默认全部 |
| `studio.pipelineRunUrl(pipelineId, runId)` / `studio.sessionUrl(sessionId)` | Studio 中运行详情、会话的链接，用作通知的 `links`；服务未设置 `server.publicUrl` 时返回 `undefined` |
| `http.request(url, init?)` | 出站 HTTP，返回 `Response`。`init` 在 `RequestInit` 之外接受 `operation`（span 名，如 `"github.list_issues"`）和 `timeoutMs`（默认 30 秒，`0` 为不限）；请求随 `signal` 中止，并作为本次执行 trace 的一部分 |
| `http.json<T>(url, init?)` | 同上，解析 JSON；状态码不在 2xx 时抛 `HttpError`（`status`、`operation`、截断的响应体） |
| `http.fetch` | 与 `fetch` 签名相同的版本，交给接受自定义 fetch 的 SDK；不加默认超时。直接用全局 `fetch` 也能运行，但不被追踪 |
| `artifacts.create(params)` | 持久化产物文件：`{ kind, content: string \| Uint8Array, contentType? }`（默认 `"text/plain"`） |
| `mcp.call(server, tool, args?, options?)` | 调用项目 `runtime.mcpServers` 中的 MCP 工具，返回 `{ data, text, content, structuredContent? }`（首次调用时懒连接，作用域结束自动关闭） |
| `mcp.list(server, options?)` | 列出指定 MCP 服务允许调用的工具清单 |
| `sessions.start(params)` | 拉起独立会话（`source: "dispatch"`）并提交首回合：`{ title, prompt, runtime?, model?, reasoningEffort?, metadata? }` → `{ sessionId, turnId }` |
| `pipelines.start(params)` | 启动流水线（按 `externalKey` 幂等），返回 `{ created, run }` |
| `pipelines.find({ pipelineId, externalKey })` | 按外部幂等键查找流水线运行 |
| `pipelines.get(runId)` | 读取运行详情 `{ run, history, cleanups }` |
| `pipelines.listRuns(filter?)` | 按 `pipelineId` / `status` / `limit` 列出运行 |
| `pipelines.list()` | 列出本项目已加载的流水线摘要与版本 |
| `pipelines.signal(query)` | 唤醒处于 `waiting` 状态的流水线（按 `runId` 或 `{ pipelineId, externalKey }`）→ `{ woken }` |
| `events.publish(type, data, subject?)` | 向 `EventBus` 发布自定义事件（`type` 必须匹配 `/^x\.[a-zA-Z0-9][a-zA-Z0-9._-]*$/`） |
| `memory` | 项目记忆：`tree()`、`browse(name?)`、`search(query, options?)`、`read(hashes)` 同步读取，`save(input)`、`forget(input)` 异步写入，见 [项目记忆](project-memory.md#2-ctxmemory) |
| `render(template, extra?)` | 单遍渲染 `{{ path }}` / `{{ path \| default }}`，内置 `project.*`、`vars.*`、`now.*` 及当前上下文扩展变量 |

通知消息 `NotificationMessage` 只描述内容，各通道按自己的格式渲染。除 `title` 外都可省略：

| 字段 | 类型 | 飞书（卡片 JSON 2.0） | 企微（`markdown_v2`） | Telegram（HTML） |
| --- | --- | --- | --- | --- |
| `title` | `string` | 卡片标题 | 二级标题 | 粗体首行 |
| `level` | `"info" \| "success" \| "warning" \| "error"`，默认 `info` | 标题栏颜色：蓝、绿、橙、红 | 标题前的图标：ℹ️ ✅ ⚠️ 🚨 | 同企微 |
| `summary` | `string` | 副标题 | 引用行 | 斜体行 |
| `fields` | `{ label, value }[]` | 两列分栏 | `**标签**：值` 逐行 | `<b>标签</b>：值` 逐行 |
| `body` | `string`（Markdown） | Markdown 组件 | 原样 | 转成 HTML；表格转成等宽块 |
| `links` | `{ label, url }[]` | 跳转按钮，第一个高亮 | 末行链接，用 ｜ 分隔 | URL 按钮，每行两个 |
| `metadata` | `Record<string, unknown>` | 不显示 | 不显示 | 不显示 |

- 正文开头如果是与标题重复的标题行，会被去掉。
- 超长时只截断 `body`：飞书约 16 KB，企微整条 4096 字节，Telegram 4000 字符。
- Telegram 拒收（HTTP 400，例如按钮链接是 localhost）时改发纯文本，链接写进正文。
- `webhook` 原样 POST 整个 `NotificationMessage`；`log` 原样写日志。

---

## 3. 自定义 Agent 工具（`defineTool`）

### 3.1 文件位置与加载规则

- 路径：`projects/<projectId>/tools/*.ts`（跳过 `_*.ts`、`*.d.ts`、`*.test.ts`、`*.spec.ts`）。
- 默认导出单个 `defineTool(...)` 或非空数组。
- 工具名必须匹配 `/^[a-zA-Z0-9_-]{1,64}$/`。
- 启动时以 `{ override: true }` 注册，**允许覆盖同名内置工具**；多个自定义工具文件同名时按文件名顺序保留先加载的。
- **修改自定义工具需重启服务**（不在热重载范围内）。

### 3.2 `defineTool` 参数

```ts
import { z } from "zod";
import { defineTool } from "agent-orchestrator/sdk";
```

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 工具名称（`1..64` 位字母/数字/`_`/`-`） |
| `description` | `string` | 是 | 给 Agent 阅读的用途描述 |
| `input` | `z.ZodObject` | 是 | 入参校验与 JSON Schema 定义 |
| `when` | `(site: { owner?: TaskOrigin \| PipelineOrigin }) => boolean` | 否 | 控制在哪些会话类型下暴露，省略则对所有项目会话可见 |
| `run` | `(input, ctx: ToolContext) => Promise<TOutput>` | 是 | 执行函数，返回值自动 JSON 序列化给 Agent 并写入 `tool_executions` 审计表 |

`ToolContext` 在 `ProjectContext` 基础上额外提供：
- `session`：`{ id, turnId?, workspace, schedule(job), cancelSchedule(nameOrId) }`
- `owner?`：任务会话时为 `TaskOwner`（含 `state`），流水线会话时为 `PipelineOwner`（含 `decide`、`context`、`history`），普通对话会话为 `undefined`。

### 3.3 最小示例

```ts
import { z } from "zod";
import { defineTool } from "agent-orchestrator/sdk";

export default defineTool({
  name: "current_time",
  description: "返回指定时区的当前时间。",
  input: z.object({
    timezone: z.string().default("UTC").describe("IANA 时区，例如 Asia/Shanghai"),
  }),
  async run(input, ctx) {
    ctx.logger.info("reading current time", { timezone: input.timezone });
    return {
      iso: new Date().toISOString(),
      timezone: input.timezone,
    };
  },
});
```

---

## 4. 内置 Agent 工具清单（共 18 个）

> `_global_` 全局只读会话不挂载任何内置或自定义工具。以下工具名称与参数常被项目 Prompt 直接引用，不要随意重命名。

### 4.1 全场景可用（对话 / 任务 / 流水线会话）

| 工具名 | 必填参数 | 可选参数 | 说明 |
| --- | --- | --- | --- |
| `send_notification` | `title` | `level`, `summary`, `fields`, `body`, `links`（只接受 http(s) 地址）, `target` | 发送单向项目通知；设置了 `server.publicUrl` 时自动在末尾加“查看会话”链接；返回 `{ queued, targets }` |
| `create_artifact` | `kind`, `content` | `contentType`（默认 `"text/plain"`） | 保存持久化文本产物并返回路径与 `artifactId` |
| `dispatch_agent_task` | `title`, `prompt` | `metadata` | 启动一个带独立 worktree 的新 `dispatch` 会话并开始执行 |

### 4.2 仅普通对话会话可用（`owner === undefined`）

| 工具名 | 必填参数 | 可选参数 | 说明 |
| --- | --- | --- | --- |
| `schedule_job` | `name`, `delay_minutes`（整数 `>= 1`）, `prompt` | `metadata` | 预约延迟唤醒当前会话执行新回合 |
| `cancel_job` | `name` | — | 按名称或 ID 取消当前会话的待执行唤醒任务 |

### 4.3 仅任务会话可用（`owner.kind === "task"`）

| 工具名 | 必填参数 | 可选参数 | 说明 |
| --- | --- | --- | --- |
| `update_task_state` | `state`（对象） | `merge`（默认 `true`） | 合并或替换当前定时任务的持久化状态 |

### 4.4 非流水线会话可用（对话与任务会话，`owner.kind !== "pipeline"`）

| 工具名 | 必填参数 | 可选参数 | 说明 |
| --- | --- | --- | --- |
| `list_project_pipelines` | — | `includeDisabled`（默认 `false`） | 列出本项目流水线摘要、版本与入口 `entryInputSchema` |
| `dispatch_pipeline_run` | `pipelineId`, `title` | `description`, `externalKey`, `externalUrl`, `data`, `metadata` | 触发或幂等复用一条流水线运行 |
| `list_pipeline_runs` | — | `pipelineId`, `status`, `externalKey`（需配 `pipelineId`）, `limit`（`1..50`，默认 `10`） | 查询本项目流水线运行列表 |
| `get_pipeline_run` | `runId` | — | 查看单条运行摘要、分支、循环计数、清理状态与最近 20 条历史 |

### 4.5 仅流水线节点会话可用（`owner.kind === "pipeline"`）

| 工具名 | 必填参数 | 可选参数 | 说明 |
| --- | --- | --- | --- |
| `pipeline_next` | `summary`, `content`（下游有 `input` 时 `data` 动态变为必填且强类型） | `artifacts`, `metadata`（下游无 `input` 或末节点时隐藏 `data`） | 推进到下一节点（或末节点完成；`gate: "manual"` 时停靠待批） |
| `pipeline_prev` | `reason`, `feedback` | `targetNodeId`, `data`, `metadata` | 打回允许的上游节点重做 |
| `pipeline_request_input` | `summary`, `question` | `fields`（6 种表单字段）, `content`, `artifacts`, `metadata` | 挂起当前节点等待人工填写结构化输入 |
| `pipeline_fail` | `reason` | `summary`, `data`, `metadata` | 声明不可恢复失败，保留 worktree 待人工重试或取消 |
| `pipeline_finish` | `summary`, `reason` | `content`, `metadata` | 提前结束整条流水线（要求当前节点 `allowFinish: true`） |
| `pipeline_get_context` | — | — | 读取当前运行总览、上游交接与前序节点摘要 |
| `pipeline_list_history` | — | `nodeId`, `action` | 列出本条运行的流转历史摘要 |
| `pipeline_get_history_detail` | `recordId` / `sequence` / `nodeId` 至少传一个 | `attempt` | 读取某条历史动作记录的完整上下文 |

## 5. 相关文档

- 架构与模块加载：[Project、Context、模块加载与工具系统](../architecture/project-and-context.md)
- 编写托管项目：[编写托管项目](../guides/authoring-projects.md)
