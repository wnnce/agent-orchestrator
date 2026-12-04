# Project、Context、模块加载与工具系统

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/application/project/`, `src/core/context/`, `src/domain/origin.ts`, `src/core/modules/`, `src/core/tools/`, `src/core/prompt/`, `src/platform/mcp/`, `src/platform/artifacts/` |
| **最后更新** | `2026-12-04`（`Base Commit: aec9805`） |
| **相关文档** | [ProjectContext 与工具参考](../references/project-context-and-tools.md) · [Project Reload 参考](../references/project-reload.md) · [ADR-0003](../designs/adrs/ADR-0003-explicit-origin-and-project-context.md) |

这一组模块构成了整个编排器的“项目容器与插件底座”：`ProjectManager` 管理所有托管项目的启停与跨项目定位，`ProjectRuntime` 负责组装单个项目的全部部件并提供统一的 `ProjectContext`，`src/core/modules/` 支撑项目代码的容错加载与热重载，`src/core/tools/` 则负责把内置工具和项目自定义工具统一暴露给 Agent 并记录审计。

## 1. 职责与边界

- **负责**：
  - `ProjectManager`：维护全部 `ProjectRuntime`、全局共享的 `SessionManager` / `SessionStream` / `EventBus`、全局通知配置合并，以及按 `sessionId` / `runId` / `nodeRunId` 反查所属项目。
  - `ProjectRuntime`：只做部件组装、生命周期编排（`start` / `stop`）和 `createContext()` 工厂，**不提供转发方法**，调用方直接访问其公开部件（`sessions`、`turns`、`scheduledJobs`、`tasks`、`pipelines`、`hooks`、`listeners`、`extensions`、`reloads`、`tools`、`agentTools`）。
  - `src/core/context/`：基于显式 `Origin` 构造统一能力上下文 `ProjectContext`（通知、产物、MCP、拉起会话、流水线、自定义事件、模板渲染、日志、取消信号）。
  - `src/core/modules/`：六类项目代码（tools、hooks、listeners、extensions、pipelines、tasks）共用的文件扫描、隔离打包导入和容错加载。
  - `src/core/extensions/`：扩展 SDK（`defineExtension`）、加载与 `ProjectExtensions` 注册表；按内置 → 共享 → 项目的顺序加载，按 `project.yaml` 的 `extensions` 配置启停和校验选项，并整组替换扩展带来的工具。每轮的调用由 `src/core/session/extensions.ts` 负责，见 [Session 与 Agent Runtime](session-and-runtime.md)。
  - `src/core/tools/`：工具注册表、按场景可见性过滤（`when`）、JSON Schema 生成、统一执行与审计脱敏。
- **不负责**：具体任务/流水线/Hook/Listener 的业务调度细节（在各自目录）；HTTP 路由映射（在 `src/interfaces/gateway/`）。
- **依赖方向**：核心能力均为必选构造依赖，缺失时构造即失败，不静默降级。

## 2. 核心概念与状态

| 概念 | 说明 | 存储位置 | 维护方 |
| --- | --- | --- | --- |
| `Origin` | 标识“当前操作是谁发起的”，共 7 种：`session`、`task`、`pipeline`、`pipeline_cleanup`、`hook`、`listener`、`extension`。`extension` 的归属（`originRef`）记在会话上 | 运行期传递 | `src/domain/origin.ts` |
| `ProjectContext` | 所有项目代码共享的能力对象，按 `Origin` 自动绑定日志字段、OTel span 属性、审计归属和 `createdBy` 标签 | 单次执行作用域（`ScopedContext`） | `ProjectRuntime.createContext` |
| `ProjectReload` | 控制单个项目 `tasks` / `hooks` / `listeners` / `pipelines` / `extensions` 的热重载排队与去重 | 进程内存 | `src/application/project/reload.ts` |
| `ProjectExtensions` | 项目当前运行的扩展列表（含已校验的选项），每次加载整体替换 | 进程内存 | `src/core/extensions/registry.ts` |
| `ToolRegistry` | 注册 18 个内置工具、项目自定义工具和扩展带来的工具（来源 `builtin` / `project` / `extension`），执行时做校验、span 埋点与审计落库 | 内存注册表 + `tool_executions` 表 | `src/core/tools/registry.ts` |
| `ProjectMcpClientPool` | 单个 `ProjectContext` 内的懒连接 MCP 客户端池（支持 HTTP Streamable 与 Stdio），作用域结束时统一 `dispose()` | 挂在 `ScopedContext` 内 | `src/platform/mcp/client.ts` |
| `ArtifactStore` | 按 `<artifactDir>/<projectId>/<origin.kind>/<origin.id>/<art_id>.bin` 落盘并写元数据 | 本地磁盘 + `artifacts` 表 | `src/platform/artifacts/store.ts` |

## 3. 运行流程

### 3.1 `ProjectManager` 与 `ProjectRuntime` 启停顺序

```mermaid
flowchart TB
  subgraph Start["启动顺序"]
    S1["1. 加载全局监听器 projects/.listeners"]
    S2["2. 逐个项目 syncBase（失败仅记日志不中断）"]
    S3["3. ProjectRuntime.start：reconcile → 定时器 → tools/hooks → extensions → tasks → pipelines → listeners → 开启 reloads"]
    S1 --> S2 --> S3
  end

  subgraph Stop["关闭顺序"]
    T1["1. 并行停止所有普通项目：停 reloads/定时器 → 停新 turn → 停 pipelines/tasks → 停 turns/jobs → 停 listeners → 排空 notifications"]
    T2["2. 最后停止 _global_（让全局监听器收到其他项目的关闭事件）"]
    T1 --> T2
  end
```

内置的 **`_global_`** 项目指向 `<cwd>/projects` 只读工作区，不注册任何工具、不运行扩展、不启动 `hooks` / `pipelines` / `reloads`，专门托管只读全局会话和覆盖所有项目的全局监听器（`projects/.listeners/`）。

### 3.2 `ProjectContext` 与特化上下文的扩展方式

`ProjectRuntime.createContext(origin, options)` 返回一个 `ScopedContext`（`{ context, dispose }`）：

- `context` 是纯字面量对象（不依赖 `this` 或类继承），每个能力方法在执行前先检查 `signal.throwIfAborted()`。
- `TaskContext`、`NodeContext`、`CleanupContext`、`ToolContext`、`HookContext`、`ListenerContext` 全部通过**对象展开**（`{ ...scoped.context, ... }`）扩展，因此用户代码可以安全地解构 `const { notify, logger, mcp } = ctx`。
- 执行结束时在 `finally` 中调用 `scoped.dispose()`，关闭该次执行期间懒建立的 MCP 连接。

### 3.3 模块加载与热重载机制（`src/core/modules/` + `ProjectReload`）

为了解决 Bun 动态 `import()` 的模块缓存导致修改文件后热重载不生效的问题，`src/core/modules/loader.ts` 采用**临时快照打包导入**：

1. **文件筛选**：按文件名排序扫描 `.ts` 文件，自动跳过 `_*.ts`（共享辅助模块）、`*.d.ts`、`*.test.ts`、`*.spec.ts`；目录不存在视为 0 个模块。
2. **隔离打包**：每次加载都在系统临时目录创建独立快照，使用 `Bun.build` 打包：
   - 指向项目目录（`rootDir`）内部的相对导入（如 `./_helper.ts`）会被打进快照，因此改辅助文件也能热生效；
   - 指向项目目录外部的导入（如 `../../../src/...` SDK 与第三方包）保持 `external` 绝对路径，共享主进程的运行期类、Zod 实例和品牌标记；
   - 自动改写源码中的 `import.meta.{url,dir,path,dirname,filename}` 为原始文件路径，保证相对读取提示词/配置文件不失效。
3. **超时与故障隔离**：单个文件的构建 + 写入 + 导入共享 10 秒超时；任意文件报错只记 `error` 日志并跳过，不影响同目录其他文件；重复 ID 按文件名排序保留先加载的，后续跳过并记 `warn`。
4. **热重载并发控制（`ProjectReload`）**：对同一 `kind` 的并发重载共享同一个在途 Promise（去重），不同 `kind` 严格串行排队执行；单个重载失败不影响后续重载。

### 3.4 Agent 工具绑定、动态 Schema 与审计

```mermaid
flowchart LR
  AR["AgentRuntimes"] --> AT["AgentTools.forSession(sessionId, ws, owner)"]
  AT --> TR["ToolRegistry.specs({ owner }, dynamicInputs)"]
  RT["Runtime 触发工具调用"] --> AT2["AgentTools.call(name, args)"]
  AT2 --> Ctx["构造 ToolContext（绑定当前 activeTurn 与 traceContext）"]
  Ctx --> Exec["ToolRegistry.call：可见性校验 → Zod 校验 → run() → OTel span"]
  Exec --> Audit["脱敏截断后写入 tool_executions 表"]
  Exec --> Dispose["finally: scoped.dispose()"]
```

- **动态参数 Schema**：当会话属于流水线节点（`owner.kind === "pipeline"`）时，`AgentTools.forSession` 会向 `PipelineEngine` 查询下一节点的 `inputSchema`，动态替换 `pipeline_next` 的入参校验模型（有下游 schema 时 `data` 必填且强类型，无下游 schema 或末节点时完全隐藏 `data`）。
- **自定义工具覆盖**：项目 `tools/*.ts` 在启动时以 `{ override: true }` 注册，可以覆盖同名内置工具；自定义工具本身**不支持热重载**，修改后需重启服务。
- **审计脱敏**：写入 `tool_executions` 前经 `sanitizeAuditPayload` 处理（字符串截断 4096 字符、最大嵌套 5 层、数组/对象最多 100 项、二进制替换成字节长度提示），审计写库失败仅记 `warn`，不影响工具返回给 Agent 的结果。

### 3.5 Prompt 模板与 MCP 客户端

- **Prompt 模板（`src/core/prompt/template.ts`）**：单遍 $O(n)$ 替换 `{{ path }}` 与 `{{ path | default }}`。采用**根命名空间白名单**策略——只替换 `scopes` 中存在的根（如 `project.*`、`vars.*`、`now.*`、`task.*`、`data.*`），未识别的 `{{ ... }}`（例如代码片段里的 Helm/Jinja 模板）原样保留。`project.*` 会自动剥离 `env`、`credentials` 和仓库认证字段，防止凭据泄漏到提示词。
- **MCP 客户端池（`src/platform/mcp/client.ts`）**：支持 `StreamableHTTPClientTransport`（`url`）和 `StdioClientTransport`（`command`），按 `disabledTools`（黑名单优先）和 `enabledTools`（白名单）过滤，失败连接自动从池中剔除以便重试，并自动将返回内容解包为 `{ data, text, content, structuredContent? }`。

## 4. 关键约束

1. **禁止伪造 `sessionId` 归属**：任务、流水线、清理、Hook、监听器各自有明确的 `Origin`，所有日志、通知、产物、span 必须按真实 `Origin` 归因。
2. **上下文对象必须可安全解构**：所有 `ProjectContext` 及其特化扩展均用纯对象与闭包实现，不使用依赖 `this` 的类继承。
3. **加载故障局部隔离**：单个项目代码文件语法错误、导入超时或 ID 冲突不得拖垮整个项目或其他模块。
4. **`ProjectRuntime` 不加转发方法**：保持为纯装配容器，避免变成上帝类。

## 5. 并发、失败与恢复

- **热重载停服安全**：`ProjectRuntime.stop()` 第一步即调用 `reloads.stop()`，拒绝新重载（返回 `503`）并等待在途重载完成，避免停服期间与模块加载竞态。
- **用户 handler 超时中断**：`untilAborted(promise, signal)` 把用户回调与 `AbortSignal` 竞态，哪怕用户代码忽略了 `ctx.signal`，超时后也能立即返回错误，不会卡住执行器。
- **产物路径安全**：`ArtifactStore` 写入前对 `projectId` 和 `origin.id` 做 `assertSafeId` 校验，防止路径穿越。

## 6. 已知限制与历史资料

- **已知限制**：
  - `projects/<id>/tools/*.ts` 和全局 `projects/.listeners/*.ts` 当前不在热重载支持范围内，改动后需重启服务。
  - `ProjectStats` 看板统计缓存（`overview` 3 秒、`metrics` 20 秒）仅存在单进程内存中。
- **相关设计**：[Design 10](../designs/10-prompt-template-variables/README.md) · [Design 11](../designs/11-ts-mcp-client/README.md) · [Design 16](../designs/16-project-context-and-tools/README.md) · [Design 18](../designs/18-project-runtime-split/README.md)
- **相关决策**：[ADR-0003](../designs/adrs/ADR-0003-explicit-origin-and-project-context.md)
