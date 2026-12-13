# Gateway、应用服务、聊天通道与通知

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/interfaces/gateway/`, `src/application/services/`, `src/application/router/`, `src/interfaces/channels/`, `src/platform/notifications/` |
| **最后更新** | `2026-12-04`（`Base Commit: aec9805`） |
| **相关文档** | [配置参考](../references/configuration.md) · [快速开始](../guides/getting-started.md) |

这一层承接所有外部流量与对外输出：`Gateway` 提供 HTTP / OpenAPI / SSE API 并托管 Web Studio 静态产物，`src/application/services/` 沉淀多入口共用的用例编排，`ProjectRouter` 负责在未指定项目时为新会话选出归属项目，`src/interfaces/channels/` 提供飞书和企业微信双向流式对话，而 `src/platform/notifications/` 独立负责任务、流水线和监听器的单向消息通知。

## 1. 职责与边界

- **负责**：
  - `src/interfaces/gateway/`：HTTP 接入、OpenAPI 契约（`@hono/zod-openapi`）、Bearer 鉴权、请求日志、HTTP 链路追踪、错误码映射，以及直接从磁盘托管 `web/dist`。
  - `src/application/services/`：`SessionService`（建会话路由、标题生成、任务会话只读守卫）与 `InboundService` + `MemoryInbox`（聊天入站去重、队列限流、控制命令 `/cancel` `/close`、回合投递）。
  - `src/application/router/`：四级责任链为新会话匹配目标项目。
  - `src/interfaces/channels/`：飞书、企业微信长连接双向对话，含流式卡片 / Markdown 节流渲染。
  - `src/platform/notifications/`：面向 `ctx.notify` 的单向出站通知注册表与 Outbox 异步派发队列。
- **不负责**：HTTP 路由里不写业务分支和组合逻辑（每条路由只调一个 service / runtime 部件 / store 方法并映射响应）；双向聊天通道与单向通知互不复用，避免把交互状态机混进简单推送里。
- **依赖方向**：`Gateway` / `Channels` → `App Services` / `ProjectManager` → 各 `ProjectRuntime` 部件。

## 2. 核心概念与状态

| 概念 | 说明 | 存储位置 | 维护方 |
| --- | --- | --- | --- |
| `Gateway` | 基于 Hono + `Bun.serve({ idleTimeout: 0 })` 的 HTTP 服务，保持 SSE 长连接不断开 | 进程内 | `src/interfaces/gateway/server.ts` |
| `MemoryInbox` | 入站聊天缓冲队列（活跃上限 256、历史记录保留 4096），按会话串行、支持控制命令插队 | 进程内存 | `src/application/services/inbox.ts` |
| `inbound_messages` | 跨重启的入站 `messageId` 去重表，靠数据库唯一约束原子占位 | `inbound_messages` 表 | `InboundService` |
| `RoutingPipeline` | 4 级项目路由链：粘性会话 → 关键词打分 → LLM 决策 → `_global_` 兜底 | 无状态 | `src/application/router/` |
| `NotificationOutbox` | 每项目独立的单向通知异步队列（并发 5，即时派发，无重试） | 内存队列 + `notification_deliveries` 表 | `src/platform/notifications/outbox.ts` |

## 3. 运行流程

### 3.1 HTTP 请求管道与鉴权分层

`Gateway` 按以下顺序挂载中间件和路由：

1. **追踪与日志**：`/api/v1/*` 和 `/hooks/*` 经过 `httpTracing()`（解析 W3C `traceparent`，创建 `SERVER` span，响应头返回 `x-trace-id`）；全局路由生成或透传 `x-request-id`。
2. **免鉴权根路由**：
   - `GET /healthz`（`{"status":"ok","version":"<运行中的版本>"}`）、`GET /readyz`（`{"status":"ready"}`）
   - `GET /openapi.json`（OpenAPI 3.1 规范）、`GET /docs`（Scalar 交互式接口文档）
   - `ALL /hooks/:projectId/:hookId`（各项目 Hook 自行验签）
3. **`/api/v1` 鉴权分层**：
   - `GET /api/v1/runtimes` 与 `GET /api/v1/runtimes/{runtimeType}/models` 在鉴权中间件之前注册，便于前端初始化。
   - 其余 `/api/v1/*` 仅当 `auth.allowUnauthenticated === false` **且** 配置了 `auth.token` 时校验 `Authorization: Bearer <token>`（注意：`allowUnauthenticated` 默认为 `true`）。
4. **Web Studio 静态托管（`mountWebUi`）**：当 `server.webDir` 下存在 `index.html` 时挂载；跳过 `/api` 与 `/hooks`，直接从磁盘读取静态文件，无扩展名路径回退返回 `index.html` 支持 SPA 前端路由（重新构建 `web/dist` 后无需重启后端）。

### 3.2 新会话项目路由（`ProjectRouter`）

```mermaid
flowchart LR
  Q["用户消息（未指定 projectId）"] --> T1{"1. 已有非归档会话？"}
  T1 -->|"是"| R1["锁定原项目（confidence 1.0）"]
  T1 -->|"否"| T2{"2. 关键词匹配最高分唯一？"}
  T2 -->|"是"| R2["命中该项目（0.6~0.95）"]
  T2 -->|"否 / 平局"| T3{"3. 配置了 router.apiKey？"}
  T3 -->|"是且置信达标"| R3["LLM 判定目标项目"]
  T3 -->|"否 / 未达标"| T4["4. 兜底到只读 _global_（0.5）"]
```

- **Tier 2 关键词匹配**：对项目 `id`、`displayName`、`routing.keywords` 及分词后的描述做大小写不敏感子串计分，必须唯一最高分才命中，平局继续向下走。
- **Tier 3 LLM 路由**：配置 `router.apiKey` 时调用 Jev System One 接口判定目标项目与是否明确指向具体项目（要求 `confidence >= 0.65` 且 `isSpecificProb >= 0.4`）。
- **Tier 4 全局兜底**：`SessionService` 默认开启 `enableGlobalFallback: true`，兜底进入只读 `_global_` 工作区。

### 3.3 双向聊天通道（Feishu / WeCom）与入站编排

```mermaid
sequenceDiagram
  participant IM as 飞书 / 企业微信（WebSocket）
  participant Inbox as MemoryInbox
  participant Inb as InboundService
  participant Sess as SessionService
  participant Stream as SessionStream

  IM->>Inbox: accept(envelope)
  Note over Inbox: 内存去重 + 同会话串行（/cancel /close 插队）
  Inbox->>Inb: dispatch(envelope)
  Inb->>Inb: Store.claimInboundMessage(messageId) 原子占位
  alt /cancel 或 /close
    Inb->>IM: prepareCommand() 准备回执
    Inb->>Sess: interrupt 或 close
    Inb-->>IM: 命令执行结束后调用回执
  else 普通消息
    Inb->>Sess: 无活跃会话时新建并绑定外部会话 ID
    Inb->>IM: beforeTurn() 接收预分配的回合 ID 并准备流式回复
    Inb->>Sess: submitTurn()（失败时回滚 beforeTurn 并释放去重占位）
    Stream-->>IM: 节流更新流式回复
  end
```

- **飞书（`src/interfaces/channels/feishu/`）**：通过 `@larksuiteoapi/node-sdk` 的 `WSClient` 建立持久长连接接收 `im.message.receive_v1`（无需公网回调 URL），忽略机器人消息、剥离 `@_user_N` 提及、以 `root_id ?? parent_id` 作为线程 ID；出站由 `FeishuSessionStreamer` 按默认 600ms 节流刷新交互卡片。
- **企业微信（`src/interfaces/channels/wecom/`）**：通过 `@wecom/aibot-node-sdk` 建立 WebSocket 长连接，支持群聊（`chatid`）与单聊（`from.userid`），剥离前导 `@Bot`；出站由 `WeComSessionStreamer` 按默认 250ms 节流调用 `replyStream` 流式更新 Markdown。
- **控制命令优先**：`/cancel [turnId]` 和 `/close` 不受入站队列上限拦截，且直接排在当前正在处理的单条消息之后（`/close` 还会取消该会话队列里尚未开始的积压消息）。

#### Telegram 私聊

Telegram 通道只接收白名单内的人类用户发来的私聊文本。普通私聊和各个话题独立绑定会话，回复回到原私聊或话题。配置字段见 [服务配置](../references/configuration.md#telegram-私聊)。

通道长轮询 `getUpdates`。跳过不符合条件的更新或拿到入站队列回执后，才推进 Telegram 的确认位置。确认后的消息仍可能在进程异常退出时随内存队列丢失。网络和服务端故障会触发退避，限流按 Telegram 指定的时间重试。遇到 HTTP 409，轮询会停止并保留待处理更新。排除同一 Bot 上的其他轮询实例或 webhook 后，重启服务即可恢复接收。

通道按回合 ID 显示原生草稿，并把最终回复分段发成持久消息。HTML 实体解析失败时，该段会改发纯文本。代理若明确不支持草稿接口，通道会显示输入状态并在回合结束时发送回复。回合失败或中断时，最终回复先说明状态，再附上已有的文本。

`/cancel` 请求中断当前回合，草稿上的停止按钮只中断与草稿匹配的回合。Telegram 发起的回合通过最终回复报告中断。若 `/cancel` 成功中断同一会话中从 Studio 等入口发起的回合，通道会发送一次中断提示。`/close` 或 Studio 关闭会话后，通道在该会话已收到的最终回复之后发送一次关闭提示。`/cancel` 和 `/close` 在找不到会话时会提示用户。上述消息通过出站队列发送，即使 Telegram 限流，同一会话仍可继续处理后续命令。

### 3.4 单向出站通知（`src/platform/notifications/`）

- **配置合并**：服务配置中的全局 `notifications` 与 `project.ts` 中的项目级 `notifications` 按 `name`（不区分大小写）合并，项目级同名条目覆盖全局配置。
- **消息模型**：`NotificationMessage`（`src/domain/notification.ts`）只描述内容：`title`、`level`、`summary`、`fields`、`body`（Markdown）、`links`、`metadata`。没有“纯文本版”和“Markdown 版”两份，需要纯文本的地方由 `src/platform/format/notification.ts` 从结构生成。各字段在各通道的样子见 [ProjectContext 参考](../references/project-context-and-tools.md#2-projectcontext-公共能力)。
- **支持的通道**：每个通道都用自己 Webhook 当前的消息格式，所有通知走同一条渲染路径。
  - `log`：输出结构化日志。
  - `webhook`：`POST` 整个 `NotificationMessage` 到 `url`（可选 `Authorization: Bearer <secret>`）。
  - `feishu`：飞书自定义机器人 Webhook（可选 HMAC-SHA256 `secret`），发卡片 JSON 2.0；自定义机器人的按钮只能跳转链接。
  - `wecom`：企微群机器人 Webhook，发 `markdown_v2`（它没有颜色，等级用图标表示），整条超过 4096 字节时只截断正文。
  - `telegram`：Bot API `sendMessage`，HTML 加 URL 按钮；被拒收（HTTP 400）时改发纯文本。
- **选择与投递**：`NotificationHub.select` 选出 `enabled !== false`、`levels` 包含消息等级、且被 `target`（`"all"`、类型或名称）选中的通道；`NotificationOutbox.queue` 立即返回这些通道的名字，后台各发一次，汇总为 `sent` / `partial` / `failed` 写入 `notification_deliveries`。记录里只有每个通道的名称、类型和结果，不含配置里的地址和密钥。

## 4. 关键约束

1. **薄路由原则**：`src/interfaces/gateway/routes/` 只负责参数验证、调用单个下游方法与响应映射，不放业务编排，保证所有业务规则都可以脱离 Hono 单独测试。
2. **双层入站去重且可失败重试**：`MemoryInbox` 做进程内去重，`Store.claimInboundMessage` 做跨重启去重；一旦投递回合前失败，立即释放去重占位，允许平台重推成功。
3. **双向通道与单向通知解耦**：`channels/` 维护长连接、线程绑定和流式渲染；`notifications/` 只管一次性消息推送与审计记录。
4. **错误统一通过 `AppError` 映射**：底层抛出 `src/domain/errors.ts` 子类，`Gateway` 统一转成标准 HTTP 状态码与 `{ error, message }`。

## 5. 并发、失败与恢复

- **SSE 与 Tracing**：`httpTracing()` 在响应头返回时即结束 HTTP span，避免长连接 SSE 永久挂起 OTel span。
- **标题异步生成**：`SessionService` 在未指定标题时后台触发 `SessionTitleGenerator`（配置 `titles.apiKey` 时调 OpenAI 兼容接口，否则截取首行前 24 字符），生成失败静默降级，不阻塞首回合执行。
- **停服顺序保障回复送达**：`startOrchestrator()` 返回的 `stop()`先停 HTTP 监听、再停 `inbound.stop()` 排空在途入站消息，然后才关闭 `channels`（确保正在处理的回复仍能发回飞书/企微），最后停止 `ProjectManager` 并排空各项目的 `NotificationOutbox`。

## 6. 已知限制与历史资料

- **已知限制**：
  - `NotificationOutbox` 为内存队列且失败后不自动重试，进程异常崩溃时未发出的队列消息不会恢复（已发出的均有 `notification_deliveries` 审计记录）。
  - 飞书渠道仅支持 WebSocket 长连接模式，没有内置 HTTP Webhook 回调入口。
  - `auth.allowUnauthenticated` 默认为 `true`，部署到公网前需显式设为 `false` 并配置 `auth.token`。
- **相关设计**：[Design 12](../designs/12-web-routing-standardization/README.md) · [Design 14](../designs/14-opentelemetry-tracing/README.md) · [Design 17](../designs/17-gateway-application-services/README.md)
