# 设计与决策（`designs/`）

本目录包含两类文档：

| 类型 | 路径 | 用途 | 模板 |
| --- | --- | --- | --- |
| **设计提案** | `docs/designs/<NN>-<kebab-title>/README.md` | 功能演进或大重构的方案、边界与测试覆盖点 | [design-proposal.md](../templates/design-proposal.md) |
| **架构决策记录（ADR）** | [`docs/designs/adrs/ADR-<NNNN>-<kebab-title>.md`](adrs/README.md) | 单个重要架构/技术选择的背景、结论、备选方案与长期约束 | [adr.md](../templates/adr.md) |

## 约定

- **编号**：新建文档按当前最大编号顺延；并行分支产生相同编号时保留各自目录，不重排旧编号。
- **附件**：某篇设计专用的图示、示例配置或 schema 放在同一设计目录内，使用相对链接引用。
- **落地后更新**：实现完成后将状态更新为 `Implemented`，在文末补充与原方案的差异，并将稳定的系统行为同步到 [`architecture/`](../architecture/README.md) 或 [`references/`](../README.md#参考文档)。
- **评审**：新建或大幅重写的设计提案，在确认后再提交。

## 架构决策记录（ADR）

索引见 [adrs/README.md](adrs/README.md)。

## 设计提案索引

| 编号 | 主题 | 状态 | 日期 |
| --- | --- | --- | --- |
| 01 | [Task & Action 内存调度引擎设计](01-task-and-action/README.md) | Accepted | 2026-11-13 |
| 02 | [Pi Agent SDK 原生接入设计](02-pi-agent-sdk-integration/README.md) | Accepted | 2026-11-18 |
| 03 | [代码审查修复方案](03-code-review-remediation/README.md) | Accepted（已实施） | 2026-11-18 |
| 04 | [Claude Code 运行时接入设计](04-claude-code-integration/README.md) | Accepted | 2026-11-18 |
| 05 | [运行时原生配置与单仓库工作区](05-native-runtime-config-and-single-repo-workspace/README.md) | Draft（已落地） | 2026-11-19 |
| 06 | [通用 ACP 运行时适配器与 Antigravity (`agy`) 接入设计](06-acp-and-agy-runtime/README.md) | Accepted | 2026-11-20 |
| 07 | [持久层模块化拆分与 Drizzle ORM 重构设计](07-drizzle-persistence-refactor/README.md) | Accepted | 2026-11-20 |
| 08 | [模型用量与缓存统计设计](08-model-usage-tracking/README.md) | Accepted | 2026-11-23 |
| 09 | [项目流水线设计（Project Pipeline）](09-pipeline-workflow/README.md) | Accepted | 2026-11-24 |
| 10 | [轻量级 Prompt 变量注入设计](10-prompt-template-variables/README.md) | Draft（已落地） | 2026-11-24 |
| 11 | [TS 任务通用 MCP 工具调用设计](11-ts-mcp-client/README.md) | Draft（已落地） | 2026-11-25 |
| 12 | [Web 路由标准化（`react-router` 迁移）](12-web-routing-standardization/README.md) | Accepted | 2026-11-25 |
| 13 | [TypeScript Pipeline SDK 与强类型节点数据契约](13-typed-ts-pipeline-sdk/README.md) | Accepted | 2026-11-26 |
| 14 | [OpenTelemetry 链路追踪](14-opentelemetry-tracing/README.md) | Superseded（见 27） | 2026-11-27 |
| 15 | [项目级 HTTP Hooks](15-project-hooks/README.md) | Accepted | 2026-11-27 |
| 16 | [统一项目上下文与 Agent 工具](16-project-context-and-tools/README.md) | Accepted | 2026-11-27 |
| 17 | [收薄 Gateway 路由与拆分入站编排](17-gateway-application-services/README.md) | Accepted | 2026-11-27 |
| 18 | [拆分 ProjectRuntime](18-project-runtime-split/README.md) | Accepted | 2026-11-28 |
| 19 | [领域事件总线与 Listeners](19-event-bus-and-listeners/README.md) | Accepted | 2026-11-28 |
| 20 | [Pipeline 的结束与收尾（finish 与 cleanups）](20-pipeline-finish-and-cleanups/README.md) | Accepted | 2026-12-01 |
| 21 | [Pipeline 人工停靠建模与结构化问询（`approval` / `input`）](21-pipeline-human-wait/README.md) | Accepted | 2026-12-01 |
| 22 | [Web Studio 移动端优先重构与前端规范化](22-web-ui-system/README.md) | Implemented | 2026-12-02 |
| 23 | [Agent 扩展（Extensions）与结构化回合输入](23-agent-extensions/README.md) | Implemented | 2026-12-04 |
| 24 | [后端源码分层目录与统一 SDK 入口](24-source-layout/README.md) | Implemented | 2026-12-04 |
| 25 | [项目记忆（Project Memory）](25-project-memory/README.md) | Implemented | 2026-12-04 |
| 26 | [服务包化与 TS 配置](26-sdk-package/README.md) | Implemented | 2026-12-05 |
| 27 | [后端原生可追踪](27-native-telemetry/README.md) | Implemented | 2026-12-05 |

返回 [文档首页](../README.md)。
