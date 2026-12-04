# Design 25: 项目记忆（Project Memory）

| 字段 | 值 |
| --- | --- |
| **Status** | `Implemented` |
| **Target Module** | `src/core/memory/`（新增）、`src/core/extensions/builtin/`、`src/core/context/`、`src/domain/`、`src/platform/persistence/`、`src/application/project/`、`src/interfaces/gateway/`、`src/main.ts` |
| **Base Commit** | `a118e8fa3c79ca19357d7b8129527e4775c76f78` |
| **Created** | `2026-12-04` |
| **Updated** | `2026-12-04` |
| **Related ADRs** | 无 |

项目记忆让 Agent 把做事过程中自己提炼出的经验存下来，供同一项目以后的会话使用，例如踩过的坑、仓库里没写的约定、摸清的操作步骤。

- **组织方式**：两级目录加多对多。分类下挂关键字，关键字下挂记忆；一条记忆可以挂多个关键字。Agent 先看到目录，按关键字展开到记忆标题，再按需读全文（渐进式披露），也可以直接用 BM25 检索。
- **存储**：数据库是唯一的数据源；每个项目在内存里有一份由数据库派生的快照，所有检索都只读快照。写入先提交数据库，成功后再同步更新快照。
- **接入**：内置扩展 `memory` 在上下文开始时注入规则和目录，每轮开始前按用户输入召回相关记忆的标题，并自带 5 个工具。
- **召回指标**：召回、浏览、检索、读取、保存都记成事件，批量写库，用来计算召回的采纳率、覆盖率和记忆库的健康度。

## 1. 背景与思路

### 1.1 问题

现在 Agent 没有跨会话的记忆，同一个坑每个会话都要重新踩一遍：

- **运行时自带的记忆用不上。** Claude Code、Codex 的记忆按工作目录存放，而编排器给每个会话开一个独立 worktree（`agent/<sessionId>`），路径每次都不一样，所以每次都是空的。
- **`.skills/` 只能由人来写。** 它适合写操作流程，Agent 没法把自己积累的经验写进去。
- **只给工具，Agent 想不起来用。** 所以记忆必须**被动出现**在 Agent 面前：目录和召回结果由扩展注入，工具只负责往下展开。

### 1.2 定位

这不是 RAG 式的通用知识库：

- **记忆只由 Agent 在工作中提炼生成**，没有批量导入的文档，不需要分片。一条记忆就是一个检索单位。
- **规模小**：一个项目几十到几千条。整池放内存、每次全量 BM25 打分都没有压力。
- **第一版不做向量化**。检索由两条路互补：关键字是 Agent 写入时选的语义标签，解决“同义不同词”；BM25 覆盖关键字没想到的细节词，例如报错信息、命令名、文件名。召回指标（§3.9）是将来判断要不要引入向量检索的依据。

### 1.3 讨论过、没有采用的做法

| 做法 | 没采用的原因 |
| --- | --- |
| 每条记忆一个 markdown 文件，放在 `projects/<id>/memory/` | 人和 Agent 同时修改会冲突；容器里的 `projects/` 是拷贝进去的，同步时会互相覆盖 |
| 多层主题树（`deploy/docker/...`），新建时要声明祖先节点，改名时子孙节点跟着改 | 这是目录思维。层级越深，Agent 写入前越要想清楚放哪，维护成本也越高。改为固定两级 |
| 平铺关键字，不分层 | 关键字会越来越多，目录无法注入，也没法浏览 |
| 正文里用 `[[slug]]` 链接其他记忆 | 这是文件笔记的习惯，需要维护链接索引和悬空链接。记忆之间的关系改由共享关键字表达，id 由系统分配，Agent 不用起名字 |
| 由人写的 `rule` 类记忆，每个会话全量注入 | 每个会话都要遵守的规则属于 `AGENTS.md`、项目 prompt 或 `.skills`，放进记忆就成了两处维护 |
| 内存为准，数据库异步落库 | 写入在落库前就对其他会话可见，落库失败后内存和数据库长期不一致；宕机还会丢写入 |
| 先改快照，再写库 | 写库失败时，未提交的数据已经被其他会话检索到，快照还要回滚（索引、关系、计数都得撤销） |
| `_global_` 跨项目共享池 | 每个结果都要标出来源、参数里多一个作用域，复杂度翻倍。跨项目的个人偏好放在 `AGENTS.md` 里更合适 |
| 回合结束后自动提炼记忆 | 记忆完全靠 Agent 在工作中主动保存；是否需要提炼，看写入指标再说 |

## 2. 目标与非目标

- **目标**：
  - 两级目录（分类 → 关键字 → 记忆）、BM25 检索、渐进式披露。
  - 数据库为准的持久化，加内存快照：每个池一条写入串行队列，启动时加载，支持 reload。
  - 5 个 Agent 工具：`memory_browse`、`memory_search`、`memory_read`、`memory_save`、`memory_forget`。
  - 内置扩展 `memory`：`instructions` 注入规则和目录，`beforeTurn` 召回标题。
  - `ctx.memory`：Agent 工具、扩展、TS 任务、pipeline 节点都用这同一个入口读写记忆。
  - 事件缓冲区和召回指标。
  - 供人维护的 REST API：浏览、修改、归档、删除、关键字改名、移动、合并、修订历史、指标、reload。
- **非目标**：
  - Web 页面，后续另开设计。第一版只改后端。
  - 向量检索和语义召回。
  - `_global_` 共享池。`_global_` 只读工作区的会话本来就不挂扩展（Design 23）。
  - 回合结束后自动提炼记忆。
  - 导入导出。备份走数据库备份。
  - 多进程同时持有同一个池。
  - 关闭运行时自带的记忆。它们在 worktree 模式下本来就基本不起作用。

## 3. 设计方案

### 3.1 术语

| 术语 | 含义 |
| --- | --- |
| 记忆（memory） | 一条经验：一句话结论作标题，加上正文，挂在 1 到 5 个关键字下 |
| 分类（category） | 第一级节点，例如“部署”“飞书”。只挂关键字，不挂记忆 |
| 关键字（keyword） | 第二级节点，例如 `docker`、`nginx`。属于且只属于一个分类，只挂记忆 |
| 记忆池（pool） | 一个项目的全部分类、关键字和记忆。项目之间完全隔离 |
| 快照（snapshot） | 记忆池在内存里的一份派生副本，带检索索引，只包含已经提交到数据库的数据 |
| 召回（recall） | `beforeTurn` 按用户输入自动找出相关记忆，把标题附在本轮输入上 |
| 检索（search） | Agent 主动调用 `memory_search` 做 BM25 全文检索 |

### 3.2 总体结构

```mermaid
flowchart LR
  subgraph proc[进程]
    MS[MemoryService<br/>main.ts 创建]
    subgraph pool[每个项目一个池]
      WQ[写入串行队列]
      SN[快照<br/>数据 + BM25 + 关系]
      EB[事件缓冲区]
    end
    MS --> pool
  end
  EXT[内置扩展 memory] --> CTX
  TOOLS[memory_* 工具] --> CTX
  TS[TS 任务 / pipeline 节点] --> CTX
  CTX[ctx.memory<br/>绑定项目和 Origin] -->|读| SN
  CTX -->|写| WQ
  CTX -->|事件| EB
  API[REST API] -->|读| SN
  API -->|写 / reload| WQ
  API -->|修订历史 / 指标| DB
  WQ -->|事务| DB[(Store)]
  WQ -->|提交后同步更新| SN
  EB -->|批量追加| DB
```

- **`MemoryService` 是进程级对象**：在 `main.ts` 里和 `Store` 一起创建，注入给 `ProjectManager`。它持有所有项目的池，负责停机时把事件写完。
- **`ProjectRuntime.createContext` 构造 `ctx.memory`**：绑定项目 id 和当前上下文的 `Origin`。修订记录和事件的来源都取自 `Origin`。
- **检索只读快照，不访问数据库**。修订历史和指标这类低频查询直接查数据库。

### 3.3 数据模型

**两级目录**像 B+ 树：数据只在叶子上。分类是内部节点，只挂关键字；关键字是叶子，只挂记忆。记忆和关键字是多对多关系。

```text
分类             部署                        飞书
              /    |    \                     |
关键字     docker  nginx  k8s                card
             |   \   /                        |
记忆      a3f9c2e  7b01d4f                  5c8e2a9
```

| 对象 | 在快照里吗 | 用途 |
| --- | --- | --- |
| 分类、关键字 | 在（未删除的） | 两级目录 |
| 记忆 | 在（未删除的，包括已归档的） | 内容本身 |
| 修订记录 | 不在，查数据库 | 每次修改记忆的完整内容和来源 |
| 事件 | 不在，查数据库 | 召回指标（§3.9） |

下面的字段表是领域类型（`src/domain/memory.ts`）的字段，按代码风格用驼峰；数据表的列名用下划线（如 `created_at`），由 Drizzle schema 映射。

**记忆**

| 字段 | 规则 |
| --- | --- |
| `id` | 数据库自增主键，只在持久化层和快照内部使用：修订记录和事件用它引用记忆 |
| `hash` | 7 位十六进制随机串，不加前缀，例如 `a3f9c2e`。池内唯一，创建后不变，删除后也不再复用。Agent、工具、API、召回文本和日志都用它引用记忆 |
| `title` | 10–100 字。必须是能单独看懂的结论，例如“容器里 bun install 要挂 ~/.bun 缓存，否则每次重新下载”，而不是“bun 缓存问题”。召回和浏览都只给标题 |
| `body` | markdown，最长 2000 字。一条记忆只讲一件事 |
| `keywordIds` | 1–5 个第二级关键字的 `id` |
| `status` | `active` 或 `archived`，见下文“归档与删除” |
| `version` | 从 1 开始，内容、关键字或状态每改一次加 1 |
| `createdAt` / `updatedAt` | 由应用生成后写库，保证快照和数据库里的值一致 |
| `deletedAt` | `0` 表示未删除，删除时写入毫秒时间戳（仓库的软删除约定，`NOT_DELETED`） |

`hash` 的外观和 git 短哈希一样，但有两点不同：

- **它是随机生成的，不由内容算出**：内容会变，标识不能变。
- **必须完整匹配，不支持前缀缩写**。

用随机串而不用自增序号，是为了让写错的标识直接报错：Agent 抄错一位或凭空编一个时，自增序号（如 `m43`）大概率正好是另一条真实存在的记忆，会被静默地读错；7 位随机串有约 2.7 亿个取值，几千条记忆分布其中，写错的标识几乎一定返回“不存在”。

**分类和关键字**存在同一张表里，用 `parentId` 区分：

| 字段 | 规则 |
| --- | --- |
| `id` | 数据库自增主键。Agent 按名字引用关键字，不需要对外的标识 |
| `name` | 规范化后在本池未删除的节点里唯一：NFKC、去首尾空白、转小写、空白和 `_` 统一为 `-`，长度 1–32。分类和关键字共用一个命名空间，不能同名。节点删除或被合并后，名字可以再用 |
| `parentId` | 为空表示分类；不为空表示关键字，指向它唯一的父分类 |
| `description` | 一句话说明。分类必填，关键字可选 |
| `aliases` | 合并后被合并方的名字（及其别名）保存在这里，以后用旧名字写入会落到这个节点上 |
| `createdAt` / `updatedAt` | 由应用生成 |
| `deletedAt` | 同记忆 |

**归档与删除**是两层，互不替代：

| | 归档（`status = archived`） | 删除（`deletedAt ≠ 0`） |
| --- | --- | --- |
| 谁能做 | Agent（`memory_forget`）、项目代码、人（API） | 只有人（API） |
| 含义 | 过时了，留个底 | 不要了 |
| 快照里 | 在，但不进检索，工具结果里不出现；API 可见、可恢复 | 不在 |
| 恢复 | API 直接恢复 | 只能用 SQL 改回来后 reload |
| 适用于 | 只有记忆 | 记忆和节点 |

**来源**只记在修订记录和事件里，记忆和节点本身不存“谁创建的”：修订记录已经完整记录了每个版本是谁、在哪个回合改的，记忆行上再存一份只是不完整的副本。来源沿用仓库的 `Origin` 约定，由 `originRef()` 压成 `originKind` 加 `originId` 两个字段，再加上 `turnId`：

| 写入场景 | `originKind` | `originId` | `turnId` |
| --- | --- | --- | --- |
| Agent 在会话里调用工具（包括 Markdown 任务和 pipeline 的 Agent 节点） | `session` | 会话 id | 当前回合 |
| 扩展 `beforeTurn` 召回（只产生事件） | `session`（`originRef` 把扩展归到所在会话） | 会话 id | 当前回合 |
| TS 任务直接调用 `ctx.memory` | `task` | 任务执行 id | 空 |
| pipeline 代码节点直接调用 `ctx.memory` | `pipeline` | 节点运行 id | 空 |
| 人通过 API 修改 | 空 | 空 | 空 |

使用计数（被召回、被读取的次数）也不存在记忆上，由事件聚合得出（§3.9）。

**相关关系**不单独存储，在快照上现算：

- **共现关键字**：某个关键字下的记忆还挂了哪些其他关键字，按出现次数排序。它可以跨分类，例如 `docker` 和 `bun`。
- **相关记忆**：和某条记忆共享关键字最多的其他记忆。

### 3.4 渐进式披露

| 层 | 内容 | 怎么拿到 |
| --- | --- | --- |
| 目录 | 分类、下属关键字和条数 | `instructions` 每个上下文纪元自动注入一次；`memory_browse` |
| 标题 | 记忆的 hash、标题、关键字 | `beforeTurn` 自动召回、`memory_browse(关键字)`、`memory_search` |
| 全文 | 正文、版本、时间、相关记忆 | `memory_read` |

**自动召回只给标题，不给正文。** 这一方面是渐进式披露本身，另一方面让 Agent 是否 `memory_read` 成为一个干净的“这条有用”信号（§3.9）。

一个典型过程：

1. Agent 在指令里看到目录 `部署(12): docker(5) nginx(4) …`，本轮又召回了标题 `[a3f9c2e] 容器里 bun install 要挂 ~/.bun 缓存…`。
2. 它判断和当前任务相关，于是 `memory_read(["a3f9c2e"])` 读全文。
3. 想看看同一领域还有什么，就 `memory_browse("docker")` 拿到该关键字下的全部标题。

### 3.5 快照与检索

**快照里的结构**

| 结构 | 用途 |
| --- | --- |
| `memories: Map<hash, MemoryRecord>` | 记忆，包括已归档的；记录里同时带着自增 `id` |
| `keywords: Map<id, KeywordRecord>` | 分类和关键字 |
| `nameIndex: Map<name 或 alias, 关键字 id>` | 按名字和别名查找 |
| `children: Map<分类 id, Set<关键字 id>>` | 分类下有哪些关键字 |
| `byKeyword: Map<关键字 id, Set<记忆 hash>>` | 关键字下有哪些记忆，只算 active 的 |
| `SearchIndex` | BM25 倒排表，只收 active 的记忆 |
| `deletedHashes: Set<hash>` | 已删除记忆的 hash，生成新 hash 时一起避开 |

快照只包含未删除的数据。启动和 reload 时加载：

```text
节点：deleted_at = 0 的全部行          → keywords / nameIndex / children
记忆：deleted_at = 0 的全部行          → memories / byKeyword / SearchIndex（只收 active）
hash：deleted_at ≠ 0 的记忆的 hash     → deletedHashes
```

分类下的记忆数要去重（一条记忆可能挂了同一分类下的两个关键字）。这个数、共现关键字和相关记忆，都在用到时现算。

**BM25**

- 字段和权重：

  | 字段 | 内容 | 权重 |
  | --- | --- | --- |
  | 标题 | | 3 |
  | 关键字 | 关键字名 + 别名 + 所属分类名 | 2 |
  | 正文 | | 1 |

  三个字段的词频先按权重加和，再做饱和（BM25F 的简化形式），参数 k1 = 1.2、b = 0.75。
- **关键字加分**：规范化后的查询里包含某个关键字的名字或别名时，挂在它下面的记忆额外加一个常量分，让目录结构参与排序。
- 关键字改名、移动或合并时，重建受影响记忆的索引项。

**分词**：英文和数字按单词切分并转小写。中文用 `Intl.Segmenter("zh", { granularity: "word" })` 切词，再补上相邻两个字组成的二元组，提升短词和新词的召回率。另外配一个很小的停用词表。

检索的各种阈值第一版写成常量，用指标来调。

### 3.6 写入

**规则**

- **`save` 新建**：传 `title`、`body`、`keywords`（名字列表），另外两个可选声明：`newKeywords: [{ name, category }]`、`newCategories: [{ name, description }]`。`keywords` 里的每个名字：
  - 已有的关键字（包括别名）：直接使用；
  - 是一个分类名：报错，并列出这个分类下的关键字；
  - 不存在，但在 `newKeywords` 里声明了：新建。它的 `category` 必须是已有分类，或者在 `newCategories` 里声明；
  - 不存在，也没有声明：报错，并给出最接近的已有关键字（防止打错字）。
- **新建的摩擦分两级**：新分类必须带说明，结果里会列出相近的已有分类；新关键字不需要说明，结果里列出相近的已有关键字（编辑距离或二元组重合度超过阈值），但不拒绝。
- **新建时提示重复**：用新记忆的标题和正文做一次 BM25，把超过阈值的前 3 条随结果返回，提示“如果讲的是同一件事，改为更新它”。
- **`save` 更新**：必须带 `hash` 和 `version`；`title`、`body`、`keywords` 可以只传要改的。版本对不上时返回冲突，并附上当前的完整内容。已归档的记忆不能更新。
- **`forget`**：传 `hash`、`version`、`reason`（最长 200 字），把记忆改为 `archived`，版本号加 1，修订记录写上原因。
- Agent 和项目代码只能新建分类和关键字。改名、移动、合并、删除节点，以及恢复、删除记忆，只能通过 REST API。

**每种操作改动的内容**：每一行都是写入队列里的一个事务。

| 操作 | 发起方 | 记忆 | 节点 | 修订记录 | 快照 |
| --- | --- | --- | --- | --- | --- |
| 新建记忆（可顺带新建节点） | Agent、项目代码 | 插入，`version = 1` | 插入新节点 | `create` | 加入 |
| 更新记忆 | Agent、项目代码、API | 更新，`version + 1` | 可能插入新节点 | `update` | 替换 |
| 归档 | Agent、项目代码、API | `status = archived`，`version + 1` | | `archive`，带原因 | 移出检索 |
| 恢复 | API | `status = active`，`version + 1` | | `restore` | 放回检索 |
| 删除记忆 | API | 写入 `deleted_at` | | `delete` | 移除，hash 加入 `deletedHashes` |
| 节点改名、改说明，关键字换分类 | API | | 更新 | | 重建受影响记忆的索引项 |
| 合并关键字 A → B | API | A 下的记忆改挂到 B，`version + 1` | A 写入 `deleted_at`；A 的名字和别名并入 B 的 `aliases` | 每条受影响的记忆一条 `update` | 替换受影响的记忆 |
| 合并分类 A → B | API | | A 的关键字改挂到 B；A 写入 `deleted_at`；名字和别名并入 B 的 `aliases` | | 更新目录 |
| 删除节点（只限空节点） | API | | 写入 `deleted_at` | | 移除 |

修订记录的 `snapshot` 存这次修改后的完整内容：标题、正文、状态和**关键字名**。存名字而不是 id，是因为人看得懂，合并之后也不会失效。

**写入串行队列**：每个池一条。写操作要 `await` 数据库，没有队列的话，两次写入会在等待时交错：两边都在旧快照上通过了版本检查、生成了同一个 hash、各自新建了同名关键字，或者以和提交相反的顺序应用到快照。写入本来就少，串行化几乎没有成本，所以所有写操作都排队执行：

```mermaid
sequenceDiagram
  participant W as 写入方（工具 / API）
  participant Q as 写入队列
  participant S as 快照
  participant DB as Store

  W->>Q: save(input)
  Q->>S: plan：校验、比对版本、计算新状态（不改快照）
  Q->>DB: commitMemoryChange（一个事务：记忆 + 新节点 + 修订记录）
  alt 提交成功
    Q->>S: apply（同步，中间没有 await）
    Q-->>W: 结果
  else 提交失败或超时
    Q-->>W: 错误（快照没动过）
  end
```

- **读不进队列**：读操作直接读快照，看到的永远是已提交的状态。写入还在等数据库时，读到的是写之前的状态。
- **`apply` 是同步的**：JS 单线程保证读操作看不到改了一半的快照，所以快照不需要锁，也不需要整份复制再替换。
- **`plan` 不改快照**：新建时生成随机 hash，撞上快照里已有的或 `deletedHashes` 里的就重新生成，数据库的 `(project_id, hash)` 唯一约束兜底。自增 `id` 和新关键字的 `id` 由提交时的 `RETURNING` 返回，`apply` 时一起放进快照。提交失败时快照完全没动。
- **事务有超时**（5 秒）：避免数据库卡住时整条队列被堵死。超时按失败处理，队列继续执行下一个。
- **`apply` 抛出异常**：说明有 bug，此时快照和数据库已经不一致。记 `error` 日志，并在队列里立即执行一次 reload，从数据库重建快照。
- **进队列的操作**：工具和 `ctx.memory` 的写入、API 的写入（修改、归档、恢复、删除，以及节点的新建、改名、移动、合并、删除）、reload。

**加载与 reload**

- **项目启动时**从数据库整池加载并建好快照。加载失败，项目就启动失败：这时数据库通常整体不可用，`Store` 本身也起不来。因为快照在启动时就已就绪，所有读方法都是同步的。
- **reload**（`POST .../memory/reload`）的过程：
  1. 进入写入队列，等前面的写入完成；
  2. 从数据库读出整个池，构建一个新快照；
  3. 一次性替换掉旧快照。

  构建新快照期间，读操作仍然读旧快照。人用 SQL 直接改过数据库后调一次 reload；`apply` 异常后的自动恢复走的也是这条路径。
- **只能有一个进程持有某个池**。第二个进程的写入不会丢，但它的快照会落后，需要 reload。

### 3.7 Agent 工具

由内置扩展 `memory` 自带，随扩展启停，审计来源是 `extension`，内部调用 `ctx.memory`。

| 工具 | 参数 | 返回 |
| --- | --- | --- |
| `memory_browse` | `name?` | 不传：所有分类（名字、说明、关键字数、记忆数）。传分类名：它下面的关键字（名字、说明、记忆数）。传关键字名：所属分类、记忆列表（hash、标题、全部关键字、更新时间，按更新时间倒序，最多 30 条，超出时提示用 `memory_search` 加 `keywords` 过滤）、共现关键字前 8 个。名字不存在时返回最接近的几个 |
| `memory_search` | `query`、`keywords?`（必须全部命中）、`limit`（默认 8，最多 20） | hash、标题、关键字、分数。命中落在正文里时，附一段约 100 字的片段，让 Agent 看出为什么命中 |
| `memory_read` | `hashes`（最多 5 个） | 全文、关键字（带所属分类）、`version`、状态、创建和更新时间，以及共享关键字最多的 5 条相关记忆的标题 |
| `memory_save` | 见 §3.6 | `hash`、`version`；新建了哪些分类和关键字，以及它们相近的已有名字；新建时附上相似记忆 |
| `memory_forget` | `hash`、`version`、`reason` | 归档后的记忆 |

所有会话来源（交互会话、Markdown 任务、pipeline 节点）都能写入。项目可以用 `write: false` 关闭写入，此时不提供 `memory_save` 和 `memory_forget`。

### 3.8 内置扩展 `memory`

它是 `builtinExtensions` 的第一个成员，所有项目默认启用（`_global_` 工作区除外）。

```yaml
# project.yaml（全部可以省略，以下是默认值）
extensions:
  memory:
    enabled: true
    write: true      # false：不提供写入工具，注入的规则换成只读版本
    recall:
      enabled: true
      limit: 3
```

**`instructions`**：每个上下文纪元注入一次，受 Design 23 的指令块上限（4000 字符）约束，分两部分：

1. **固定规则**（约 1200 字符，静态文本，对 prompt cache 友好）：
   - 动手前先看目录，按需展开或检索；看到相关的召回标题就读全文。
   - 什么时候该存：踩坑并解决后、发现仓库里没写的约定、摸清一套操作步骤后。
   - 什么不该存：代码里一眼能看出来的东西、本次任务的进度、临时状态。
   - 怎么存：标题写结论；优先更新已有记忆，优先复用已有关键字；发现记忆过时就更新或 forget。
2. **目录**：

   ```text
   部署(12): docker(5) nginx(4) k8s(3) | 飞书(8): card(5) webhook(3)
   ```

   - 放不下时退化成“分类(条数) + 每个分类前 3 个关键字”，Agent 再用 `memory_browse` 展开分类。
   - 记忆库为空时写“暂无记忆”，规则照样注入。
   - 目录是纪元开始时的快照，纪元内新增的记忆靠召回和工具获取。块的 `summary` 记录分类、关键字、记忆的数量。

**`beforeTurn`**：按本轮输入召回：

- 查询文本取用户原文的前 2000 字符；有效词元少于 3 个时跳过（例如“继续”“好的”）。
- 入选条件：分数不低于 `MIN_SCORE`，且不低于第一名分数的 50%；最多 `recall.limit` 条。
- 本纪元已经召回过的记忆不再召回：从 `ctx.epoch.blocks` 的 `summary` 里读出。
- 输出只有标题，按 Design 23 的要求写成参考资料，不写成指令：

  ```text
  Possibly relevant project memories (titles only; read the full text with memory_read):
  - [a3f9c2e] 容器里 bun install 要挂 ~/.bun 缓存，否则每次重新下载 (docker, bun)
  - [7b01d4f] nginx reload 前先 nginx -t，配置错误会让服务直接挂掉 (nginx)
  ```

- 块的 `summary` 是 `{ recalled: [{ hash, score }] }`，写进 `turn.context` 事件，Web 时间线上能看到。

不需要 `afterTurn`：回合内的归因由事件按 `turn_id` 关联计算（§3.9）。

### 3.9 事件与召回指标

**事件**：`ctx.memory` 的每次操作都会生成事件，调用方是 Agent 工具、扩展或项目代码。API 的操作不记事件。

| kind | 何时 | 粒度 | 附带数据 |
| --- | --- | --- | --- |
| `recall` | 每次 `beforeTurn` 召回，0 条命中或被跳过也记 | 每次一行 | `{ hits, skipped? }` |
| `recalled` | 召回注入的每条记忆 | 每条一行 | `rank`、`score` |
| `browse` | 每次 `memory_browse` | 每次一行 | `{ level: root / category / keyword, target, memoryIds }` |
| `search` | 每次 `memory_search` | 每次一行 | `{ query（截断到 200 字）, keywords, hits, memoryIds }` |
| `read` | `memory_read` 读的每条记忆 | 每条一行 | |
| `saved` | 每次保存 | 每条一行 | `{ op: create / update, similarTop? }` |
| `forgotten` | 每次归档 | 每条一行 | |

每行都带来源（`origin_kind`、`origin_id`、`turn_id`，取值见 §3.3，TS 任务等没有回合的来源 `turn_id` 为空）和事件发生的时间。事件里引用记忆一律用自增 `id`。

**事件缓冲区**：每个池一个，和写入队列、快照完全独立。

| 规则 | 设定 |
| --- | --- |
| 触发写库 | 攒到 100 条，或距离缓冲区里最早那条进来已过 5 秒，满足其一就写 |
| 并发 | 同一池同一时间只有一次批量写库；写库期间新事件继续进缓冲区 |
| 失败 | 这一批放回缓冲区最前面，等下次触发再写，记 `error` 日志（做节流） |
| 上限 | 超过 5000 条时丢掉最早的，记 `warn` |
| 清理 | 每天顺带删除一次 90 天以前的事件 |
| 停机 | `memory.stop()` 做最后一次写库，最多等 5 秒 |

进程宕机时会丢失缓冲区里最多几秒的事件，这对统计可以接受。`/metrics` 读不到还在缓冲区里的事件，最多落后 5 秒。

**指标**：`core/memory/metrics.ts` 按时间范围（最多 90 天）从数据库读出事件，用 TS 计算。MemoryStore 和 PostgresStore 共用这一份逻辑。

回合内的归因：同一 `turn_id` 下的每次 `read`，归到最先把这条记忆带出来的路径上，优先级依次是召回、浏览关键字、检索；都没有则算直接读取。

| 类别 | 指标 | 定义 | 回答的问题 |
| --- | --- | --- | --- |
| 召回 | 触发率 | `hits > 0` 的 `recall` 占全部 `recall` 的比例 | 阈值是不是太高 |
| | 采纳率 | 同一回合被读取的召回条数 ÷ 召回条数 | 召回准不准（precision 的代理） |
| | 覆盖率 | 跑过召回的回合里，被读取的记忆中属于本轮召回的比例 | 漏召了多少（recall 的代理） |
| | 平均名次 | 被采纳的召回条目的平均 `rank` | 排序好不好 |
| 查找 | 查找路径分布 | 被读取的记忆来自召回、浏览、检索、直接读取的比例 | 两级目录有没有用 |
| | 检索零结果率 | `hits = 0` 的 `search` 占比，并列出最近的零结果查询 | 词表缺口 |
| | 检索采纳率 | 检索结果在同一回合被读取的比例 | 检索质量 |
| 写入 | 写入频率 | 每百回合的新建、更新、归档数 | Agent 愿不愿意写 |
| | 疑似重复率 | 新建时 `similarTop` 超过阈值的比例 | 是否在重复新建 |
| 健康度 | 沉睡记忆 | 统计期内从没被召回、浏览到或读取的记忆 | 哪些记忆没用 |
| | 噪声记忆 | 被召回至少 5 次、却从没被读取的记忆 | 标题或关键字写得不好 |
| | 碎片关键字 | 只挂一条记忆的关键字占比 | 关键字是否越来越乱 |
| | 规模 | 分类、关键字、记忆（active / archived）的数量 | |

已知偏差：

- 上一轮召回、下一轮才读的记忆不算采纳，所以采纳率偏低估。
- “读过”不等于“用上了”，它只是一个代理信号。

将来可以用 `read` 事件和回合输入组成的标注对，离线重放召回，在不同阈值和权重下计算 recall@k，调参不需要再跑 Agent。第一版只保证这些数据都有。

### 3.10 `ctx.memory`

`ProjectContext` 新增一个 `memory` 能力，类型是 `ProjectMemory`：

```ts
interface ProjectMemory {
  // 纯内存，同步
  browse(name?: string): MemoryBrowseResult;
  search(query: string, options?: { keywords?: readonly string[]; limit?: number }): MemorySearchHit[];
  read(hashes: readonly string[]): MemoryView[];
  recall(query: string, options: { limit: number; exclude: readonly string[] }): MemoryRecallHit[];
  // 要写数据库，异步
  save(input: MemorySaveInput): Promise<MemorySaveResult>;
  forget(input: { hash: string; version: number; reason: string }): Promise<MemoryView>;
}
```

- 每次调用都按 §3.9 生成事件。修订记录和事件的来源都取自上下文的 `Origin`。
- TS 任务和 pipeline 节点的规则与 Agent 工具相同：不能改名、移动、合并、删除节点，不能恢复或删除记忆。
- `src/sdk/index.ts` 导出这些类型。

### 3.11 代码位置

| 层 | 位置 | 内容 |
| --- | --- | --- |
| domain | `src/domain/memory.ts` | 记忆、节点、修订记录、事件的类型；名字规范化和长度限制 |
| platform | `src/platform/persistence/` | `Store` 新增 `loadMemoryPool`、`commitMemoryChange`、`appendMemoryEvents`、`deleteMemoryEventsBefore`、`listMemoryEvents`、`listMemoryRevisions`，MemoryStore 和 PostgresStore 各实现一份。文件名用 `agent-memory-*`，避免和 `MemoryStore` 混淆 |
| core | `src/core/memory/` | `service.ts`（`MemoryService`：池的打开、reload、停止）、`pool.ts`（写入队列、`plan` / `apply`）、`snapshot.ts`（数据与关系）、`search-index.ts`（BM25）、`tokenize.ts`、`event-buffer.ts`、`metrics.ts`、`project-memory.ts`（`ProjectMemory` 的实现） |
| core | `src/core/extensions/builtin/memory.ts` | 内置扩展 `memory` 和 5 个工具 |
| core | `src/core/context/` | `ProjectMemory` 接口和 `ctx.memory` |
| application | `src/application/project/` | `ProjectManager` / `ProjectRuntime` 接收 `MemoryService`；项目启动时打开池，`createContext` 构造 `ctx.memory` |
| interfaces | `src/interfaces/gateway/routes/memory.ts` 和 contracts | §3.12 的 REST API |
| 组合根 | `src/main.ts` | 创建 `MemoryService`；关闭顺序是 `projectManager.stop()` → `memory.stop()` → `store.close()` |

依赖方向：`core/extensions/builtin` → `core/memory` → `core/context`（只用接口类型）、`platform/persistence` → `domain`。`core/context` 不依赖 `core/memory`。

### 3.12 API 变更

新增路由，都挂在 `/api/v1/projects/{projectId}/memory` 下。API 只负责人工维护，不提供新建记忆：

| 方法与路径 | 作用 |
| --- | --- |
| `GET /tree` | 分类、关键字及条数 |
| `POST /categories` | 新建分类 |
| `PATCH /keywords/{name}` | 改名、改说明；把关键字移到另一个分类 |
| `POST /keywords/{name}/merge` | `{ into }`，必须同一级。关键字合并：把记忆改挂到目标上；分类合并：把下属关键字移到目标下。被合并方的名字变成目标的别名 |
| `DELETE /keywords/{name}` | 只能删除没有记忆、也没有子节点的节点 |
| `GET /memories` | 列表与检索：`query`、`keyword`、`status`，分页 |
| `GET /memories/{hash}` | 单条记忆，带相关记忆 |
| `PATCH /memories/{hash}` | 必须带 `version`；可以改标题、正文、关键字、状态（归档或恢复）。版本对不上返回 409 和当前内容 |
| `DELETE /memories/{hash}?version=` | 删除（软删除，写入 `deleted_at`）；版本对不上返回 409 |
| `GET /memories/{hash}/revisions` | 修订历史（查数据库） |
| `GET /metrics?days=30` | 召回指标（查数据库，最多 90 天） |
| `POST /reload` | 从数据库重建快照 |

系统健康接口加上每个池的写入队列长度和事件缓冲区大小。OpenAPI 契约变化后，`web/` 生成的类型可能需要同步重新生成一次，但不改页面。

### 3.13 数据库变更

新增四张表，不改动已有的表。列定义以 `schema.ts` 为准，迁移文件和快照用 `bun run db:generate` 生成：

| 表 | 存什么 |
| --- | --- |
| `agent_memories` | 记忆。自增主键；软删除；`(project_id, hash)` 唯一 |
| `agent_memory_keywords` | 分类和关键字。自增主键；软删除；`(project_id, name, deleted_at)` 唯一 |
| `agent_memory_revisions` | 修订历史，和内容在同一个事务里写入；带来源和冗余的 `hash`，按 hash 查询 |
| `agent_memory_events` | 事件，只追加，带来源；按项目和时间读取，90 天以前的物理清理 |

- **软删除**沿用仓库约定：`deleted_at` 为 `0` 表示未删除。修订表和事件表是只追加的日志，不需要它。
- **两条唯一约束的区别是有意的**：记忆的 hash 唯一约束不带 `deleted_at`，所以 hash 永不复用，修订历史按 hash 查询不会混在一起；节点名的唯一约束带 `deleted_at`，删除或合并后名字可以再用。
- **来源**用 `origin_kind`、`origin_id`、`turn_id` 三列，和 `artifacts` 表一致；记忆表和节点表不存来源。
- 记忆与关键字的关联直接存成记忆行上的关键字 id 数组：只有记忆池代码写这些表，而且是整池加载，不需要单独的关联表。
- 不建外键和 CHECK 约束：关系在快照上校验，长度和枚举由应用层校验，和仓库现有的表一致。
- 别名的唯一性在写入时由快照校验。

## 4. 测试覆盖点

- **写入规则**
  - 新建；部分更新；版本冲突时返回当前内容；更新已归档的记忆被拒绝；`forget` 写入原因。
  - 记忆挂到分类上被拒绝；未声明的新关键字报错，并给出最接近的名字；新关键字的分类既不存在也没声明时报错；新分类缺说明时报错。
  - 名字规范化；分类与关键字重名被拒绝；用别名写入会落到目标节点；新建时返回相近节点和相似记忆。
  - 字段长度和数量限制。
- **写入队列与快照**
  - 同一条记忆的并发更新：后到的一方得到版本冲突。
  - 并发新建同名关键字只产生一个节点；并发新建的记忆得到不同的 hash。
  - 生成的 hash 撞上已有的或已删除的会重新生成；写错的 hash 返回“不存在”，不会匹配到其他记忆。
  - 删除记忆后它从快照里消失，hash 进入 `deletedHashes`；节点删除或被合并后，名字可以再用。
  - 合并关键字：受影响的记忆改挂到目标、版本号加 1、各写一条修订记录，旧名字成为目标的别名。
  - 修订记录和事件的来源：会话工具调用记 `session` 和回合，TS 任务记 `task`，API 写入来源为空。
  - 提交失败时快照不变；事务超时后队列继续执行。
  - 写入等待数据库期间，读操作看到的是旧状态。
  - `apply` 抛出异常后触发 reload，快照与数据库重新一致。
  - reload 等队列中的写入完成后才执行；替换前，读操作仍然读旧快照。
  - 用 MemoryStore 往返验证：reload 后的快照和写入后的快照一致。
- **检索**
  - 中英文混合检索；中文短词靠二元组也能命中。
  - 标题权重高于正文；关键字和分类名参与打分；关键字加分生效；`keywords` 过滤。
  - 更新、归档、删除、改名、合并后，索引里不再残留旧内容。
  - 浏览三个层级的返回；分类下的条数去重；共现关键字和相关记忆的计算。
- **事件缓冲区**：按条数和按超时写库；失败后放回并重试；超过上限时丢掉最早的；`stop()` 写完剩余事件；90 天清理。
- **指标**：按回合归因（召回、浏览、检索、直接读取的优先级）；采纳率、覆盖率、零结果率、疑似重复率、噪声记忆和沉睡记忆的计算；没有回合的事件不参与回合级指标。
- **扩展**
  - `instructions` 的内容、目录截断、库为空时的文本、`write: false` 时的只读版本和工具。
  - `beforeTurn`：短输入跳过、分数阈值和相对阈值、条数上限、本纪元去重（基于 `ctx.epoch.blocks`），纪元切换后可以再次召回；输出只有标题。
  - `enabled: false` 时不注入任何内容，也不提供工具。
- **项目隔离**：A 项目读不到、也写不到 B 项目的记忆。
- **加载**：项目启动时加载；加载失败时项目启动失败。
- **API**：409 冲突；删除非空节点被拒绝；跨层级合并被拒绝；合并后别名生效；reload；OpenAPI 契约生成正常。
- **架构**：`tests/architecture.test.ts` 通过；`core/context` 不依赖 `core/memory`。

## 5. 实现说明

- **与原提案的差异**：
  - **去掉了每轮自动召回**：§3.8 的 `beforeTurn` 召回、§3.9 的召回指标、`ctx.memory.recall` 和扩展的 `recall` 选项都没有了，扩展只剩 `instructions`（规则 + 目录）和 5 个工具。用带标注的数据集评测后发现，召回基本是噪声：项目里的输入几乎都带着项目的技术词，BM25 分数随输入变长而累加，无关输入也能拿到高分，绝对阈值和相对阈值都分不开相关与无关（22 条与记忆无关的技术问题里有 20 条召回了东西，扫描阈值最多降到 18 条）。何时查记忆改由 Agent 自己判断，规则里要求开始任务前、遇到报错或意外行为时检索。相应地：
    - 事件只剩浏览、检索、读取、保存、归档；`agent_memory_events` 的 `rank`、`score` 两列由迁移 `0012` 删除。
    - 指标去掉 `recall` 一组和 `perHundredTurns`，`lookup` 加上 `turns`（用过记忆的回合数），`readsBy` 只剩 `browse` / `search` / `direct`，`noisy` 改为“被检索到至少 5 次却从没被读取”。
  - **没有进程级的 `MemoryService`**：不做共享池以后它就没有存在的理由了。池是 `ProjectRuntime` 的一个部件 `runtime.memory`，项目启动时加载，停止时写完事件；`main.ts` 不用改。网关通过 `ProjectManager.memory(projectId)` 拿到池，`_global_` 返回 404。
  - **reload 复用已有的重载接口**：`POST /api/v1/projects/{projectId}/reload/memory`（新增重载种类 `memory`），没有单独的 `POST .../memory/reload`。
  - **去掉了 `write: false` 选项**：扩展的工具在加载时就固定了，不能按配置增减；要关掉写入就整个关闭扩展。相应地也没有只读版本的规则。
  - **`instructions` 块没有 `summary`**：Design 23 的 `instructions` 阶段只返回文本。
  - **新建时的相似记忆用词项重合度判定**：比较新记忆与已有记忆的词项集合（Dice 系数，≥ 0.35 时列出），没有用 BM25 分数，因为 BM25 分数随查询长度变化，无法设统一阈值。事件里的 `similarTop` 和疑似重复率（≥ 0.6）用的是同一个度量。
  - **系统健康接口没有加待写数量**：现有的 `/healthz`、`/readyz` 只返回状态，第一版不为它扩展契约；事件积压和丢弃都会记日志。
  - **事务超时**由 Postgres 的 `SET LOCAL statement_timeout = 5000` 实现，限制的是每条语句。
  - **Store 接口**是 `store.agentMemory`（`AgentMemoryStore`），写入通过 `transaction(writer => ...)` 完成，新节点的 id 在同一个事务里回填给记忆。
  - **测试未覆盖 `apply` 抛异常后自动 reload 这一分支**：它只在快照代码有 bug 时出现，难以在不改代码的前提下构造。
- **同步更新的文档**：[architecture/project-memory.md](../../architecture/project-memory.md)（新增）、[references/project-memory.md](../../references/project-memory.md)（新增）、[references/project-context-and-tools.md](../../references/project-context-and-tools.md)、[references/extensions.md](../../references/extensions.md)、[references/config-and-project-yaml.md](../../references/config-and-project-yaml.md)、[references/project-reload.md](../../references/project-reload.md)，以及 `projects/example`。
