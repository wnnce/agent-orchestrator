# 运维、升级与排障

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **适用对象** | 运维 / 自托管维护者 |
| **最后更新** | `2026-12-02` |

本文说明运行中实例的安全升级步骤、数据库迁移、模块热重载、日志与链路追踪配置，以及常见线上故障排查方法。

## 1. 前置条件

- 明确运行服务所使用的系统用户（例如容器内的 `agent` 用户），升级和重启全程保持同一用户，避免丢失 `~/.codex` / `~/.claude` / `~/.pi/agent` / SSH 凭据。
- 明确持久化方式（PostgreSQL 需在重启前先执行迁移）。

## 2. 安全升级与重启流程

### 2.1 停服前确认无活跃执行

重启会中断正在进行的 Agent 回合，并将 `running` 状态的流水线节点在重启后标为 `failed (runtime_restarted)`。停服前先确认没有正在执行的回合、流水线节点或任务：

- 检查接口：`GET /healthz`、`GET /api/v1/sessions`、各项目的流水线运行状态。
- 如使用 PostgreSQL，也可直接检查 `turns`、`pipeline_runs`、`pipeline_node_runs`、`task_executions` 中是否还有 `in_progress` / `running` 记录。

### 2.2 平滑停服

向 `orchestrator start` 的进程发送 `SIGTERM` 或 `SIGINT`（不要直接 `kill -9`）：

- 服务会按顺序停止 HTTP 监听 → 排空入站消息 → 关闭飞书/企微连接 → 停止流水线、任务、回合与定时唤醒 → 等待监听器收尾并排空通知队列 → 关闭数据库连接和 OTel 追踪。
- 在日志中看到 `service shutdown completed` 即表示优雅退出完成。

### 2.3 构建、迁移与拉起

1. **同步代码时保留运行时数据**：切勿覆盖项目仓库的 `.env`、`.data/`、各项目下的 `.env` 和 `repos/`。
2. **链接本地服务仓库、只改了前端 `web/` 时**：在服务的 `web/` 下执行 `bun run build` 生成 `web/dist/` 即可，`Gateway` 直接从磁盘读取静态文件，**不需要重启后端**。
3. **升级服务版本时**：先在项目仓库里执行 `orchestrator upgrade`（按 `latest` / `next` 通道把依赖换成最新版本的 Release 包并安装，见[快速开始](getting-started.md)），检查通过后提交 `package.json` 和 `bun.lock`。部署的机器上：

```bash
bun install --frozen-lockfile
bun run check        # 新版本下项目代码与配置都还能加载
bun run db:migrate   # 使用 PostgreSQL 时
bun run start
```

Release 包里已带构建好的 Web Studio；服务直接运行 TS 源码，没有单独的构建步骤。启动后 `GET /healthz` 返回的 `version` 就是正在运行的版本，启动日志 `service bootstrap started` 和链路追踪的 `service.version` 也带着它。

## 3. 验证方式

```bash
# 1. 健康探针
curl -sf http://127.0.0.1:7070/healthz

# 2. 确认所有项目已加载
curl -sf http://127.0.0.1:7070/api/v1/projects

# 3. 确认 OpenAPI 路由与新前端资源已生效
curl -sf http://127.0.0.1:7070/openapi.json | head -c 200
curl -sf http://127.0.0.1:7070/ | grep assets/index-
```

同时查看启动日志，确认各项目的 `project runtime started`、`tasks` / `hooks` / `listeners` 加载以及 `gateway listening` 均无报错，飞书/企微长连接已重连成功。

## 4. 模块热重载

修改已有项目的 `tasks/`、`hooks/`、`listeners/`、`pipelines/` 后无需重启服务：

```bash
curl -X POST http://127.0.0.1:7070/api/v1/projects/<projectId>/reload/<kind>
```

`<kind>` 支持 `tasks`、`hooks`、`listeners`、`pipelines`。详见 [Project Reload 参考](../references/project-reload.md)。

## 5. 日志与 OpenTelemetry 链路追踪

- **结构化日志**：输出 JSON 行，自动注入当前 span 的 `traceId` 和 `spanId`，并对字段名包含 `token`、`secret`、`password`、`authorization`、`cookie`、`private_key`、`api_key` 的值自动脱敏为 `[REDACTED]`。`warn` / `error` 日志同时作为事件挂到当前 span 上（只带级别、消息和错误类型）。
- **OTel 链路追踪**：在 `orchestrator.config.ts` 中开启 `tracing.enabled: true` 并配置 `endpoint`（OTLP/HTTP），或通过标准 `OTEL_*` 环境变量配置。每次 HTTP 请求都会返回 `x-trace-id` 与 `x-request-id` 响应头。
- **一条 trace 里有什么**：HTTP 请求与入站消息、Agent 回合及其中的工具和命令、每次项目代码的执行（任务、Hook、监听器、扩展、Pipeline 节点与清理）、所有出站 HTTP（路由与标题 LLM、通知、飞书、Telegram、MCP、`ctx.http`）、Store 操作与 SQL 语句（含等待连接池）、工作区准备与 `scripts/init.sh` / `sync.sh`。每个 span 带 `outcome`（`ok` / `error` / `timeout` / `aborted`），可按它筛选超时和失败。
- **跨越时间的工作**：Pipeline 节点、定时唤醒和 Pipeline 清理各自开新 trace，并 link 到发起它们的操作；按 `pipeline.run_id`、`session.id` 等属性可以查到同一条运行或会话的所有 trace。结构说明见 [可观测性](../architecture/observability.md)。

## 6. 常见问题

| 现象 | 原因 | 处理方式 |
| --- | --- | --- |
| 重启后某条流水线节点变成 `failed`（`runtime_restarted`） | 停服时该节点正在 `running`，为防止重复产生外部副作用，启动对账故意不自动重放 | 检查外部副作用状态后，在 Studio 或通过 `/retry` 接口手动重试（代码节点可选保留 `stepState`） |
| 升级后旧项目的监听器不再告警 | 项目代码引用了变更后的状态名或 SDK（例如旧版 `waiting_confirmation`） | 核对项目下 `listeners/` 和 `pipelines/prompts/` 并热重载或重启 |
| 前端代码已同步但页面未变化 | 未重新执行 `cd web && bun run build`，或浏览器命中旧缓存 | 重新构建 `web/dist` 后在浏览器强制刷新 |
| 某条定时任务按点没跑 | 上一次执行尚未结束被 single-flight 跳过，或 `enabled: false` | 调用 `GET /api/v1/projects/<id>/tasks` 查看 `isScheduled` / `nextRun` 及最近执行日志 |
| 外部系统回调 `/hooks/...` 返回 `500` | Hook 处理器抛出非 `AppError` 异常或超过 `timeoutMs`（默认 30s） | 按响应头 `x-trace-id` / `x-request-id` 在服务日志里检索 `project hook failed` |

## 7. 相关文档

- 配置说明：[配置参考](../references/configuration.md)
- 存储与恢复机制：[Workspace 与持久化层](../architecture/workspace-and-persistence.md) · [Pipeline](../architecture/pipeline.md)
