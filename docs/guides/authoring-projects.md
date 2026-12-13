# 编写托管项目

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **适用对象** | 项目作者 |
| **最后更新** | `2026-12-05` |

每个托管项目是项目仓库里 `projects/<projectId>/` 下的一个目录，目录名就是项目 id。本文说明如何从零创建一个托管项目，并按需添加定时任务、流水线、自定义工具、HTTP Hook、事件监听器和项目 Skills。项目仓库本身的结构见 [快速开始](getting-started.md)，完整的参考实现见服务仓库的 `example/projects/example/`。

## 1. 标准目录结构

```text
projects/<projectId>/
├── project.ts            # 必填：项目元信息、仓库、运行时覆写、路由与通知
├── .env                  # 可选：本地机密环境变量（不要提交到 Git）
├── scripts/
│   ├── init.sh           # 可选：自定义首次初始化/克隆基础仓库脚本
│   └── sync.sh           # 可选：自定义同步基础仓库脚本
├── tasks/                # 可选：定时任务（*.md Agent 任务 / *.ts 代码任务）
├── pipelines/            # 可选：流水线定义（*.ts）
├── tools/                # 可选：自定义 Agent 工具（*.ts）
├── hooks/                # 可选：HTTP Hook（*.ts）
├── listeners/            # 可选：领域事件监听器（*.ts）
├── extensions/           # 可选：参与每轮对话的扩展（*.ts）
└── .skills/              # 可选：项目专属 Agent Skills（<skill-name>/SKILL.md）
```

> 跨所有项目生效的全局配置可放在 `projects/.listeners/`、`projects/.extensions/` 和 `projects/.skills/`。

## 2. 最小项目配置

创建 `projects/my-app/project.ts`：

```ts
import { defineProject } from "agent-orchestrator/sdk";

export default defineProject(({ env }) => ({
  displayName: "My App",
  description: "业务后端服务，负责订单与支付接口。",
  routing: { keywords: ["my-app", "订单", "支付"] },

  // 不需要代码仓库（比如只跑定时任务）时省略 repository：
  // 每个会话和流水线运行各自得到一个空目录。
  repository: { url: "git@github.com:org/my-app.git" },

  runtime: {
    type: "codex",
    // model 与 reasoningEffort 可选，省略则沿用运行时原生默认值
    reasoningEffort: "high",
  },

  vars: { repoOwner: "org", defaultChannel: "engineering" },

  notifications: [
    {
      name: "team-feishu",
      type: "feishu",
      url: env.FEISHU_WEBHOOK_URL!,
      secret: env.FEISHU_WEBHOOK_SECRET,
    },
    // 只把错误推到 Telegram
    {
      name: "oncall-telegram",
      type: "telegram",
      botToken: env.TELEGRAM_BOT_TOKEN!,
      chatId: env.TELEGRAM_CHAT_ID!,
      levels: ["error"],
    },
  ],
}));
```

机密值写入同目录的 `projects/my-app/.env`，`project.ts` 通过函数参数 `env` 读取：

```dotenv
FEISHU_WEBHOOK_URL=https://open.feishu.cn/open-apis/bot/v2/hook/...
FEISHU_WEBHOOK_SECRET=...
```

全部字段见 [配置参考](../references/configuration.md#2-项目配置projectsidprojectts)。写完后在仓库根目录执行 `bun run check`（即 `orchestrator check`），它会加载所有项目及其代码并报告错误，不会启动服务。

## 3. 按需添加项目扩展

所有 TypeScript 扩展目录共享同一套加载约定：忽略 `_*.ts`（放公共辅助函数）、`*.d.ts`、`*.test.ts`、`*.spec.ts`；单个文件加载失败只记录日志并跳过，不影响同目录其他文件。

### 3.1 定时任务（`tasks/`）

- **适合让 Agent 自主探索或写总结**：新建 `tasks/daily-review.md`（YAML frontmatter + Markdown 提示词，支持 `{{ project.* }}`、`{{ vars.* }}`、`{{ state }}`、`{{ now.* }}`）。
- **适合拉接口、查状态、触发流水线或发通知**：新建 `tasks/poll-issues.ts`，使用 `defineTask` 导出，通过 `ctx.state`、`ctx.mcp`、`ctx.pipelines`、`ctx.notify` 编写确定性逻辑。

详细字段与示例见 [Tasks 与 Hooks SDK 参考](../references/tasks-and-hooks-sdk.md)。

### 3.2 流水线（`pipelines/`）

把多阶段工作（例如调研 → 编码 → 审查 → 人工确认 → 提 PR）拆成 `node.code`、`node.agent`、`node.human` 节点，节点间用 Zod `input` 约束结构化数据，用 `ctx.step` / `ctx.waitUntil` / `ctx.ask` / `ctx.defer` 处理持久化与清理。

详细接口见 [TypeScript Pipeline SDK 参考](../references/pipeline-sdk.md)，完整例子见 `example/projects/example/pipelines/feature-delivery.ts`。

### 3.3 自定义 Agent 工具（`tools/`）

用 `defineTool` 定义只属于本项目的工具（例如查内部工单、读业务监控），注册后会自动提供给本项目的 Agent 会话，并在 `tool_executions` 表留下审计记录。同名自定义工具可以覆盖内置工具。

详细接口见 [ProjectContext 与工具参考](../references/project-context-and-tools.md)。

### 3.4 HTTP Hook（`hooks/`）

用 `defineHook` 接收 GitHub、Jira 等外部系统的 Webhook，固定挂载在 `ALL /hooks/<projectId>/<hookId>`（跳过 `/api/v1` Bearer 鉴权）。框架原样传入 Web 标准 `Request`，请在 `handle` 里用 `ctx.project.env` 中的密钥自行验签后再启动会话或流水线。

详细接口见 [Tasks 与 Hooks SDK 参考](../references/tasks-and-hooks-sdk.md)。

### 3.5 事件监听器（`listeners/`）

用 `defineListener` 或内置预设（`pipelineStatusAlerts`、`turnFailureAlerts`）响应流水线状态变化、回合失败、任务完成或自定义 `x.*` 事件，统一收口告警与外围联动，避免把通知逻辑散落在业务节点里。

详细接口见 [Listeners 参考](../references/listeners.md)。

### 3.6 对话扩展（`extensions/`）

用 `defineExtension` 在每轮对话的固定阶段给 Agent 补充上下文：上下文新开时给规则（`instructions`），每轮开始前给本轮相关的信息（`beforeTurn`），每轮结束后做观察（`afterTurn`）。扩展只追加上下文块，不改写用户原文，每轮附了什么可以在 Web 会话页展开查看。扩展还可以自带 Agent 工具；在 `project.ts` 的 `extensions["<id>"]` 下配置选项或用 `enabled: false` 关闭。

详细接口见 [Extensions 参考](../references/extensions.md)。

### 3.7 项目 Skills（`.skills/`）

在 `projects/<projectId>/.skills/<skill-name>/SKILL.md` 放置技能说明，编排器会自动把全局 `projects/.skills/` 和本项目 `.skills/` 挂载给对应运行时。

## 4. 验证与热重载

新增项目（新目录）或修改 `project.ts` / `tools/` / `projects/.listeners/` 后需要重启服务；修改已有项目的 `tasks/`、`hooks/`、`listeners/`、`pipelines/`、`extensions/`（含共享的 `projects/.extensions/`）后，可直接调用热重载接口生效：

```bash
curl -X POST http://127.0.0.1:7070/api/v1/projects/my-app/reload/tasks
curl -X POST http://127.0.0.1:7070/api/v1/projects/my-app/reload/pipelines
curl -X POST http://127.0.0.1:7070/api/v1/projects/my-app/reload/hooks
curl -X POST http://127.0.0.1:7070/api/v1/projects/my-app/reload/listeners
curl -X POST http://127.0.0.1:7070/api/v1/projects/my-app/reload/extensions
```

查看已加载状态：

```bash
curl http://127.0.0.1:7070/api/v1/projects/my-app/tasks
curl http://127.0.0.1:7070/api/v1/projects/my-app/hooks
curl http://127.0.0.1:7070/api/v1/projects/my-app/listeners
curl http://127.0.0.1:7070/api/v1/projects/my-app/tools
curl http://127.0.0.1:7070/api/v1/projects/my-app/skills
```

## 5. 常见问题

| 现象 | 原因 | 处理方式 |
| --- | --- | --- |
| 新增的 `.ts` 文件没有被加载 | 文件名以 `_` 开头、以 `.test.ts` 结尾，或默认导出缺少 `define*` 品牌 | 检查命名并查看服务日志中的 `failed to load ...` 错误 |
| 两个文件定义了相同 ID | 按文件名字母序第一个生效，后续跳过 | 保持同目录下 ID 唯一，日志会打印 `duplicate ... skipped` |
| 修改辅助文件 `_helper.ts` 后热重载没生效 | 跨出了 `projectDir` 边界 | 把项目内共享辅助模块放在 `projects/<projectId>/` 目录内 |
| `scripts/init.sh` 报错导致无法创建会话 | 脚本未在目标基础路径初始化出 `.git` | 直接修复 `scripts/init.sh` 并手工验证其退出码为 0 |

## 6. 相关文档

- 项目配置全字段：[配置参考](../references/configuration.md)
- 上下文与内置工具：[ProjectContext 与工具参考](../references/project-context-and-tools.md)
- 热重载细节：[Project Reload 参考](../references/project-reload.md)
- 模块加载原理：[Project、Context、模块加载与工具系统](../architecture/project-and-context.md)
