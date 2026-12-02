# Agent Orchestrator 文档

本目录是项目文档的唯一入口。新增、移动或重命名文档时，同步更新本索引和对应子目录的 `README.md`。

## 目录说明

| 目录 | 说明 | 更新方式 | 模板 |
| --- | --- | --- | --- |
| [`architecture/`](architecture/README.md) | 各子系统的当前运行逻辑、职责边界与异常处理 | 随代码实现更新 | [architecture.md](templates/architecture.md) |
| [`guides/`](guides/README.md) | 部署、配置、编写托管项目与运维排障指南 | 随版本更新 | [guide.md](templates/guide.md) |
| [`references/`](#参考文档) | SDK、配置字段、内置工具与接口契约 | 与代码保持同步 | [reference.md](templates/reference.md) |
| [`designs/`](designs/README.md) | 功能与重构设计提案 | 落地后更新状态，不回改历史正文 | [design-proposal.md](templates/design-proposal.md) |
| [`designs/adrs/`](designs/adrs/README.md) | 架构决策记录（ADR） | 只追加；推翻旧决策时新建替代 | [adr.md](templates/adr.md) |

> `docs/memory/` 是本地未跟踪的临时记录，不属于正式文档。

## 写作要求

- **先结论后细节**：开头用几句话交代清楚主题、作用和整体逻辑，再展开具体内容。
- **语言直白**：用清晰自然的中文说明，首次出现的项目专有概念顺手解释含义。
- **多用图、表和简短示例**：状态流转和调用链用 Mermaid 图，字段和行为对比用表格，复杂规则配简短示例。
- **按需裁剪章节**：不适用的模板章节直接删掉，不留空段。
- **避免重复维护**：运行机制写在 `architecture/`，字段契约写在 `references/`，操作步骤写在 `guides/`，彼此用链接关联。
- **区分现状与规划**：已实现行为、已知限制和后续计划分开说明。

## 架构与模块逻辑（`architecture/`）

索引与模块规划见 [architecture/README.md](architecture/README.md)。

## 使用与开发指南（`guides/`）

索引与指南列表见 [guides/README.md](guides/README.md)。

## 参考文档（`references/`）

| 文档 | 说明 |
| --- | --- |
| [TypeScript Pipeline SDK](references/pipeline-sdk.md) | `definePipeline`、`node.*`、`NodeContext`、人工停靠与表单字段定义 |
| [Listeners](references/listeners.md) | EventBus 事件、`defineListener` 与内置通知预设 |
| [Project Reload](references/project-reload.md) | 项目模块（tasks / hooks / listeners / pipelines / tools）热重载 API 与加载规则 |
| [运行时与项目配置](references/runtime-setup.md) | Codex / Claude Code / Pi / ACP 原生配置与项目级覆写边界 |

## 设计与决策（`designs/`）

- 设计提案索引：[designs/README.md](designs/README.md)
- 架构决策记录（ADR）索引：[designs/adrs/README.md](designs/adrs/README.md)

## 模板（`templates/`）

| 模板 | 用途 |
| --- | --- |
| [templates/architecture.md](templates/architecture.md) | 子系统架构与运行逻辑 |
| [templates/guide.md](templates/guide.md) | 使用、开发与运维指南 |
| [templates/reference.md](templates/reference.md) | SDK、配置与接口参考 |
| [templates/design-proposal.md](templates/design-proposal.md) | 设计提案 |
| [templates/adr.md](templates/adr.md) | 架构决策记录（ADR） |

## 同步规则

- 调整子系统职责、状态机、关键约束或恢复逻辑时，更新对应的 `architecture/*.md`。
- 调整 SDK、内置工具、配置字段或事件结构时，更新对应的 `references/*.md`。
- 设计提案实施完成后，将状态更新为 `Implemented`，补充实现差异，并将稳定行为同步到 `architecture/` 或 `references/`。
- 做出长期生效的关键架构取舍时，补充对应的 `designs/adrs/ADR-NNNN-*.md`。

## 其他入口

- 项目说明：[README.md](../README.md) / [README_zh.md](../README_zh.md)
- 开发规范：[AGENTS.md](../AGENTS.md)
- 文档写作 Skill：[`.agents/skills/orchestrator-docs/SKILL.md`](../.agents/skills/orchestrator-docs/SKILL.md)
- 代码审查 Skill：[`.agents/skills/orchestrator-review/SKILL.md`](../.agents/skills/orchestrator-review/SKILL.md)
- 测试规范 Skill：[`.agents/skills/orchestrator-testing/SKILL.md`](../.agents/skills/orchestrator-testing/SKILL.md)
