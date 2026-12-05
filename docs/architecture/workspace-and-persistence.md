# Workspace 与持久化层

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/platform/workspace/`, `src/platform/persistence/`, `database/migrations/`, `scripts/init-database.ts` |
| **最后更新** | `2026-12-04`（`Base Commit: aec9805`） |
| **相关文档** | [快速开始](../guides/getting-started.md) · [运维与排障](../guides/operations.md) |

Workspace 层保证不同会话和流水线运行在各自隔离的 Git worktree 中并发改代码而互不干扰；持久化层通过统一的 `Store` 接口屏蔽底层存储差异，使生产环境运行在 PostgreSQL（Drizzle ORM）上，而本地快速试用与单元测试可以零依赖运行在内存（`MemoryStore`）中。

## 1. 职责与边界

- **负责**：
  - `src/platform/workspace/`：维护每个项目的基础仓库（base repo）、执行项目自定义的 `scripts/init.sh` 与 `scripts/sync.sh`、为会话与流水线创建和销毁隔离的 Git worktree、注入 Git committer 与 SSH/Token 认证配置。
  - `src/platform/persistence/`：定义全仓统一的 `Store` 接口，维护 `PostgresStore` 和 `MemoryStore` 两套等价实现，管理 Drizzle 表结构（16 张表）与 SQL 迁移。
- **不负责**：决定何时创建或回收 worktree（由 `SessionLifecycle` 和 `PipelineEngine` / `PipelineSettler` 决定）；业务层状态机判断（`Store` 只提供原子持久化和乐观锁/并发锁原语）。
- **依赖方向**：上层只依赖 `WorkspaceManager` 和 `Store` 接口，不直接引用 Drizzle 表对象或 `pg.Pool`。

## 2. 核心概念与状态

### 2.1 磁盘目录布局（根路径 `storage.dataDir`，默认 `.data/`）

| 路径 | 用途 | 清理时机 |
| --- | --- | --- |
| `<dataDir>/bases/<projectId>`（或 `repository.path` 指定路径） | 项目基础 Git 仓库，所有 worktree 共享对象库和认证配置 | 长期保留，按需同步更新 |
| `<dataDir>/projects/<projectId>/<sessionId>` | 普通会话的独立 worktree（分支 `agent/<sessionId>`） | 会话关闭或空闲归档时删除 |
| `<dataDir>/pipelines/<projectId>/<runId>` | 流水线运行的共享 worktree（分支 `pipeline/<runId>`） | `PipelineSettler` 执行完清理后删除 |
| `<dataDir>/secrets/<projectId>.id_key` | 内联 SSH 私钥落盘文件（目录 `0700`，文件 `0600`） | 随基础仓库认证配置复用 |
| `<dataDir>/artifacts/<projectId>/<originKind>/<originId>/<artId>.bin` | `ArtifactStore` 写入的产物文件 | 长期保留 |

### 2.2 数据库表总览（`src/platform/persistence/schema.ts`，共 16 张表）

| 分组 | 表名 | 作用 |
| --- | --- | --- |
| **会话与事件** | `sessions`、`turns`、`events`、`inbound_messages` | 会话元数据与游标（软删）、回合记录与 Token 用量、持久化规范事件、入站消息去重 |
| **调度与审计** | `scheduled_jobs`、`tool_executions`、`artifacts`、`notification_deliveries` | Agent 预约唤醒（软删）、工具调用审计、产物索引、单向通知投递记录 |
| **定时任务** | `task_executions`、`task_execution_logs` | 任务执行历史与 `state_before`/`state_after`、TS 任务结构化日志 |
| **流水线** | `pipeline_revisions`、`pipeline_runs`、`pipeline_node_runs`、`pipeline_action_records`、`pipeline_node_logs`、`pipeline_run_cleanups` | 拓扑版本快照、运行主表（含 `state_version` 乐观锁与 `external_key` 幂等索引）、节点尝试、流转审计、代码节点日志、收尾清理 |

## 3. 运行流程

### 3.1 基础仓库同步与 Worktree 创建

```mermaid
flowchart LR
  Req["ensureSessionWorkspace / ensurePipelineWorkspace"] --> Sync["1. 若存在 scripts/sync.sh 则先执行（失败仅 warn）"]
  Sync --> Base{"2. base/.git 是否存在？"}
  Base -->|"否"| Init["执行 scripts/init.sh（必须成功）或 git clone --single-branch"]
  Base -->|"是"| Pull["无 sync.sh 时 git fetch + ff-only（回退 reset --hard）+ worktree prune"]
  Init --> Auth["写入 committer 与 SSH/Token 认证到 base 仓库"]
  Pull --> Auth
  Auth --> Lock["withWorktreeLock(basePath) 串行加锁"]
  Lock --> WT["worktree 不存在时 git worktree add -B <branch> <dir> <baseBranch>"]
```

- **路径查询零 Git 开销**：`sessionPath()`、`isSessionReady()`、`pipelinePath()` 只拼路径或查文件系统，不触发 Git 命令。
- **脚本失败语义**：
  - `scripts/init.sh` 负责首次克隆或初始化基础仓库，非 0 退出或执行后仍无 `.git` 会直接抛错，代码不掩盖脚本错误。
  - `scripts/sync.sh` 和远端 `pullBase` 属于尽力同步（best-effort），网络抖动失败时记 `warn` 日志并继续使用本地缓存的 base 仓库。
- **特殊工作区**：
  - **`_global_` 与无 `repository` 的项目**：`usesSharedWorkspace(project)` 为 `true`，直接共享项目目录（`_global_` 指向 `<cwd>/projects`），不创建 worktree，关闭会话时也绝不删除该目录。
  - **空 `repository.url`**：跳过 Git，只为每个会话或流水线创建独立普通目录。

### 3.2 持久化双实现与数据库迁移

- **双实现分仓**：`MemoryStore` 与 `PostgresStore` 均按 5 个子仓储拆分（Session、Turn/Event、Task/Audit、Pipeline、ProjectStats）。配置了 `storage.databaseUrl` 时主程序启用 `PostgresStore`（默认 `pg.Pool` 连接上限 10）；未配置时自动降级为 `MemoryStore`。
- **迁移流程**：
  1. 修改 `src/platform/persistence/schema.ts`。
  2. 运行 `bun run db:generate` 生成新的 SQL 迁移和 `database/migrations/meta/` 快照（不手改快照）。
  3. 同步更新 `MemoryStore` 与 `PostgresStore` 并补测试。
  4. 已有数据库在项目仓库里运行 `orchestrator db migrate`（`src/platform/persistence/migrate.ts`），按服务配置的 `storage.databaseUrl` 应用包内 `database/migrations/` 的 Drizzle 迁移。

## 4. 关键约束

1. **同一基础仓库的 worktree 操作必须串行**：`withWorktreeLock` 按 `basePath` 串行化，同时 `inFlightBases` 对并发 `ensureBase` 去重，避免并发 `git worktree add/remove` 损坏 `.git/worktrees` 锁文件。
2. **代码只报告、不补偿坏掉的用户脚本**：`init.sh` 没克隆成功就直接报错，修复脚本本身而不是在编排器里堆兼容补丁。
3. **`MemoryStore` 与 `PostgresStore` 行为对齐**：新增任何存储字段或查询必须在两套实现中同步落地，保证不连库的单测能真实覆盖业务语义。
4. **关键并发原语下沉到存储层**：入站去重使用 `INSERT ... ON CONFLICT DO NOTHING`；流水线状态推进使用 `state_version` 乐观锁；流水线单节点并发上限在 Postgres 事务内使用 `pg_advisory_xact_lock`；热轮询路径配有部分索引（partial index）。

## 5. 并发、失败与恢复

- **worktree 删除容错**：`removeWorktree` 先在锁内执行 `git worktree remove --force` 和 `git worktree prune`，即便 Git 报异常也会继续 `rm -rf` 清理目录，避免残留脏目录。
- **会话 worktree 重建边界**：普通会话若磁盘上的 worktree 丢失，`SessionWorkspaces.prepare()` 会自动重新创建；而 `source === "pipeline"` 的会话只检查路径存在，绝不私自重建（流水线 worktree 生命周期归 `PipelineEngine` 和 `PipelineSettler` 管）。
- **软删除一致性**：Postgres 中 `sessions` 和 `scheduled_jobs` 采用 `deleted_at`（`0` 表示未删除）软删；`deleteSession` 在同一事务中把会话和其关联的定时唤醒一起软删。

## 6. 已知限制与历史资料

- **已知限制**：
  - `MemoryStore` 仅支持单进程且重启即丢数据，只适用于本地开发和测试。
  - `WorkspaceManager` 的 `withWorktreeLock` 和 `inFlightBases` 是单进程锁，不建议多实例共享同一个本地 `.data/` 目录。
- **相关设计**：[Design 05](../designs/05-native-runtime-config-and-single-repo-workspace/README.md) · [Design 07](../designs/07-drizzle-persistence-refactor/README.md)
