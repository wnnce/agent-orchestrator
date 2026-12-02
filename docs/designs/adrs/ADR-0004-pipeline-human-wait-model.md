# ADR-0004: Pipeline 人工停靠采用 `approval` / `input` 二分模型与 6 种固定字段 Schema

| 字段 | 值 |
| --- | --- |
| **Status** | `Accepted` |
| **Date** | `2026-12-02` |
| **Base Commit** | `31dcfdd66a8c2cd0d65179e55970d3eaf9b6e3ec` |
| **Related** | [Design 21](../21-pipeline-human-wait/README.md) · [Pipeline](../../architecture/pipeline.md) · [Pipeline SDK 参考](../../references/pipeline-sdk.md) |

## 1. 背景

流水线节点会在多种情况下暂停等待人工介入：人工审批门禁（`gate: "manual"` / `node.human`）、Agent 或代码节点中途向人提问、回合被中断或忘记调流转工具、以及打回次数触发循环熔断。如果所有停靠都混在单一状态和单一 `Approve` 按钮下，用户在节点尚未产出下游 `data` 时误点 `Approve` 会直接报错或跳过未完成工作；而如果按触发来源拆成三种以上互不相干的停靠类型，熔断场景会出现“点 Reject 表示同意打回、点 Respond 表示让 Agent 改判”的语义倒挂。

## 2. 决策

**顶层运行状态统一使用 `waiting_human`，节点级 `humanWait` 严格按“人工需要做什么决定”拆为两类：`approval`（携带 `proposal: next | prev` 及其精确交接 `recordId`）与 `input`（携带结构化表单字段）。结构化表单仅支持 6 种扁平字段类型（`select`、`multi_select`、`text`、`textarea`、`number`、`boolean`），不引入通用 JSON Schema 表单引擎。**

- `approval` 支持 `approve`（执行提案：前进或放行打回）、`revise`（仅 Agent 节点，带意见退回重做/改判）和 `reject`。
- `input` 只支持 `respond`（提交答案交回当前节点继续执行）和 `reject`，明确拒绝 `approve` 与 `revise`（`409 Conflict`）。

## 3. 备选方案

1. **`approval(proposal)` / `input` 二分模型 + 6 种固定字段（采纳）**：四个动作（`approve` / `revise` / `respond` / `reject`）语义正交，循环熔断自然归入 `approval(prev)`，前后端校验与渲染简单可控，且 `proposal.recordId` 消除了事后猜测交接记录的问题。
2. **三态模型（`gate_approval` / `needs_input` / `loop_breaker`）（放弃）**：熔断下动作语义别扭，且前端和状态机都要为熔断维护一套平行分支。
3. **引入完整 JSON Schema 2020-12 动态表单（放弃）**：嵌套对象、`oneOf`、条件联动会大幅增加前后端复杂度，超出人工审批/问询的实际需要。

## 4. 影响与约束

- **收益**：防止在未完成节点上误点 `Approve` 跳过工作；统一支持 manual gate 与循环熔断的 `revise` 退回修改；Agent 与代码节点（`ctx.ask`）共享同一套表单校验与渲染组件。
- **代价**：表单字段保持扁平，不支持嵌套对象数组或复杂条件联动；若未来确实需要富表单，应在评估后再扩展字段类型而非直接引入完整 JSON Schema。
- **后续约束**：所有进入 `waiting_human` 的路径必须写入结构化 `humanWait`；`node.human` 的表单字段属于 `PipelineNodeSnapshot`，变更会影响拓扑版本哈希。
