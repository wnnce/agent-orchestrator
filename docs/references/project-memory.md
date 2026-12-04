# 项目记忆（Project Memory）参考

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `src/domain/memory.ts`, `src/core/memory/`, `src/core/extensions/builtin/memory.ts`, `src/interfaces/gateway/routes/memory.ts` |
| **最后更新** | `2026-12-04` |
| **相关文档** | [项目记忆架构](../architecture/project-memory.md) · [Design 25](../designs/25-project-memory/README.md) · [Extensions](extensions.md) |

项目记忆保存 Agent 在工作中自己提炼的经验，供同一项目以后的会话使用。本文列出它的接口契约：`ctx.memory`、5 个 Agent 工具、内置扩展 `memory` 的配置，以及给人维护用的 REST API。运行机制见[架构文档](../architecture/project-memory.md)。

## 1. 数据形态

- **两级目录**：分类（category）下挂关键字（keyword），关键字下挂记忆；分类只挂关键字，记忆只挂关键字。每个关键字只属于一个分类。
- **名字**：分类和关键字共用一个命名空间，在一个项目内唯一。写入前统一规范化：NFKC、去首尾空白、转小写、空白和 `_` 换成 `-`，长度 1–32。合并后，被合并方的名字成为目标的别名，用别名写入会落到目标上。
- **记忆**：

| 字段 | 说明 |
| --- | --- |
| `hash` | 7 位十六进制随机串（如 `a3f9c2e`），项目内唯一，删除后也不复用；必须完整匹配 |
| `title` | 10–100 字，写结论本身 |
| `body` | markdown，最长 2000 字 |
| `keywords` | 1–5 个关键字名 |
| `status` | `active` / `archived`；归档的记忆不参与检索和召回 |
| `version` | 从 1 开始，每次修改加 1；更新时必须带上当前版本 |

## 2. `ctx.memory`

所有项目代码的上下文（Task、Pipeline 节点、Agent 工具、Hook、Listener、扩展）都有 `ctx.memory`，类型是 `ProjectMemory`（从 `src/sdk/index.ts` 导入）。读方法是同步的，写方法要写数据库，是异步的。除 `tree()` 外，每次调用都会以上下文的 `Origin` 记一条事件，用于[召回指标](#6-召回指标)。

| 方法 | 说明 |
| --- | --- |
| `tree()` | 整个目录：每个分类及其关键字、条数和别名，加上记忆总数 |
| `browse(name?)` | 不传：所有分类；传分类：它的关键字；传关键字：它的记忆标题（按更新时间倒序，最多 30 条，`more` 表示剩余条数）和共现关键字（最多 8 个） |
| `search(query, { keywords?, limit? })` | BM25 检索活跃记忆；`keywords` 要求全部命中；命中正文时带约 100 字的 `snippet` |
| `read(hashes)` | 活跃记忆的全文、`version`、每个关键字所属的分类，以及共享关键字最多的 5 条相关记忆；未知或已归档的 hash 报错 |
| `recall(query, { limit, exclude? })` | 与一段输入相关的记忆标题；有效词元少于 3 个时直接返回空 |
| `save(input)` | 新建（不带 `hash`）或更新（带 `hash` 和 `version`），见下表 |
| `forget({ hash, version, reason })` | 归档；`reason` 1–200 字 |

`save` 的规则：

| 情况 | 结果 |
| --- | --- |
| 新建时缺 `title`、`body` 或 `keywords` | 报错 |
| `keywords` 里是一个分类名 | 报错，并列出该分类下的关键字 |
| 不存在的关键字，且没在 `newKeywords: [{ name, category }]` 里声明 | 报错，并给出最接近的已有关键字 |
| 新关键字的分类既不存在、也没在 `newCategories: [{ name, description }]` 里声明 | 报错 |
| 带 `hash` 但不带 `version` | 报错，提示先读取 |
| `version` 不是当前版本 | `409 memory_version_conflict`，错误信息里附当前完整内容 |
| 记忆已归档 | 报错；只能通过 API 恢复 |

返回 `{ hash, version, created: { categories, keywords }, similarNames, similarMemories }`：`similarNames` 列出与新建名字相近的已有名字；新建时 `similarMemories` 列出内容相近（词项重合度 ≥ 0.35）的已有记忆，提示改为更新。

Agent 和项目代码只能新建分类和关键字；改名、移动、合并、删除节点，以及恢复、删除记忆，只能通过 [REST API](#5-rest-api)。

## 3. Agent 工具

由内置扩展 `memory` 提供，随扩展启停，审计来源为 `extension`，内部调用 `ctx.memory`。

| 工具 | 参数 | 返回 |
| --- | --- | --- |
| `memory_browse` | `name?` | 同 `browse` |
| `memory_search` | `query`、`keywords?`（最多 5 个）、`limit?`（1–20，默认 8） | `{ hits }` |
| `memory_read` | `hashes`（1–5 个） | `{ memories }` |
| `memory_save` | `hash?`、`version?`、`title?`、`body?`、`keywords?`、`newKeywords?`、`newCategories?` | 同 `save` |
| `memory_forget` | `hash`、`version`、`reason` | 归档后的记忆 |

## 4. 内置扩展 `memory`

所有项目默认启用（`_global_` 只读工作区不运行扩展）。

```yaml
# project.yaml（全部可省略，以下是默认值）
extensions:
  memory:
    enabled: true
    recall:
      enabled: true
      limit: 3     # 1–10
```

| 阶段 | 内容 |
| --- | --- |
| `instructions` | 每个上下文纪元一次：使用和保存记忆的规则，加上目录，格式为 `分类(条数): 关键字(条数) ...`，每个分类一行。放不下时每个分类只列前 3 个关键字，再放不下就截断并提示用 `memory_browse`。记忆库为空时写明为空 |
| `beforeTurn` | 召回本轮输入相关记忆的**标题**（不含正文），格式为 `- [hash] 标题 (关键字, ...)`；本纪元已召回过的不再召回；`summary` 为 `{ recalled: [{ hash, score }] }` |

召回条件：取用户原文前 2000 字符，有效词元少于 3 个时跳过；分数不低于 1.5，且不低于本次最佳匹配分数的一半；最多 `limit` 条。

## 5. REST API

都在 `/api/v1/projects/{projectId}/memory` 下；`_global_` 没有记忆，返回 404。

| 方法与路径 | 作用 |
| --- | --- |
| `GET /tree` | 目录：分类、关键字、条数和别名 |
| `POST /categories` | 新建分类：`{ name, description }`，返回 201 |
| `PATCH /keywords/{name}` | 改名、改说明（`null` 清空关键字的说明；分类必须有说明），或用 `category` 把关键字移到另一个分类 |
| `POST /keywords/{name}/merge` | `{ into }`，必须同级；被合并方的名字和别名并入目标的别名 |
| `DELETE /keywords/{name}` | 只能删除没有记忆的关键字、没有关键字的分类，返回 204 |
| `GET /memories` | `query`（只检索活跃记忆）、`keyword`（关键字或分类）、`status`、`limit`（默认 50，最多 200）、`offset` → `{ memories, total }` |
| `GET /memories/{hash}` | 全文，已归档的也能看 |
| `PATCH /memories/{hash}` | `{ version, title?, body?, keywords?, status? }`；`keywords` 只能用已有关键字；`status` 用来归档或恢复 |
| `DELETE /memories/{hash}?version=` | 删除（软删除），返回 204；hash 不再复用，修订历史保留 |
| `GET /memories/{hash}/revisions` | 修订历史，新的在前，删除后仍可查 |
| `GET /metrics?days=` | 召回指标，`days` 为 1–90，默认 30 |

修改数据库后重建快照：`POST /api/v1/projects/{projectId}/reload/memory`，`loadedCount` 是记忆条数，见 [Project Reload](project-reload.md)。

## 6. 召回指标

`GET /metrics` 返回的字段。比率在分母为 0 时为 `null`。

| 分组 | 字段 | 含义 |
| --- | --- | --- |
| `recall` | `runs` / `skipped` / `triggered` | 跑过召回的回合数、因输入太短跳过的次数、召回到至少一条的次数 |
| | `triggerRate` | `triggered ÷ (runs − skipped)` |
| | `adoptionRate` | 同一回合内被 `memory_read` 读过的召回条数 ÷ 召回条数 |
| | `coverage` | 跑过召回的回合里，被读过的记忆中属于本轮召回的比例 |
| | `meanAdoptedRank` | 被采纳的召回条目的平均名次（从 1 开始） |
| `lookup` | `readsBy` | 每次读取按同一回合内的来源归类，优先级：`recall` > `browse` > `search` > `direct` |
| | `zeroResultRate` / `recentZeroResultQueries` | 检索零结果率，以及最近的零结果查询 |
| | `searchAdoptionRate` | 检索返回的记忆在同一回合被读取的比例 |
| `writes` | `created` / `updated` / `forgotten` / `perHundredTurns` | 写入数量，及每百个召回回合的写入数 |
| | `duplicateSuspectRate` | 新建时与已有记忆相似度 ≥ 0.6 的比例 |
| `health` | `dormant` | 统计期内从没被召回、浏览、检索到或读取过的活跃记忆（最多 20 条） |
| | `noisy` | 被召回至少 5 次却从没被读取的记忆 |
| | `singleMemoryKeywordRate` | 只挂一条活跃记忆的关键字占比 |

“读过”是“有用”的代理信号；上一轮召回、下一轮才读的不算采纳，所以采纳率偏低估。
