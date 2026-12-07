# Design 26: 服务包化与 TS 配置

| 字段 | 值 |
| --- | --- |
| **Status** | `Implemented` |
| **Target Module** | `package.json`、`src/cli.ts`（新增）、`src/orchestrator.ts`（新增，取代 `src/main.ts`）、`src/sdk/`、`src/platform/config/`、`src/domain/`、`src/platform/workspace/`、`src/core/session/`、`src/agents/`、`example/`（新增，取代 `projects/`） |
| **Base Commit** | `fcb22a56acba074d143607051aa4ee8c0aeea7c1` |
| **Created** | `2026-12-05` |
| **Updated** | `2026-12-05` |
| **Related ADRs** | 无 |

## 1. 背景与思路

现在要用这个服务，得 clone 整个仓库，把私有项目放进 `projects/`（靠 `.gitignore` 排除），再从仓库根目录启动。私有项目和服务挤在一个工作区里：项目代码用 `../../../src/sdk/index.ts` 这样的相对路径引用 SDK，几处代码默认“当前目录下的 `projects/`”，服务配置和项目配置是 YAML，靠 `{env:XXX}` 插值读密钥，还背着好几层兼容旧写法的预处理。

这次把服务变成一个**包**：私有仓库依赖它、用它的 CLI 启动，业务代码从 `agent-orchestrator/sdk` 导入。同时把两份配置也改成 TS，和项目里已经全是 `defineX` 的任务、工具、Pipeline 保持一致，并借这次切换删掉配置里的历史包袱。旧的用法不保留。

## 2. 目标与非目标

- **目标**：
  - 私有仓库只依赖这个包就能写业务代码、启动服务；服务仓库里不再有放私有项目的地方。
  - 只有一个入口：CLI（`start`、`db migrate`、`check`），以及它背后的 `startOrchestrator()`。
  - 服务配置 `orchestrator.config.ts`、项目配置 `project.ts`，都由 SDK 的 `defineConfig` / `defineProject` 定义，加载时用 zod 校验。
  - 项目可以没有代码仓库（只跑定时任务）。
  - 删掉配置的兼容逻辑、重复字段和没人读的字段。
- **非目标**：
  - 不发布 npm 包；构建产物、类型声明打包都不做。
  - 不做 `agent-orchestrator/testing` 这类测试辅助导出。
  - 不动事件旧别名（`domain/events.ts`）和 `legacyWorktreePath`：它们关系到已经存下的数据，另行处理。

## 3. 设计方案

### 3.1 包与入口

`package.json`：

- `exports`：`"."` → `src/orchestrator.ts`（`startOrchestrator`），`"./sdk"` → `src/sdk/index.ts`。导出的是 TS 源码，Bun 直接运行，私有仓库的 `tsc` 也能直接检查（原型已验证）。
- `bin`：`orchestrator` → `src/cli.ts`。
- `workspaces: ["example"]`，让仓库里的示例以包名依赖本包（见 3.6）。
- 仍是 `private: true`。

入口：

| 文件 | 职责 |
| --- | --- |
| `src/orchestrator.ts` | 组合根：`startOrchestrator({ config })` 按现在 `main.ts` 的顺序装配并启动，返回 `{ stop() }`；不处理信号、不退出进程 |
| `src/cli.ts` | 解析命令和 `--config`（默认当前目录的 `orchestrator.config.ts`），加载配置；`start` 调 `startOrchestrator` 并在 SIGINT/SIGTERM 时 `stop()`；`db migrate` 应用 `database/migrations`；`check` 见下 |

`check` 加载服务配置、所有项目配置，再用启动时同样的加载器导入每个项目的任务、Pipeline、工具、钩子、监听器和扩展，逐个报告错误，有错误时以非 0 退出；它不连数据库、不启动调度和网关，适合放在私有仓库的 CI 里。

删除：`src/main.ts`、`scripts/init-database.ts`、`package.json` 的 `dev` / `start` / `build` / `db:init`、根目录的 `Dockerfile` 和 `docker-compose.yaml`（部署归私有仓库，见 3.7）。`tests/architecture.test.ts` 把 `cli.ts`、`orchestrator.ts` 当作组合根，规则与原来的 `main.ts` 相同。

路径分两类，不再有任何默认“当前目录”的地方：

- **包自带的资源**按包的位置解析：数据库迁移、Web Studio 的构建产物（`web/dist`）。
- **用户的东西**按服务配置文件所在目录解析：`projectsDir`、`dataDir`、`artifactDir`。工作区、`_global_` 等原来用 `process.cwd()` 兜底的地方一律改用配置。

### 3.2 服务配置：`orchestrator.config.ts`

```ts
import { defineConfig } from "agent-orchestrator/sdk";

export default defineConfig({
  server: { port: 7070 },
  storage: { databaseUrl: process.env.DATABASE_URL },
  channels: { feishu: { enabled: true, appId: process.env.FEISHU_APP_ID, appSecret: process.env.FEISHU_APP_SECRET } },
});
```

- 结构就是现在的分层结构（`server`、`logging`、`tracing`、`storage`、`auth`、`router`、`titles`、`channels`、`notifications`、`defaultRuntime`），`defineConfig` 的参数类型由 zod schema 的输入类型推出，返回值原样导出，CLI 加载后再用 schema 校验、填默认值、解析路径。
- 密钥从环境变量读；Bun 会自动加载工作目录下的 `.env`。
- `runtime-models.json` 并入配置的 `runtimeModels: { [runtimeType]: RuntimeModelOverride[] }`；删除 `storage.runtimeModelsFile`、JSON 文件及其“平铺或嵌套两种格式”的解析。
- 删除：`normalizeRawConfig`（平铺字段兼容）、`AppConfig` 上的平铺访问器（`config.port`、`config.databaseUrl` 等，全部改用分层字段）、YAML 加载、报错时的旧字段名提示。

### 3.3 项目配置：`project.ts`

每个项目是 `projectsDir` 下的一个目录，**目录名就是项目 id**，配置在目录里的 `project.ts`：

```ts
import { defineProject } from "agent-orchestrator/sdk";

export default defineProject(({ env }) => ({
  displayName: "Reports",
  description: "Daily reports and other scheduled chores.",
  routing: { keywords: ["report", "日报"] },
  runtime: { type: "pi", model: "deepseek/deepseek-flash" },
  repository: {
    url: "git@github.com:me/app.git",
    auth: { type: "ssh-key", privateKey: env.DEPLOY_KEY },
  },
}));
```

- `defineProject` 接受对象，或接受 `({ env }) => 对象` 的函数；`env` 是项目目录下 `.env` 的内容，同时仍作为项目的环境变量提供给会话进程和 `ctx.env`（语义不变）。
- 字段：`displayName`、`description`（必填）；`enabled`、`routing`、`runtime`、`session`、`vars`、`repository`、`notifications`、`extensions`（可选）。
- 精简：
  - `routing` 只剩 `keywords` 和 `hints`。路由器用项目的 id、`displayName`、`description` 加上这两项；`routing.projectId` / `displayName` / `summary` / `jiraProjectKeys` 删除。
  - `repository.auth` 只剩 `{ type: "ssh-key", privateKey | keyPath }` 和 `{ type: "token", token }`；`key`、`keyContent`、`keyEnv`、`keyContentEnv`、`tokenEnv` 删除（密钥由 `env` 直接给）。
  - MCP 服务器只用 `headers`，删除 `http_headers`。
  - 删除 `id`、`revision`（连同会话的 `config_revision` 列）、`tags`、`credentials`、`env` 字段、嵌套的 `project:` 块，以及一个文件多个项目、`project.yml` / `config.yaml` 等文件名候选、`{env:XXX}` 插值和 `vars` 里未解析占位符的跳过逻辑。
- 项目配置在启动时加载一次（和现在一样不热重载）；加载失败的项目报错并跳过，不影响其他项目。

### 3.4 没有代码仓库的项目

- **有 `repository`**：`url` 必填且非空，`baseBranch` 默认 `main`，其余行为不变（基础仓库、每个会话一个 worktree、`scripts/init.sh` / `sync.sh`）。
- **没有 `repository`**：会话、Pipeline 运行各自在数据目录下得到一个空目录，不跑 git；Markdown Agent 任务、聊天、Pipeline 的 Agent 节点都能用。

删除 `url: ""` 表示“没有仓库”的约定、`SessionLifecycle` 的 `allowWithoutRepository`，以及没有仓库时把工作区落到项目配置目录的分支。`_global_` 仍是只读共享 `projectsDir` 的特例。

### 3.5 SDK

`src/sdk/index.ts` 增加 `defineConfig`、`defineProject` 及其类型。项目代码（包括配置）只从 `agent-orchestrator/sdk` 导入，`zod` 也只用 SDK 导出的 `z`，保证与服务是同一份实例。

### 3.6 示例：`example/`

`projects/` 整体换成一个按私有仓库组织的 `example/`：

```text
example/
├── package.json              # "agent-orchestrator": "workspace:*"
├── tsconfig.json
├── orchestrator.config.ts
├── .env.example
└── projects/
    ├── AGENTS.md             # _global_ 的 prompt
    └── example/              # 原示例项目：project.ts、tasks/、pipelines/、tools/ ...
```

- 示例项目默认启用、不配代码仓库，开箱即可 `cd example && bunx orchestrator start`；需要仓库的写法在注释里给出。
- 开发服务时也从 `example/` 启动，和私有仓库走同一条路径。
- 根目录 `projects/`、`config.example.yaml`、`runtime-models.example.json`、`projects/Taskfile.yaml` 删除；`.gitignore` 里排除私有项目的规则删除；AGENTS.md 里关于本地私有项目的约束删除。

### 3.7 私有仓库与部署

私有仓库的结构与 `example/` 相同。

- **本地开发**：服务仓库执行一次 `bun link`，私有仓库依赖写 `"agent-orchestrator": "link:agent-orchestrator"`，`node_modules` 里是指向本地服务仓库的软链接，改服务代码重启即生效（原型已验证 SDK 是同一份实例）。
- **部署**：服务仓库作为私有仓库的 git submodule，并列为 workspace 成员，依赖写 `workspace:*`；升级就是更新 submodule 的提交。镜像基于 `infra/agent-runtime-base`，在私有仓库里 `bun install`、构建 Web Studio、`orchestrator db migrate`、`orchestrator start`。具体 Dockerfile 写进部署指南。

### 3.8 数据库变更

`sessions.config_revision` 删除（迁移 `0013`）。

## 4. 测试覆盖点

- CLI：`--config` 解析；配置文件不存在、导出不是 `defineConfig` 的结果、校验失败时给出明确错误。
- 服务配置：默认值、相对路径按配置文件目录解析、`webDir` 默认指向包内、`runtimeModels` 生效。
- 项目配置：目录名即 id；对象和函数两种写法；函数拿到项目 `.env`；未知字段报错；一个项目加载失败不影响其他项目；`enabled: false` 跳过。
- 仓库：有仓库时行为不变；没有仓库时会话和 Pipeline 得到各自的空目录，Markdown Agent 任务能建会话。
- 仓库认证：`privateKey`、`keyPath`、`token` 三种方式。
- MCP：只认 `headers`，各运行时适配器照常传递。
- `check`：报告加载失败的模块，失败时非 0 退出。
- `startOrchestrator`：启动后能 `stop()`，不依赖当前目录。
- 架构测试：`cli.ts`、`orchestrator.ts` 作为组合根；`example/` 只从 `agent-orchestrator/sdk` 导入。
- 示例：`example/` 能通过 `check`。

## 5. 实现说明

- **与原提案的差异**：
  - **示例的脚本按路径调用 CLI**：Bun 不会把根包自己的 `bin` 链接给依赖它的 workspace 成员，`example/` 里没有 `orchestrator` 命令；而 `bunx orchestrator` 会去 npm 找同名包。所以示例和指南里的脚本写成 `bun node_modules/agent-orchestrator/src/cli.ts <命令>`，在 workspace、`bun link`、submodule 三种方式下都可用。
  - **声明了直接导入的 pi 依赖**：加上 `workspaces` 后 Bun 改用隔离安装，源码直接导入、却只作为间接依赖装进来的 `@earendil-works/pi-ai`、`@earendil-works/pi-agent-core` 不再可见，补进 `dependencies`。
  - **通知字段的空字符串视同未设置**：配置从环境变量取值，变量为空时得到 `""`；通知的 `url`、`secret`、`botToken`、`chatId` 与服务配置其他字段一样，把空字符串当作没填。
  - **MCP 服务器、通知、提交者的 schema 改为严格**：原来是宽松对象，未知字段会被悄悄丢掉（包括已经删除的 `http_headers`）。
  - **`server.port` 允许 `0`**：由系统分配端口，测试里用到。
  - **路由器不再自带默认的全局项目**：调用方总会传入；开启全局兜底却找不到全局项目时直接报错。
  - **`check` 复用各模块的加载器**：加载器失败时本来就记 `error` 并跳过，`check` 收集这些日志作为问题列表，没有另写一套校验。
  - **模型覆写不再热加载**：原来的 `runtime-models.json` 每次请求都重新读；并入服务配置后随服务启动读取一次。
  - **示例项目的 `example-daily-summary.md` 补上了 frontmatter**：示例原先默认禁用，这个文件格式不对一直没有被发现，切换后 `check` 报了出来。
  - **示例的服务配置从 `PORT` 取端口**，默认 7070。
  - 一并删除的：根目录的 `.dockerignore`、`projects.example.yaml`；`docs/references/config-and-project-yaml.md` 更名为 `configuration.md`。
- **验证**：除 `bun run check`、`cd web && bun run check` 外，`example/` 通过 `orchestrator check` 并实际启动；按 submodule + workspace 结构搭了一个临时项目仓库，安装、`check`、`tsc` 都通过；Docker 镜像构建没有验证。
- **后续变更：部署改为依赖 Release 包**：submodule + workspace 的部署方式已被取代。推送 `vX.Y.Z` tag 时 CI 打包（`files` 只含 `src`、`database`、构建好的 `web/dist`），附在 GitHub Release 上；项目仓库按 URL 依赖这个 tgz，`bun.lock` 记录校验和。版本号只来自 tag，仓库里的 `package.json` 保持 `0.0.0-dev`；运行中的版本见启动日志、`GET /healthz` 和追踪的 `service.version`。项目跟随 `latest` / `next` 通道，用 `orchestrator upgrade` 升级到通道里的最新版本，依赖仍是固定版本的 URL（浮动 URL 会在发新版后让 `--frozen-lockfile` 安装因校验和不符而失败）。仍不发布 npm 包。见 [guides/getting-started.md](../../guides/getting-started.md) 和 `AGENTS.md` 的 Releases 一节。
- **同步更新的文档**：[references/configuration.md](../../references/configuration.md)（重写）、[guides/getting-started.md](../../guides/getting-started.md)（重写）、[guides/authoring-projects.md](../../guides/authoring-projects.md)、[guides/operations.md](../../guides/operations.md)、[references/runtime-setup.md](../../references/runtime-setup.md)、[references/extensions.md](../../references/extensions.md)、[references/project-memory.md](../../references/project-memory.md)、SDK 相关参考文档的导入路径、架构文档、`README.md`、`README_zh.md`、`AGENTS.md`。
