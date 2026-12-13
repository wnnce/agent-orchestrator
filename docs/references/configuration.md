# 服务配置与项目配置参考

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/platform/config/service.ts`, `src/platform/config/projects.ts`, `src/domain/schemas.ts` |
| **最后更新** | `2026-12-05` |

本文定义项目仓库里的两份配置：服务配置 `orchestrator.config.ts` 与每个项目的 `projects/<id>/project.ts`。两者都是 TS 模块，用 `agent-orchestrator/sdk` 的 `defineConfig` / `defineProject` 声明，加载时由 zod schema 严格校验（未知字段报错）。如与源码存在差异，以源码为准并同步更新本文。仓库的整体结构见 [快速开始](../guides/getting-started.md)。

## 1. 服务配置（`orchestrator.config.ts`）

```ts
import { defineConfig } from "agent-orchestrator/sdk";

export default defineConfig({
  server: { port: 7070 },
  storage: { databaseUrl: process.env.DATABASE_URL },
  channels: {
    feishu: {
      enabled: true,
      appId: process.env.FEISHU_APP_ID,
      appSecret: process.env.FEISHU_APP_SECRET,
    },
  },
});
```

- `orchestrator start` / `check` / `db migrate` 默认读取当前目录的 `orchestrator.config.ts`，可用 `--config <file>`（`-c`）指定。
- `orchestrator upgrade [--channel latest|next] [--dry-run]` 不读配置：它把当前目录 `package.json` 里的 `agent-orchestrator` 依赖换成所跟随通道的最新 Release 包并安装，见[快速开始](../guides/getting-started.md)。
- 文件必须 `export default` 配置；其中的相对路径按配置文件所在目录解析。
- 密钥从环境变量读取，不写进代码。Bun 启动时会自动加载工作目录下的 `.env`。
- 读自环境变量的空字符串视同未设置。
- 校验失败时，错误信息只列字段名，不带取值（取值可能是密钥）。

### 1.1 字段

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `defaultRuntime` | `string` | `"codex"` | 未指定 `runtime.type` 的项目与 `_global_` 使用的运行时 |
| `server.host` | `string` | `"0.0.0.0"` | HTTP 监听地址 |
| `server.port` | `number` | `7070` | HTTP 监听端口（`0..65535`，`0` 由系统分配） |
| `server.webDir` | `string` | 包内的 `web/dist` | Web Studio 构建产物目录；存在 `index.html` 时托管，否则只提供 API |
| `server.publicUrl` | `string` | — | 用户访问 Studio 的地址（如 `https://agents.example.com`）；设置后通知里会带上运行和会话的链接（`ctx.studio`），不设则不带 |
| `logging.level` | `"debug" \| "info" \| "warn" \| "error"` | `"info"` | 日志级别 |
| `tracing.enabled` | `boolean` | `false` | 启用 OpenTelemetry 链路追踪 |
| `tracing.serviceName` | `string` | — | 服务名；未配时回退 `OTEL_*` 环境变量 |
| `tracing.environment` | `string` | — | 部署环境标签 |
| `tracing.endpoint` | `string` | — | OTLP/HTTP 上报地址 |
| `tracing.headers` | `Record<string, string>` | `{}` | 上报附带的请求头 |
| `tracing.sampleRate` | `number` | `1` | 采样率（`0..1`） |
| `storage.dataDir` | `string` | `".data"` | 基础仓库、worktree、会话工作区与密钥的根目录 |
| `storage.projectsDir` | `string` | `"projects"` | 项目目录 |
| `storage.artifactDir` | `string` | `<dataDir>/artifacts` | 产物文件目录 |
| `storage.databaseUrl` | `string` | — | PostgreSQL 连接串；不设时用内存存储，重启即丢 |
| `auth.token` | `string` | — | `/api/v1` 的 Bearer 令牌 |
| `auth.allowUnauthenticated` | `boolean` | `true` | 是否放行未鉴权请求；设为 `false` 且配置了 `auth.token` 时才校验 |
| `router.model` / `apiKey` / `baseUrl` | `string` | `baseUrl`：`https://api.openai.com/v1` | LLM 项目路由模型；配齐 `model` 与 `apiKey` 才启用 |
| `titles.model` / `apiKey` / `baseUrl` | `string` | 同上 | 会话自动命名模型；缺省时截取首条消息的第一行 |
| `channels.feishu` | `object` | `{ enabled: false }` | `{ enabled, appId?, appSecret?, apiBaseUrl? }`；启用时 `appId`、`appSecret` 必填 |
| `channels.wecom` | `object` | `{ enabled: false }` | `{ enabled, botId?, secret?, wsUrl? }`；启用时 `botId`、`secret` 必填 |
| `channels.telegram` | `object` | 关闭 | Bot 私聊，字段见下表 |
| `notifications` | `NotificationConfig[]` | `[]` | 全局单向通知，可被项目里同名的条目覆盖 |
| `runtimeModels` | `Record<runtimeType, RuntimeModelOverride[]>` | `{}` | 修改或补充各运行时报告的模型列表，见 1.3 |

### 1.2 Telegram 私聊（`channels.telegram`）

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `false` | 启用 Bot API 长轮询 |
| `botToken` | `string` | — | 启用时必填，BotFather 签发的 Token |
| `allowedUserIds` | `(string \| number)[]` | `[]` | 允许发消息的用户 ID |
| `allowedChatIds` | `(string \| number)[]` | `[]` | 允许接入的私聊 ID |
| `apiBaseUrl` | `string` | `https://api.telegram.org` | HTTP(S) 反向代理的基础地址；代理须转发 `/bot<token>/<method>` 与 JSON，并允许至少 30 秒的长轮询 |

启用时至少填一份白名单；两份都填时，用户 ID 和私聊 ID 须分别命中。ID 是正的安全整数，可写成数字或十进制字符串。单向发送仍通过 `notifications` 配置。

### 1.3 `RuntimeModelOverride`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | 模型 ID；与运行时报告的同名模型合并，否则作为新模型加入 |
| `displayName` | `string` | 展示名 |
| `reasoningEfforts` | `string[]` | 支持的推理强度；新模型缺省时取运行时的默认列表 |
| `defaultReasoningEffort` | `string` | 默认推理强度 |
| `contextWindow` | `number` | 上下文窗口 |
| `disabled` | `boolean` | 为 `true` 时从列表中隐藏运行时报告的这个模型 |

### 1.4 `NotificationConfig`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 名称；项目级与全局按不区分大小写的 `name` 合并 |
| `type` | `"log" \| "webhook" \| "feishu" \| "wecom" \| "telegram"` | 是 | 通道类型 |
| `url` | `string` | 按类型 | `webhook`、`feishu`、`wecom` 必填，是 Webhook 地址；`telegram` 可选，是 Bot API 地址（默认 `https://api.telegram.org`） |
| `secret` | `string` | 否 | `webhook` 的 Bearer 令牌，或 `feishu` 的加签密钥 |
| `botToken` | `string` | 按类型 | `telegram` 必填，Bot Token |
| `chatId` | `string \| number` | 按类型 | `telegram` 必填，目标会话 |
| `levels` | `("info" \| "success" \| "warning" \| "error")[]` | 否 | 只接收这些等级的通知（如 `["error"]`），不设则全部接收；指定 `target` 时同样生效 |
| `enabled` | `boolean` | 否 | 默认 `true`；`false` 时不投递（项目可以借此关掉一条全局通知） |

投递记录（`notification_deliveries`）只保存每个通道的 `name`、`type` 和结果，不保存 URL、密钥或 Token。

---

## 2. 项目配置（`projects/<id>/project.ts`）

```ts
import { defineProject } from "agent-orchestrator/sdk";

export default defineProject(({ env }) => ({
  displayName: "Reports",
  description: "Daily reports and other scheduled chores.",
  routing: { keywords: ["report", "日报"] },
  runtime: { type: "pi", model: "deepseek/deepseek-flash" },
  vars: { fundCodes: "110022,005827" },
  repository: {
    url: "git@github.com:me/app.git",
    auth: { type: "ssh-key", privateKey: env.DEPLOY_KEY! },
  },
}));
```

### 2.1 加载规则

- `storage.projectsDir` 下的每个子目录是一个项目，目录名就是项目 id（`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`）。以 `.` 开头的目录（共享的 `.skills`、`.listeners`、`.extensions`）不是项目。
- 每个项目目录必须有 `project.ts`，并 `export default defineProject(...)`。
- `defineProject` 接受一个对象，或一个 `({ env }) => 对象` 的函数。
- `env` 是项目目录下 `.env` 的内容。它同时作为项目的环境变量，提供给 `scripts/init.sh` / `sync.sh` 和项目代码的 `ctx.project.env`，但不进入 Prompt 模板。
- `enabled: false` 的项目不加载。
- 加载失败的项目（缺少 `project.ts`、导出不对、校验失败）会记 `error` 并跳过，其余项目照常加载。`orchestrator check` 会把这些问题列出来。
- 项目配置只在启动时读取，改动后要重启服务。

### 2.2 字段

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `displayName` | `string` | 是 | — | 展示名称 |
| `description` | `string` | 是 | — | 项目简介；关键词路由与 LLM 路由都会读它 |
| `enabled` | `boolean` | 否 | `true` | `false` 时不加载 |
| `routing.keywords` | `string[]` | 否 | `[]` | 消息里出现这些词时直接路由到本项目 |
| `routing.hints` | `string[]` | 否 | `[]` | 给 LLM 路由的补充说明 |
| `runtime.type` | `string` | 否 | `defaultRuntime` | 运行时（`codex`、`claude`、`pi`、`agy` 等） |
| `runtime.model` | `string` | 否 | 运行时默认 | 模型 |
| `runtime.reasoningEffort` | `ReasoningEffort` | 否 | 运行时默认 | `off \| minimal \| low \| medium \| high \| xhigh \| max \| ultra` |
| `runtime.mcpServers` | `McpServerConfig[]` | 否 | `[]` | 叠加在运行时原生配置之上的 MCP 服务，见 2.4 |
| `session.idleTimeoutMs` | `number` | 否 | `1800000`（30 分钟） | 空闲多久释放会话的运行时 |
| `session.archiveTimeoutMs` | `number` | 否 | `3600000`（60 分钟） | 空闲多久归档会话并删除其工作区 |
| `vars` | `Record<string, string \| number \| boolean>` | 否 | — | 非敏感变量，供 Prompt 模板 `{{vars.*}}` 与项目代码读取 |
| `repository` | `object` | 否 | — | 项目的代码仓库，见 2.3；不配时项目没有仓库 |
| `notifications` | `NotificationConfig[]` | 否 | — | 项目级通知，同名条目覆盖全局配置 |
| `extensions` | `Record<string, { enabled?: boolean, ... }>` | 否 | — | 按扩展 id 配置：`enabled: false` 关闭该扩展，其余字段交给扩展的 `options` schema 校验，见 [Extensions](extensions.md) |

### 2.3 仓库（`repository`）

**有仓库**时，每个会话、每次 Pipeline 运行都在它的一个 git worktree 里工作，分支分别是 `agent/<sessionId>`、`pipeline/<runId>`。

**没有仓库**（不配 `repository`）时，每个会话、每次 Pipeline 运行在数据目录下各得到一个空目录，不跑 git，适合只跑定时任务或做非代码工作的项目。

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `url` | `string` | 是 | — | Git 地址；本地路径按项目目录解析 |
| `baseBranch` | `string` | 否 | `"main"` | worktree 的起点分支 |
| `path` | `string` | 否 | `<dataDir>/bases/<id>` | 基础仓库位置，相对项目目录；常与 `scripts/init.sh` 配合 |
| `auth` | `object` | 否 | — | 见下 |
| `committer` | `{ name?, email? }` | 否 | — | 提交者；缺省回退 `GIT_AUTHOR_*`，再回退 `Agent Orchestrator` |

`auth` 只有三种写法：

| 写法 | 说明 |
| --- | --- |
| `{ type: "ssh-key", privateKey }` | 私钥内容：PEM 文本，或 PEM 的 base64（方便写进单行 `.env`）。启动时写成权限 `0600` 的文件 |
| `{ type: "ssh-key", keyPath }` | 私钥文件，相对项目目录 |
| `{ type: "token", token }` | HTTP 访问令牌，以 `Authorization: Bearer` 头发送 |

### 2.4 `McpServerConfig`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 服务名 |
| `url` | `string` | 与 `command` 二选一 | Streamable HTTP 地址 |
| `command` | `string` | 与 `url` 二选一 | Stdio 启动命令 |
| `args` | `string[]` | 否 | Stdio 参数 |
| `auth` | `string` | 否 | HTTP `Authorization` 头的值 |
| `headers` | `Record<string, string>` | 否 | HTTP 附加请求头 |
| `startupTimeoutSec` | `number` | 否 | 连接超时（TS MCP 客户端默认 30 秒） |
| `toolTimeoutSec` | `number` | 否 | 单次调用超时（TS MCP 客户端默认 60 秒） |
| `enabledTools` / `disabledTools` | `string[]` | 否 | 工具白名单 / 黑名单（黑名单优先） |
| `approvalMode` | `"auto" \| "prompt" \| "writes" \| "approve"` | 否 | 工具审批模式 |

## 3. 相关文档

- 运行时原生配置边界：[运行时与项目配置](runtime-setup.md)
- 仓库结构、启动与部署：[快速开始](../guides/getting-started.md)
- 编写项目代码：[编写托管项目](../guides/authoring-projects.md)
