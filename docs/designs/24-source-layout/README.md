# Design 24: 后端源码分层目录与统一 SDK 入口

| 字段 | 值 |
| --- | --- |
| **Status** | `Implemented` |
| **Target Module** | `src/`（全部目录）、`tests/`、`scripts/`、`projects/example/`、`AGENTS.md`、`docs/` |
| **Base Commit** | `e6c518dc875df0550a56a280a424fe8c66c0aeee` |
| **Created** | `2026-12-04` |
| **Updated** | `2026-12-04` |
| **Related ADRs** | 无 |

`src/` 下现在有 26 个平铺的顶层目录，入口、应用服务、编排内核、项目代码 SDK 和基础设施混在同一层，看不出谁依赖谁，已经长出 7 处目录间的循环依赖。本设计把它们按职责归入 7 个层级目录，规定依赖只能指向更低的层，并用一个架构测试守住这条规则；同时新增 `src/sdk/` 作为项目代码唯一的导入入口，让以后的目录调整不再波及 `projects/*`。整个改动只移动文件、修正依赖方向，不改变任何行为。

## 1. 背景与思路

### 1.1 现状

| 规模 | 目录（行数，不含生成代码） |
| --- | --- |
| 很大 | `pipeline` 6.1k、`runtime` 6.1k、`persistence` 5.4k |
| 中等 | `gateway` 3.4k、`channels` 3.0k、`session` 2.3k、`task` 1.7k、`domain` 1.3k |
| 较小 | `project`、`tools`、`notifications`、`config`、`listeners`、`app`、`workspace`、`router`、`mcp`、`events`、`observability`、`context`、`prompt`、`extensions`、`hooks`、`modules` |
| 很小（1 个文件） | `artifacts`（49 行）、`format`（54 行） |

`AGENTS.md` 和 `docs/architecture/` 一直按“入口 / 应用服务 / 项目与会话 / Agent 运行时 / 项目代码 SDK / 横切关注点”来描述这个系统，但目录结构没有体现这些层次。

### 1.2 问题

- **看不出层次。** 新代码该放哪、一个模块能不能依赖另一个，只能靠读代码判断。
- **底层反向依赖上层，形成循环。** 统计顶层目录之间的 import，有 7 处互相依赖：

  | 循环 | 反向的那一条边 |
  | --- | --- |
  | `persistence ↔ pipeline` | `persistence/{types,schema,stats-types}.ts`、两个存储实现引用 `pipeline/types.ts` 里的运行记录类型 |
  | `events ↔ pipeline` | `events/types.ts` 引用 `pipeline/types.ts` |
  | `context ↔ pipeline` | `context/{types,project-context}.ts` 引用 `pipeline/types.ts` |
  | `pipeline ↔ tools` | `tools/types.ts` 引用 pipeline 类型；`pipeline/engine.ts` 引用内置工具里的 `pipelineNextInput` |
  | `project ↔ runtime` | `runtime/skills.ts` 引用 `project/skills.ts` 的 `SkillManager` |
  | `project ↔ workspace` | `workspace/workspace.ts` 引用 `project/global.ts` 的常量 |
  | `extensions ↔ session` | `extensions/sdk.ts` 引用 `session/turn-trace.ts` 的 `TurnOutcome` |

  此外还有几条方向不对、但暂未成环的边：`runtime → tools`（`SessionTools` 类型）、`app → channels`（入站消息类型）。
- **项目代码绑死在内部路径上。** 37 个项目代码文件（其中 `projects/example` 8 个）用 `../../../src/pipeline/index.ts`、`src/task/sdk.ts`、`src/context/types.ts` 等 9 个不同的内部路径导入 SDK。任何目录调整都会让它们全部失效。

### 1.3 思路

- **按层分组，而不是按功能纵向切。** 存储、事件、上下文几乎被每个功能用到，纵向切会把它们打散到每个功能目录里。分层更符合这个系统的形态，也和现有文档的描述一致。
- **先修依赖方向，再挪目录。** 反向依赖大多是“类型放错了地方”：被底层用到的类型下沉到 `domain/`，被某一层独占的逻辑归到那一层。修完之后，挪目录就是纯机械操作。
- **项目代码只认一个入口。** 新增 `src/sdk/`，项目代码只从这里导入；内部结构以后怎么调整，都只需要改这一个文件的导出。
- **规则写成测试。** 层级规则用一个扫描 import 的测试固定下来，不依赖评审时人工检查，也不引入新依赖。

## 2. 目标与非目标

- **目标**：
  - `src/` 顶层收敛为 `domain`、`platform`、`agents`、`core`、`features`、`application`、`interfaces` 七个层级目录，加 `sdk/` 和 `main.ts`。
  - 消除全部顶层目录间的循环依赖与跨层反向依赖。
  - `src/sdk/` 成为项目代码唯一的导入入口；`projects/example` 和文档全部迁移。
  - `tests/architecture.test.ts` 强制执行层级规则和“项目代码只从 `sdk` 导入”。
  - 行为完全不变：现有测试不改断言即可通过。
- **非目标**：
  - 拆分大文件或重写模块内部结构（`pipeline`、`runtime`、`persistence` 的内部组织保持原样）。
  - 调整 `tests/` 的目录结构（保持平铺，只更新 import 路径）。
  - `web/` 前端。
  - 发布 npm 包或改变私有项目的部署方式（见 §6，`sdk/` 为此留好了接口）。

## 3. 设计方案

### 3.1 层级与目录

```text
src/
├── main.ts                 # 组合根
├── sdk/                    # 项目代码唯一入口（只被 projects/* 导入）
├── domain/                 # ① 纯类型与规则，不依赖任何目录
├── platform/               # ② 基础设施
│   ├── config/  observability/  persistence/  workspace/
│   └── artifacts/  mcp/  notifications/  format/
├── agents/                 # ③ Agent 运行时适配器（原 runtime/）
├── core/                   # ④ 编排内核
│   ├── session/  context/  events/  modules/  prompt/  tools/  extensions/
├── features/               # ⑤ 有自己引擎的项目代码能力
│   ├── tasks/  pipelines/  hooks/  listeners/
├── application/            # ⑥ 组装与用例
│   ├── project/  services/  router/  agent-tools/
└── interfaces/             # ⑦ 入口
    ├── gateway/  channels/
```

```mermaid
flowchart BT
  domain["① domain"] --> platform["② platform"] --> agents["③ agents"] --> core["④ core"]
  core --> features["⑤ features"] --> application["⑥ application"] --> interfaces["⑦ interfaces"] --> main["main.ts"]
  core -.-> sdk["sdk/"]
  features -.-> sdk
  sdk -.-> projects["projects/*"]
```

图中箭头表示“被谁依赖”：每层只能依赖编号比它小的层。

| 层 | 职责 | 能依赖 |
| --- | --- | --- |
| ① `domain` | 共享类型、ID、错误、`Origin`、规范事件、回合输入、持久化记录类型与状态常量 | 无（第三方库除外） |
| ② `platform` | 与外部系统打交道的基础设施：配置、日志与追踪、存储、Git 工作区、产物文件、MCP、单向通知、消息格式化 | ① |
| ③ `agents` | Agent 运行时适配器、规范事件归一化、Skills 挂载、Agent 与编排器之间的工具调用契约 | ①② |
| ④ `core` | 编排内核：会话与回合、项目上下文、领域事件总线、项目代码加载、Prompt 模板、工具注册表与 SDK、扩展 | ①–③ |
| ⑤ `features` | 有自己引擎、调度或状态机的项目代码能力：Task、Pipeline、HTTP Hook、Listener | ①–④ |
| ⑥ `application` | 组装与跨对象用例：`ProjectManager` / `ProjectRuntime`、应用服务、路由、内置 Agent 工具 | ①–⑤ |
| ⑦ `interfaces` | 外部入口：HTTP 网关、聊天渠道 | ①–⑥ |

**同层规则**：

- `platform`、`core`、`application`、`interfaces` 内部的子目录可以互相依赖，但不能成环。
- `features` 内部的子目录**互不依赖**：Task、Pipeline、Hook、Listener 是平行的能力，需要共享的东西下沉到 `core` 或 `domain`。
- `sdk/` 只能被 `projects/*`（和测试）导入，`src/` 里的任何代码都不导入它。

**为什么 `tools`、`extensions` 在 `core`，而 `tasks`、`pipelines` 在 `features`**：一个模块放在它的依赖方所需要的最低层。会话（`core/session`）每一轮都要用到工具注册表和扩展，所以它们必须在 `core`；没有任何内核代码依赖 Task、Pipeline、Hook、Listener，它们只被 `application` 组装，所以在 `features`。内置 Agent 工具（`send_notification`、`dispatch_pipeline_run` 等）是把各个功能适配给 Agent 的胶合层，依赖 Pipeline 和 Task，所以归到 `application/agent-tools/`，与原 `project/agent-tools.ts` 放在一起。

### 3.2 目录映射

| 现在 | 新位置 | 备注 |
| --- | --- | --- |
| `domain/` | `domain/` | 新增 `pipeline.ts`、`turn.ts` 等，见 §3.3 |
| `config/` | `platform/config/` | |
| `observability/` | `platform/observability/` | |
| `persistence/` | `platform/persistence/` | `drizzle.config.ts` 的 schema 路径随之更新 |
| `workspace/` | `platform/workspace/` | |
| `artifacts/` | `platform/artifacts/` | |
| `mcp/` | `platform/mcp/` | |
| `notifications/` | `platform/notifications/` | |
| `format/` | `platform/format/` | 被 `notifications` 和 `channels` 共用 |
| `runtime/` | `agents/` | `package.json` 的 `generate:codex` 输出路径随之更新 |
| `project/skills.ts` | `agents/skills.ts` | Skills 的发现与挂载归运行时 |
| `session/` | `core/session/` | |
| `context/` | `core/context/` | |
| `events/` | `core/events/` | |
| `modules/` | `core/modules/` | |
| `prompt/` | `core/prompt/` | |
| `tools/`（除 `builtin/`） | `core/tools/` | `defineTool`、`ToolRegistry`、加载器、类型 |
| `tools/builtin/` | `application/agent-tools/builtin/` | |
| `extensions/` | `core/extensions/` | |
| `task/` | `features/tasks/` | |
| `pipeline/` | `features/pipelines/` | |
| `hooks/` | `features/hooks/` | |
| `listeners/` | `features/listeners/` | |
| `project/`（其余） | `application/project/` | `agent-tools.ts` 移到 `application/agent-tools/` |
| `app/` | `application/services/` | |
| `router/` | `application/router/` | |
| `gateway/` | `interfaces/gateway/` | |
| `channels/` | `interfaces/channels/` | |

目录名统一用复数名词的地方保持复数（`tasks`、`pipelines`），与 `projects/<id>/tasks/`、`pipelines/` 对应。

### 3.3 修正依赖方向

挪目录之前先逐条修掉 §1.2 的反向依赖。每一条都是把东西放到它真正所属的层，不加转发或兼容层：

| 反向依赖 | 处理 |
| --- | --- |
| 多处引用 `pipeline/types.ts` | 拆分：运行记录、节点运行、历史、清理、状态与动作常量、启动参数、历史查询（`PipelineHistoryQuery`）等**持久化和跨模块使用的类型**移到 `domain/pipeline.ts`；`definePipeline` 的定义类型（引用 `ProjectContext`、字段构建器）留在 Pipeline 模块 |
| `extensions → session`（`TurnOutcome`） | `TurnOutcome` 移到 `domain/turn.ts` |
| `workspace → project/global.ts` | `GLOBAL_PROJECT_ID` 移到 `domain/`；全局工作区的 `AGENTS.md` 提示词由 `application` 组装 `WorkspaceManager` 时传入，`platform` 不再持有提示词文本 |
| `runtime → project/skills.ts` | `SkillManager` 随 `runtime/skills.ts` 一起归 `agents/`，`gateway` 列出 Skills 时从 `agents` 导入 |
| `runtime → tools`（`SessionTools`） | `SessionTools`、`ToolSpec`、`ToolCallResult` 是 Agent 与编排器之间的契约，定义在 `agents/`；`core/tools` 实现它 |
| `tools/types.ts` 引用 pipeline 类型 | 随 `domain/pipeline.ts` 下沉自然解决；`ToolContext.owner` 描述的 Task / Pipeline 节点能力保留为 `core/tools` 里的接口，由 `application` 注入实现 |
| `pipeline/engine.ts → tools/builtin/pipeline-node.ts`（`pipelineNextInput`） | 节点的下一步输入怎么生成属于 Pipeline，`pipelineNextInput` 移到 Pipeline 模块，内置工具反过来引用它 |
| `app → channels/types.ts` | `InboundEnvelope`、`InboundResult`、`ChannelHooks` 是应用服务对渠道提出的契约，移到 `application/services/`，渠道实现它们 |
| `observability → config` | 同在 `platform`，允许；`tracing-setup.ts` 只依赖配置类型，保持不变 |

修完后，顶层目录间不再有循环。

### 3.4 统一 SDK 入口 `src/sdk/`

```ts
// projects/<id>/tasks/nightly.ts
import { defineTask, z } from "../../../src/sdk/index.ts";
```

`src/sdk/index.ts` 只做重新导出，覆盖项目代码现在实际用到的全部符号，并补齐同类 SDK 的对等项：

| 来源 | 导出 |
| --- | --- |
| `zod` | `z` |
| `core/context` | `ProjectContext`、`ProjectMcp`、`McpToolResult`、`NotificationMessage` 等能力类型 |
| `core/tools` | `defineTool`、`ToolContext` |
| `core/extensions` | `defineExtension`、`ExtensionContext`、`BeforeTurnContext`、`AfterTurnContext` |
| `features/tasks` | `defineTask`、`TaskContext` |
| `features/pipelines` | `definePipeline`、`node`、`field`、`defineHandler`、`defineCleanup`、`NodeContext` |
| `features/hooks` | `defineHook`、`HookContext` |
| `features/listeners` | `defineListener`、`ListenerContext`、`pipelineStatusAlerts`、`turnFailureAlerts` |

- 只导出给项目代码用的东西，不导出引擎、注册表、存储等内部实现。新增 SDK 能力时必须同步加到这里。
- 单一入口而不是按模块分多个子路径：项目代码不需要关心某个 `define*` 来自哪一层；导出名在实现时检查不重名。
- 以后若改为插件宿主模式（私有仓库通过 `@agent-orchestrator/sdk` 导入），只需把这个包名映射到 `src/sdk/index.ts`。

### 3.5 架构测试

新增 `tests/architecture.test.ts`，不引入新依赖：

1. 扫描 `src/**/*.ts`（跳过 `agents/codex/generated/`）的相对 import，按路径前缀确定源文件和目标文件所在的层与子目录。
2. 断言：
   - 目标层编号不高于源层；
   - `features` 下不同子目录之间没有 import；
   - `src/` 下没有文件导入 `src/sdk/`；
   - 顶层子目录之间的依赖图没有环。
3. 扫描 `projects/example/**/*.ts`：引用 `src/` 的 import 只能指向 `src/sdk/index.ts`。

失败信息列出违规的文件、import 和对应规则，便于直接修正。

### 3.6 迁移方式

- 目录移动用 `git mv`，单个提交里文件内容只改 import 路径，`git log --follow` 和 blame 能保留历史。
- import 路径的改写用一次性脚本完成：按 §3.2 的映射表把每个 import 解析成新绝对路径，再算出新的相对路径。脚本只在迁移时本地运行，不提交。
- 同步更新：`tests/` 和 `scripts/` 的 import、`package.json` 的 `generate:codex` 输出路径、`drizzle.config.ts` 的 schema 路径。`Dockerfile` 只引用 `src/main.ts`，CI 只匹配 `src/**`，都不受影响。
- 私有项目（未跟踪的 `projects/<id>/`）用同一个脚本一次性把内部路径改为 `src/sdk/index.ts`，由项目所有者在本地执行并提交到各自的仓库。

### 3.7 API 变更

无。HTTP 契约、事件、OpenAPI 文档都不变。

### 3.8 数据库变更

无。`schema.ts` 只换位置，`db:generate` 不应产生新迁移。

## 4. 测试覆盖点

- 架构测试本身：在临时目录构造违反每条规则的 import，确认测试能报出来（例如 `platform` 导入 `core`、两个 `features` 子目录互相导入、`src` 导入 `sdk`、项目代码导入内部路径）。
- 迁移前后全部现有测试通过，断言不做修改。
- `bun run db:generate` 在迁移后不产生新迁移。
- `bun run generate:openapi` 的输出与迁移前一致（`web/openapi.json` 无差异）。
- `bun run build` 成功；本地启动服务能加载 `projects/example` 和私有项目的项目代码（只从 `sdk` 导入）。
- `sdk/index.ts` 的导出覆盖 §3.4 中所有符号（类型检查 `projects/example` 全部文件）。

## 5. 实施步骤

每一步都是能独立通过检查的原子提交：

1. `refactor: move shared pipeline and turn types into domain`：拆分 `pipeline/types.ts`，`TurnOutcome`、`GLOBAL_PROJECT_ID` 下沉；更新引用。
2. `refactor: give each backward dependency a home`：`SkillManager` 归运行时、`SessionTools` 契约归运行时、`pipelineNextInput` 归 Pipeline、入站契约归应用服务、全局工作区提示词改为注入。此时顶层目录间已无循环。
3. `feat: add a single sdk entry for project code`：新增 `src/sdk/`，迁移 `projects/example` 和文档中的示例。
4. `refactor: group platform modules under src/platform`
5. `refactor: move agent runtimes to src/agents`
6. `refactor: group the orchestration core under src/core`
7. `refactor: group tasks, pipelines, hooks and listeners under src/features`
8. `refactor: group assembly and use cases under src/application`
9. `refactor: group gateway and channels under src/interfaces`
10. `test: enforce source layers`
11. `docs: describe the source layers`：`AGENTS.md` 的 Architecture 一节按层重写；`docs/architecture/*.md` 的“对应源码”和正文路径；`docs/references/*` 中的导入示例统一为 `src/sdk/index.ts`。

第 4–9 步每步只移动一层，便于评审时确认“只改了路径”。

## 6. 影响与风险

- **改动面大但机械**：约 2600 条 `src` 内部 import、约 450 条测试 import 会变化，行为不变，由现有测试兜底。
- **私有项目需要同步改一次导入**，否则服务启动时这些项目代码加载失败（会记错误日志并跳过，不影响其他项目）。部署前先完成私有项目的迁移。
- **与在途分支冲突**：实施期间不宜并行开发其他后端功能，建议在一个分支上集中完成并尽快合并。
- **部署同步**：容器内的 `/app` 是拷贝而不是 Git 仓库，同步时要删除旧目录，避免残留的旧文件被误用（构建产物只依赖 `src/main.ts` 的引用图，残留文件不会进入 `dist/`，但会造成混淆）。

## 7. 备选方案与取舍

| 方案 | 不采用的原因 |
| --- | --- |
| 保持平铺，只修循环依赖 | 循环能修掉，但“新代码放哪、能依赖谁”仍然没有结构上的答案，而且没有规则约束，过一段时间又会长回来 |
| 按功能纵向切分（每个功能目录内含存储、接口、引擎） | 存储、事件、上下文被几乎所有功能共用，纵向切会把 `PostgresStore` / `MemoryStore` 等拆散到各处 |
| 引入 dependency-cruiser 等工具检查依赖 | 新增依赖；规则只有几条，一个扫描 import 的测试足够 |
| 项目代码按模块分子路径导入（`sdk/tasks`、`sdk/pipelines`…） | 项目作者需要记住每个 `define*` 在哪个子路径；单一入口更简单，内部怎么分层与项目代码无关 |
| 先挪目录，再修依赖方向 | 挪目录的提交里会混入逻辑改动，难以评审“是否只改了路径”；先修方向，挪目录就是纯机械操作 |
| 同时把 `tests/` 改成与 `src/` 对应的分层目录 | 与本次目标无关，徒增改动面；如有需要另行处理 |

## 8. 实现说明

- **与原提案的差异**：
  - **全局工作区提示词**：原稿打算由 `application` 把提示词注入 `WorkspaceManager`。实现时发现提示词只是 `projects/AGENTS.md` 缺失时的兜底内容，改为由 `ProjectManager` 在启动时调用 `ensureGlobalPrompt` 写入缺失的文件，`WorkspaceManager` 完全不再涉及提示词，也不需要改构造函数。
  - **`SkillManager`** 移到 `src/agents/skill-manager.ts`（与已有的 `agents/skills.ts` 并列），而不是合并进 `skills.ts`。
  - **渠道契约**放在 `src/application/services/channels.ts`（原 `channels/types.ts` 整体移入），包括 `Channel` 接口本身。
  - **回合类型**：`domain/turn-input.ts` 改名为 `domain/turn.ts`，`TurnOutcome` 与回合输入放在一起。
  - **`describe.ts`**（项目工具的展示描述）需要知道内置工具名，随内置工具一起移到 `src/application/agent-tools/`；`core/tools/index.ts` 不再转出导出内置工具。
  - **新增一处修正**：架构测试在 `agents/` 内部发现了 `acp ↔ registry` 的类型循环（适配器从注册表取契约类型，注册表导入适配器）。把适配器契约（`RuntimeAdapter`、`RuntimeFactory`、`RuntimeFactoryContext`）移到 `src/agents/adapter.ts` 后消除。
  - **测试中的项目代码**：所有在临时目录生成项目代码的测试也改为只从 `src/sdk/index.ts` 导入，与真实项目一致。
  - **私有项目迁移**：用同一个改写脚本把本地私有项目的内部导入统一改为 `src/sdk/index.ts`，并用架构检查函数确认没有残留。
- **同步更新的文档**：`AGENTS.md` 的 Architecture 一节按层重写；[architecture/README.md](../../architecture/README.md) 新增“源码分层”；各 `architecture/`、`references/`、`docs/README.md` 中的源码路径改为新位置；SDK 示例统一为 `src/sdk/index.ts`。
