# 快速开始

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **适用对象** | 新用户 / 开发者 |
| **最后更新** | `2026-12-05` |

Agent Orchestrator 是一个包。你自己的**项目仓库**依赖它，里面放服务配置和你的项目，用它的 `orchestrator` 命令启动。本文说明怎么先用自带的示例仓库试一试，再建自己的仓库，以及怎么部署。

## 1. 前置条件

- 已安装 [Bun](https://bun.sh/) 与 Git。
- 至少完成一个编码 Agent 运行时的原生登录（Codex / Claude Code / Pi / Antigravity `agy`），见 [运行时与项目配置](../references/runtime-setup.md)。
- 长期运行建议准备 PostgreSQL 16+；试用时可以不配数据库，数据放在内存里，重启即丢。

## 2. 项目仓库的结构

```text
my-agents/
├── package.json             # 依赖 agent-orchestrator，加上项目代码自己的依赖
├── tsconfig.json
├── orchestrator.config.ts   # 服务配置（defineConfig）
├── .env                     # 服务配置读取的密钥，不提交
└── projects/
    ├── AGENTS.md            # 只读全局工作区 _global_ 的 prompt
    ├── .skills/ .listeners/ .extensions/   # 所有项目共享（可选）
    └── reports/             # 一个项目，目录名就是项目 id
        ├── project.ts       # 项目配置（defineProject）
        ├── .env             # 项目自己的变量，不提交
        └── tasks/ pipelines/ tools/ hooks/ listeners/ extensions/ .skills/ scripts/
```

项目代码只从 `agent-orchestrator/sdk` 导入，zod 也只用它导出的 `z`。两份配置的字段见 [配置参考](../references/configuration.md)，项目代码的写法见 [编写托管项目](authoring-projects.md)。

## 3. 用示例仓库试用

服务仓库里的 `example/` 就是一个这样的项目仓库，在仓库的 workspace 里以 `workspace:*` 依赖服务本身：

```bash
git clone https://github.com/wnnce/agent-orchestrator.git
cd agent-orchestrator
bun install
cd web && bun install && bun run build && cd ..    # Web Studio，可选

cd example
cp .env.example .env     # 使用 PostgreSQL 时设置 DATABASE_URL
bun run db:migrate       # 仅使用 PostgreSQL 时
bun run check            # 加载全部项目代码，报告加载失败的部分
bun run start
```

开发服务本身时，在仓库根目录执行 `bun run dev`：它在 `example/` 下启动服务，改了代码会自动重启。

## 4. 建自己的仓库

1. 照第 2 节的结构建目录，或者直接复制 `example/` 再改。`package.json` 的脚本按包内路径调用命令：

   ```json
   {
     "private": true,
     "type": "module",
     "scripts": {
       "start": "bun node_modules/agent-orchestrator/src/cli.ts start",
       "check": "bun node_modules/agent-orchestrator/src/cli.ts check",
       "db:migrate": "bun node_modules/agent-orchestrator/src/cli.ts db migrate",
       "typecheck": "tsc --noEmit"
     }
   }
   ```

2. `tsconfig.json` 用与服务相同的编译选项（`moduleResolution: "Bundler"`、`allowImportingTsExtensions` 等，照抄 `example/tsconfig.json`），`tsc` 才能检查包里导出的 TS 源码。

3. 依赖服务包，按场景选一种：

   - **本地开发**：链接到本地的服务仓库，改了服务代码重启就生效，不用发布：

     ```bash
     cd ~/code/agent-orchestrator && bun link
     cd ~/code/my-agents && bun link agent-orchestrator --save   # 写入 "agent-orchestrator": "link:agent-orchestrator"
     bun install
     ```

   - **部署**：把服务仓库作为 git submodule 放进项目仓库，并声明为 workspace 成员。升级服务就是更新 submodule 指向的提交：

     ```bash
     git submodule add git@github.com:wnnce/agent-orchestrator.git agent-orchestrator
     ```

     ```json
     {
       "workspaces": ["agent-orchestrator"],
       "dependencies": { "agent-orchestrator": "workspace:*" }
     }
     ```

4. `bun run check` 通过后 `bun run start`。

## 5. Docker 部署

服务仓库提供运行时基础镜像 `infra/agent-runtime-base`（Bun、Node、Go、Python、Git 等）。项目仓库按 submodule 方式依赖服务，在自己的 Dockerfile 里基于它构建：

```dockerfile
FROM agent-orchestrator-runtime-base:local
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile \
 && cd agent-orchestrator/web && bun install --frozen-lockfile && bun run build
RUN chown -R agent:agent /app
USER agent
EXPOSE 7070
CMD ["bun", "agent-orchestrator/src/cli.ts", "start"]
```

- 基础镜像先构建一次：`docker buildx build --load -t agent-orchestrator-runtime-base:local infra/agent-runtime-base`（在服务仓库里执行）。
- `.env` 与项目的 `.env` 不进镜像，在运行时注入（环境变量、挂载或 secrets）。
- 数据目录（`storage.dataDir`）挂成卷。
- 使用 PostgreSQL 时，升级前先执行一次 `bun agent-orchestrator/src/cli.ts db migrate`。
- **运行服务的用户必须持有运行时凭据（`~/.codex`、`~/.claude` 等）和 SSH 密钥**，否则会话会静默失去认证。

## 6. 验证

```bash
curl http://127.0.0.1:7070/healthz        # {"status":"ok"}
curl http://127.0.0.1:7070/api/v1/projects
```

浏览器打开 Web Studio `http://127.0.0.1:7070/`，交互式 API 文档在 `/docs`。

## 7. 常见问题

| 现象 | 原因 | 处理方式 |
| --- | --- | --- |
| 访问 `/` 返回 404 | 包内的 `web/dist/index.html` 尚未构建 | 在服务仓库的 `web/` 下执行 `bun run build`，无需重启 |
| 某个项目没有加载 | `project.ts` 缺失、导出不对或校验失败 | 执行 `bun run check`，或看启动日志里的 `project not loaded` |
| 配了 `auth.token` 接口仍不鉴权 | `auth.allowUnauthenticated` 默认 `true` | 显式设为 `false` |
| 新建会话报认证失败 | 以错误的系统用户运行，读不到登录凭据 | 换成持有 `~/.codex` / `~/.claude` / SSH 密钥的用户 |
| 启动报缺少表或列 | 数据库没有执行最新迁移 | 执行 `bun run db:migrate` |

## 8. 相关文档

- 配置字段：[配置参考](../references/configuration.md)
- 运行时登录与凭据边界：[运行时与项目配置](../references/runtime-setup.md)
- 编写项目代码：[编写托管项目](authoring-projects.md)
- 升级与排障：[运维、升级与排障](operations.md)
