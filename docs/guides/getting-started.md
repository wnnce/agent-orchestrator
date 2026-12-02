# 快速开始

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **适用对象** | 新用户 / 开发者 |
| **最后更新** | `2026-12-02` |

本文说明如何在本地或 Docker 中启动 Agent Orchestrator，初始化数据库，并验证 Web Studio 与 API 正常运行。

## 1. 前置条件

- 已安装 [Bun](https://bun.sh/) 与 Git。
- 至少完成一个编码 Agent 运行时的原生登录配置（Codex / Claude Code / Pi / Antigravity `agy`），详见 [运行时与项目配置](../references/runtime-setup.md)。
- 生产或长期运行建议准备 PostgreSQL 16+；本地快速体验可不配数据库，自动使用内存存储。

## 2. 本地启动

### 2.1 安装依赖并构建前端

```bash
bun install
cd web && bun install && bun run build && cd ..
```

### 2.2 准备配置文件

从模板复制 `config.yaml`：

```bash
cp config.example.yaml config.yaml
```

按需修改关键项（完整字段见 [配置参考](../references/config-and-project-yaml.md)）：

- `defaultRuntime`：默认运行时（如 `codex`、`claude`、`pi`、`agy`）。
- `storage.databaseUrl`：填入 PostgreSQL 连接串；留空则使用内存模式（重启不保留数据）。
- `auth.token` 与 `auth.allowUnauthenticated`：对外暴露服务时，务必设置 `token` 并将 `allowUnauthenticated` 改为 `false`。

### 2.3 初始化数据库（仅使用 PostgreSQL 时）

```bash
bun run db:init
# 如配置文件不在默认路径：
# bun run db:init --config /path/to/config.yaml
```

### 2.4 启动服务

开发模式（直接跑 TypeScript 源码）：

```bash
bun run dev
```

生产构建运行：

```bash
bun run build
bun run start
```

## 3. 验证方式

1. 检查健康探针与 API 文档：

```bash
curl http://127.0.0.1:7070/healthz
# 预期返回：{"status":"ok"}

curl http://127.0.0.1:7070/api/v1/runtimes
```

2. 在浏览器打开：
   - Web Studio：`http://127.0.0.1:7070/`
   - 交互式 API 文档（Scalar）：`http://127.0.0.1:7070/docs`

## 4. Docker 部署

仓库自带 `infra/agent-runtime-base/Dockerfile`、`Dockerfile` 和 `docker-compose.yaml`：

1. 准备好宿主机上的 `config.yaml` 和托管项目目录。
2. 构建并启动容器：

```bash
docker compose --profile build build agent-runtime-base
docker compose up -d --build
```

容器默认以非 root 的 `agent` 用户运行在 `7070` 端口，数据挂载在 `/app/.data`，`./config.yaml` 只读挂载到 `/app/config.yaml`。**请确保运行服务的 `agent` 用户拥有对应的运行时凭据（`~/.codex`、`~/.claude` 等）和 SSH 密钥**，否则会话会静默失去认证。

## 5. 常见问题

| 现象 | 原因 | 处理方式 |
| --- | --- | --- |
| 访问 `/` 返回 404 | `web/dist/index.html` 尚未构建 | 执行 `cd web && bun run build`，无需重启后端即可刷新生效 |
| 配了 `auth.token` 但接口依然无需鉴权 | `auth.allowUnauthenticated` 默认值为 `true` | 在 `config.yaml` 中显式设置 `auth.allowUnauthenticated: false` |
| 启动后新建会话报认证失败 | 以错误系统用户（如 root）启动，读不到登录凭据 | 切换到持有 `~/.codex` / `~/.claude` / SSH 密钥的用户运行服务 |
| 启动报错缺少表或列 | 数据库未执行最新迁移 | 执行 `bun run db:init` 应用 `database/migrations/` |

## 6. 相关文档

- 运行时登录与凭据边界：[运行时与项目配置](../references/runtime-setup.md)
- 配置全字段说明：[配置参考](../references/config-and-project-yaml.md)
- 编写第一个托管项目：[编写托管项目](authoring-projects.md)
