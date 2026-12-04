# Tasks 与 Hooks SDK 参考

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/features/tasks/sdk.ts`, `src/features/tasks/types.ts`, `src/features/tasks/loader.ts`, `src/features/hooks/sdk.ts`, `src/features/hooks/deliver.ts` |
| **最后更新** | `2026-12-02` |

本文定义项目定时任务（Markdown Agent 任务与 TypeScript 任务）和 HTTP Hook 的文件约定、字段契约与运行语义。如与源码存在差异，以源码为准并同步更新本文。

---

## 1. 定时任务（`projects/<projectId>/tasks/`）

任务目录同时扫描 `*.md`（Markdown Agent 任务）和 `*.ts`（TypeScript 任务，跳过 `_*.ts`、`*.d.ts`、`*.test.ts`、`*.spec.ts`），按文件名字母序加载。任意单个文件报错只记日志并跳过；不同文件出现相同 `id` 时保留先加载的。修改后可通过 `POST /api/v1/projects/{projectId}/reload/tasks` 热重载。

### 1.1 Markdown Agent 任务（`tasks/*.md`）

文件由 YAML frontmatter（`---` 包裹）和 Markdown 提示词正文组成：

| Frontmatter 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | `string` | 否 | 文件名（不含 `.md`） | 任务 ID，全局键为 `<projectId>:<id>` |
| `name` | `string` | 是 | — | 任务显示名 |
| `cron` | `string` | 是 | — | 标准 5 字段 cron 表达式 |
| `timezone` | `string` | 否 | 系统时区（Prompt `now.*` 默认 `UTC`） | IANA 时区，例如 `"Asia/Shanghai"` |
| `enabled` | `boolean` | 否 | `true` | `false` 时不自动调度，但仍可手工调用 `/run` |
| `description` | `string` | 否 | — | 任务说明 |
| `timeoutMs` | `number` | 否 | — | 正数毫秒超时 |
| `runtime` | `{ type?, model?, reasoningEffort? }` | 否 | 项目默认 | 本任务专属运行时覆写（严格字段校验） |

**正文可用模板变量**（`{{ path }}` / `{{ path | default }}`）：
- `project.*`：`id`、`displayName`、`description`、`repo.{baseBranch, slug, committerName, committerEmail}`
- `vars.*`：`project.yaml` 中的 `vars`
- `task.*`：`id`、`key`、`name`、`cron`、`timezone`
- `state` / `state.*`：上一次成功执行提交的状态 JSON
- `now.*`：`iso`、`date`（`YYYY-MM-DD`）、`local`（`YYYY-MM-DD HH:mm:ss`）

Agent 运行在只读对外封闭的 `source: "task"` 会话中，可调用内置工具 `update_task_state` 更新持久化状态；回合完成后会话以 `retain: true` 保留供查看，但禁止人工追加对话（`403 task_session_read_only`）。

**示例（`tasks/daily-digest.md`）**：

```markdown
---
id: daily-digest
name: 每日变更汇总
cron: "0 9 * * 1-5"
timezone: Asia/Shanghai
---

检查 {{ project.displayName }}（默认分支 `{{ project.repo.baseBranch }}`）自上次汇总以来的新提交。
上次状态：
{{ state }}

完成后用 `send_notification` 发出变更汇总通知，并用 `update_task_state` 记录本次截止时间 `{{ now.iso }}`。
```

### 1.2 TypeScript 任务（`tasks/*.ts`）

```ts
import { defineTask } from "../../../src/sdk/index.ts";
```

默认导出单个 `defineTask(...)` 或非空数组（导出多于 1 个任务时，每个任务都必须显式写 `id`）。

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | `string` | 多任务时必填 | 文件名（不含 `.ts`） | 任务 ID |
| `name` | `string` | 是 | — | 任务显示名 |
| `cron` | `string` | 是 | — | 标准 5 字段 cron 表达式 |
| `timezone` | `string` | 否 | 系统时区 | IANA 时区 |
| `enabled` | `boolean` | 否 | `true` | 是否启用定时调度 |
| `description` | `string` | 否 | — | 任务说明 |
| `timeoutMs` | `number` | 否 | — | 超时毫秒数（通过 `untilAborted` 强制中止） |
| `run` | `(ctx: TaskContext<S>) => Promise<Record<string, unknown> \| void> \| Record<string, unknown> \| void` | 是 | — | 任务执行函数；返回普通对象将存入 `task_executions.actions_summary`，返回数组或原始值会报错 |

> TS 任务配置不支持 `runtime` 字段；如需拉起 Agent，请在 `run` 中调用 `ctx.sessions.start({ runtime, model, ... })`。

**`TaskContext<S>` 额外字段**（在 [ProjectContext](project-context-and-tools.md#2-projectcontext-公共能力) 基础上扩展）：
- `origin`：`TaskOrigin`（`{ kind: "task", taskId, taskKey, executionId }`）
- `task`：`{ id, name, cron, timezone? }`
- `state`：`{ get(): Readonly<S>, set(next: S), merge(patch: Partial<S>) }`（仅执行成功时提交到 `state_after`，失败或超时自动回滚到 `stateBefore`）
- `logger`：全级别日志（含 `debug`）自动批量持久化到 `task_execution_logs` 表
- `render`：自动注入 `task.*`、实时 `state` 与按 `task.timezone` 格式化的 `now.*`

**示例（`tasks/poll-issues.ts`）**：

```ts
import { defineTask } from "../../../src/sdk/index.ts";

interface PollState {
  lastCheckedAt?: string;
}

export default defineTask<PollState>({
  id: "poll-issues",
  name: "巡检待处理工单",
  cron: "*/15 * * * *",
  timezone: "Asia/Shanghai",
  timeoutMs: 30_000,
  async run(ctx) {
    const since = ctx.state.get().lastCheckedAt;
    ctx.logger.info("checking issues", { since });
    const now = new Date().toISOString();
    ctx.state.merge({ lastCheckedAt: now });
    return { checkedAt: now };
  },
});
```

---

## 2. HTTP Hooks（`projects/<projectId>/hooks/*.ts`）

```ts
import { defineHook } from "../../../src/sdk/index.ts";
```

每个 `.ts` 文件默认导出**单个** `defineHook(...)`（不支持数组导出），加载后自动挂载在：

```text
ALL /hooks/<projectId>/<hookId>
```

修改后可通过 `POST /api/v1/projects/{projectId}/reload/hooks` 热重载。

### 2.1 `defineHook` 字段

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | `string` | 否 | 文件名（不含 `.ts`） | URL 中的 `hookId`，必须匹配 `/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/` |
| `name` | `string` | 是 | — | Hook 显示名 |
| `description` | `string` | 否 | — | Hook 用途说明 |
| `timeoutMs` | `number` | 否 | `30000`（30s） | 处理器超时时间（独立于外部 HTTP 连接断开） |
| `handle` | `(request: Request, ctx: HookContext) => Promise<Response \| void> \| Response \| void` | 是 | — | 接收原始 Web 标准 `Request` 并返回 `Response` 或 `void` |

**`HookContext` 额外字段**（在 `ProjectContext` 基础上扩展）：
- `origin`：`HookOrigin`（`{ kind: "hook", hookId, deliveryId }`）
- `hook`：`{ id, name, deliveryId }`（每次请求生成唯一 `dlv_<uuid>`）

### 2.2 请求、鉴权与错误语义

- **绕过 `/api/v1` 鉴权**：`/hooks/*` 不校验全局 Bearer `apiToken`，每个 Hook 必须自行校验来源签名（例如从 `ctx.project.env` 读取密钥，对 `await request.text()` 做 HMAC 校验）。
- **支持任意 HTTP 方法**：框架不限制方法，需在 `handle` 中自行检查 `request.method`。
- **响应映射**：返回 `Response` 时原样透传（保留 `x-trace-id` / `x-request-id`）；返回 `void` 时响应 `204 No Content`。
- **错误响应**：主动抛出 `AppError` 子类（如 `UnauthorizedError`、`ValidationError`）按其 HTTP 状态码和错误码返回；其他未捕获异常或超时对外统一返回 `500 { "error": "internal_error" }`，详细错误只记入服务日志。

### 2.3 最小示例

```ts
import { defineHook } from "../../../src/sdk/index.ts";

export default defineHook({
  id: "deploy-webhook",
  name: "接收部署通知",
  timeoutMs: 15_000,
  async handle(request, ctx) {
    if (request.method !== "POST") {
      return new Response("method not allowed", { status: 405 });
    }
    const secret = ctx.project.env.WEBHOOK_SECRET;
    if (!secret || request.headers.get("x-webhook-secret") !== secret) {
      return new Response("unauthorized", { status: 401 });
    }
    const payload = (await request.json()) as { release?: string };
    await ctx.notify({
      title: `收到发布事件：${payload.release ?? "unknown"}`,
      text: `Delivery ${ctx.hook.deliveryId}`,
    });
    return Response.json({ ok: true, deliveryId: ctx.hook.deliveryId });
  },
});
```

## 3. 相关文档

- 运行机制与队列/故障隔离：[Tasks、Hooks、EventBus 与 Listeners](../architecture/tasks-hooks-listeners.md)
- 上下文与工具能力：[ProjectContext 与 Agent 工具参考](project-context-and-tools.md)
- 热重载接口：[Project Reload 参考](project-reload.md)
