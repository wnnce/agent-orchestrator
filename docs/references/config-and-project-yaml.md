# 服务配置与项目配置参考

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/platform/config/service.ts`, `src/platform/config/config.ts`, `src/domain/schemas.ts` |
| **最后更新** | `2026-12-02` |

本文定义全局服务配置文件 `config.yaml` 与单个托管项目配置文件 `projects/<id>/project.yaml` 的字段契约。如与源码存在差异，以源码为准并同步更新本文。

## 1. 服务配置（`config.yaml`）

启动时默认读取工作目录下的 `config.yaml`（可通过 `--config <path>` 或 `-c <path>` 指定）。配置中所有相对路径按 YAML 文件所在目录解析，采用严格校验（不允许未知字段）。

### 1.1 顶层与各分组字段

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `defaultRuntime` | `string` | 否 | `"codex"` | 未指定 `runtime.type` 的项目与 `_global_` 使用的默认运行时 |
| `server.host` | `string` | 否 | `"0.0.0.0"` | HTTP 监听地址 |
| `server.port` | `number` | 否 | `7070` | HTTP 监听端口（`1..65535`） |
| `server.webDir` | `string` | 否 | `"web/dist"` | Web Studio 构建产物目录（存在 `index.html` 时自动托管） |
| `logging.level` | `"debug" \| "info" \| "warn" \| "error"` | 否 | `"info"` | 日志输出级别 |
| `tracing.enabled` | `boolean` | 否 | `false` | 是否启用 OpenTelemetry 链路追踪 |
| `tracing.serviceName` | `string` | 否 | `"agent-orchestrator"` | 服务名（未配时回退读取 `OTEL_*` 环境变量） |
| `tracing.environment` | `string` | 否 | — | 部署环境标签 |
| `tracing.endpoint` | `string` | 否 | — | OTLP/HTTP 上报地址 |
| `tracing.headers` | `Record<string, string>` | 否 | `{}` | 上报附带的 HTTP 请求头 |
| `tracing.sampleRate` | `number` | 否 | `1` | 采样率（`0..1`） |
| `storage.dataDir` | `string` | 否 | `".data"` | 基础仓库、worktree 与密钥目录根路径 |
| `storage.projectsDir` | `string` | 否 | `"projects"` | 托管项目配置扫描目录 |
| `storage.artifactDir` | `string` | 否 | `<dataDir>/artifacts` | 产物文件存储目录 |
| `storage.databaseUrl` | `string` | 否 | — | PostgreSQL 连接串；留空则使用内存 `MemoryStore` |
| `storage.runtimeModelsFile` | `string` | 否 | `<configDir>/runtime-models.json` | 可选的运行时模型列表覆写文件 |
| `auth.token` | `string` | 否 | — | `/api/v1` Bearer 鉴权令牌 |
| `auth.allowUnauthenticated` | `boolean` | 否 | `true` | 是否放行未鉴权请求；设为 `false` 且配置了 `auth.token` 时才强制校验 |
| `router.model` | `string` | 否 | — | LLM 项目路由模型（启用 LLM 路由需配 `router.apiKey`） |
| `router.apiKey` | `string` | 否 | — | LLM 项目路由 API Key |
| `router.baseUrl` | `string` | 否 | `"https://api.openai.com/v1"` | 路由接口基础地址 |
| `titles.model` | `string` | 否 | — | 会话自动命名模型（缺省时截取首行前 24 字符） |
| `titles.apiKey` | `string` | 否 | — | 自动命名 API Key |
| `titles.baseUrl` | `string` | 否 | `"https://api.openai.com/v1"` | 自动命名 OpenAI 兼容接口地址 |
| `channels.feishu` | `object` | 否 | `{ enabled: false }` | `{ enabled, appId?, appSecret?, apiBaseUrl? }`；启用时 `appId`、`appSecret` 必填 |
| `channels.wecom` | `object` | 否 | `{ enabled: false }` | `{ enabled, botId?, secret?, wsUrl? }`；启用时 `botId`、`secret` 必填 |
| `channels.telegram` | `object` | 否 | 默认关闭 | Bot 私聊配置，字段见下表 |
| `notifications` | `NotificationConfig[]` | 否 | `[]` | 全局单向通知配置，可被项目同名条目覆盖 |

### Telegram 私聊

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `false` | 启用 Bot API 长轮询 |
| `botToken` | `string` | 无 | 启用时填写 BotFather 签发的 Token |
| `allowedUserIds` | `(string \| number)[]` | `[]` | 允许发送消息的 Telegram 用户 ID |
| `allowedChatIds` | `(string \| number)[]` | `[]` | 允许接入的 Telegram 私聊 ID |
| `apiBaseUrl` | `string` | `https://api.telegram.org` | 可填写 HTTP(S) 反向代理的基础地址，代理须转发 `/bot<token>/<method>` 路径和 JSON，并允许至少 30 秒的长轮询 |

启用时至少填写一份白名单。两份都填写时，用户 ID 和私聊 ID 必须分别命中对应名单。ID 须为正的安全整数，可以填写为数字或十进制字符串，统一按十进制字符串匹配。单向发送仍通过 `notifications` 配置。

### 1.2 `NotificationConfig` 结构

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 配置名称（与项目级配置按不区分大小写的 `name` 合并） |
| `type` | `"log" \| "webhook" \| "feishu" \| "wecom" \| "telegram"` | 是 | 通知通道类型 |
| `url` | `string` | 按类型 | `webhook`、`feishu`、`wecom` 的回调地址；`telegram` 可选自定义代理地址 |
| `secret` | `string` | 否 | `webhook` 的 Bearer 令牌、`feishu` 的加签密钥或 `telegram` 备选 token |
| `botToken` | `string` | 按类型 | `telegram` 机器人 Token |
| `chatId` | `string` | 按类型 | `telegram` 目标会话 ID |
| `enabled` | `boolean` | 否 | 默认 `true`；为 `false` 时跳过投递 |

---

## 2. 项目配置（`projects/<id>/project.yaml`）

### 2.1 发现与环境变量插值规则

- 扫描 `storage.projectsDir` 下的子目录，依次查找 `project.yaml`、`project.yml`、`config.yaml`、`config.yml`、`<dir>.yaml`、`<dir>.yml`；同时支持顶层 `.yaml`/`.yml` 文件（跳过 `taskfile*`）。
- 同目录若存在 `.env` 文件，会自动解析并用于替换 YAML 中的 `{env:VAR}`（优先级：`.env` 高于 `process.env`）；`.env` 中的键值也会并入 `project.env`（显式写在 YAML `env` 下的同名项优先）。
- `vars` 中未解析成功的 `{env:...}` 会记 `warn` 并剔除。

### 2.2 字段说明

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | `string` | 否 | 目录名 | 项目唯一标识，匹配 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`（也可嵌套在 `project:` 下） |
| `displayName` | `string` | 否 | `id` | 展示名称 |
| `description` | `string` | 否 | `displayName` | 项目简介，参与关键词与 LLM 路由 |
| `tags` | `string[]` | 否 | — | 项目标签 |
| `enabled` | `boolean` | 否 | `true` | 为 `false` 时跳过加载该项目 |
| `routing` | `object` | 否 | 自动生成 | `{ keywords?: string[], jiraProjectKeys?: string[], routingHints?: string[], summary?: string }` |
| `runtime.type` | `string` | 否 | 全局 `defaultRuntime` | 运行时类型（`codex`、`claude`、`pi`、`agy` 等） |
| `runtime.model` | `string` | 否 | 运行时原生默认 | 模型名称 |
| `runtime.reasoningEffort` | `ReasoningEffort` | 否 | 运行时原生默认 | `off \| minimal \| low \| medium \| high \| xhigh \| max \| ultra` |
| `runtime.mcpServers` | `McpServerConfig[]` | 否 | `[]` | 项目级额外 MCP 服务（叠加在运行时原生 MCP 之上） |
| `session.idleTimeoutMs` | `number` | 否 | `1800000`（30m） | 会话空闲挂起阈值 |
| `session.archiveTimeoutMs` | `number` | 否 | `3600000`（60m） | 会话空闲归档阈值 |
| `repository.url` | `string` | 配合 `repository` | — | Git 仓库地址；空字符串表示不跑 Git，仅创建普通隔离目录 |
| `repository.baseBranch` | `string` | 配合 `repository` | — | 基准分支（worktree 基于它创建） |
| `repository.path` | `string` | 否 | `<dataDir>/bases/<id>` | 本地基础仓库路径（相对 `projectDir` 解析） |
| `repository.auth` | `object` | 否 | — | `ssh-key`（`key` / `keyPath` / `keyEnv` / `keyContent` / `keyContentEnv`）或 `token`（`token` / `tokenEnv`） |
| `repository.committer` | `object` | 否 | — | `{ name?, email? }`，缺省回退 `GIT_AUTHOR_*` 或 `Agent Orchestrator` |
| `vars` | `Record<string, string \| number \| boolean>` | 否 | `{}` | 非敏感项目变量，供 Prompt 模板 `{{ vars.* }}` 与项目代码读取 |
| `env` | `Record<string, string>` | 否 | `{}` | 注入给 `scripts/`、MCP Stdio 进程与 `ctx.project.env` 的环境变量（不会暴露给 Prompt 模板） |
| `credentials` | `Record<string, string>` | 否 | `{}` | 项目凭据映射（不会暴露给 Prompt 模板） |
| `notifications` | `NotificationConfig[]` | 否 | `[]` | 项目级通知配置，同名项覆盖全局 `config.yaml` 配置 |
| `extensions` | `Record<string, { enabled?: boolean, ... }>` | 否 | `{}` | 按扩展 id 配置：`enabled: false` 关闭该扩展，其余字段交给扩展的 `options` schema 校验，见 [Extensions](extensions.md#8-projectyaml-配置)；内置扩展 `memory` 的配置见 [项目记忆](project-memory.md#4-内置扩展-memory) |

### 2.3 `McpServerConfig` 字段

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | MCP 服务名 |
| `url` | `string` | 二选一 | Streamable HTTP 服务地址（与 `command` 互斥） |
| `command` | `string` | 二选一 | Stdio 启动命令（与 `url` 互斥） |
| `args` | `string[]` | 否 | Stdio 命令行参数 |
| `auth` | `string` | 否 | HTTP `Authorization` 请求头值 |
| `headers` / `http_headers` | `Record<string, string>` | 否 | HTTP 附加请求头 |
| `startupTimeoutSec` | `number` | 否 | 连接超时秒数（TS MCP 客户端默认 30s） |
| `toolTimeoutSec` | `number` | 否 | 单次工具调用超时秒数（TS MCP 客户端默认 60s） |
| `enabledTools` | `string[]` | 否 | 工具白名单 |
| `disabledTools` | `string[]` | 否 | 工具黑名单（优先于白名单） |
| `approvalMode` | `"auto" \| "prompt" \| "writes" \| "approve"` | 否 | 工具审批模式 |

## 3. 相关文档

- 运行时原生配置边界：[运行时与项目配置](runtime-setup.md)
- 快速启动指南：[快速开始](../guides/getting-started.md)
- 编写托管项目：[编写托管项目](../guides/authoring-projects.md)
