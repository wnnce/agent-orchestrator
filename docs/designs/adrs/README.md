# 架构决策记录（ADR）

本目录记录单个长期生效的架构或技术决策，聚焦背景、结论、备选方案取舍以及后续约束。

## 适用场景

- 确立跨模块的边界或依赖方向。
- 在多个可行方案之间做出反转成本较高的取舍（如存储、协议、配置归属）。
- 修订或推翻既有架构约定。

完整的功能设计方案放在 [设计提案](../README.md)，需要时可从中抽离核心取舍写成 ADR 并互相链接。

## 约定

- **命名**：`ADR-<NNNN>-<kebab-title>.md`（按当前最大编号顺延；并行分支重号不重排）。
- **模板**：[`templates/adr.md`](../../templates/adr.md)。
- **状态**：`Proposed` → `Accepted` → `Deprecated` / `Superseded by ADR-XXXX`。
- **修订方式**：不覆盖历史结论；推翻旧决策时新建 ADR，并将旧文档状态改为 `Superseded by ADR-XXXX`。

## 索引

| 编号 | 决策主题 | 状态 | 日期 |
| --- | --- | --- | --- |
| ADR-0001 | [核心引擎内部协调使用显式回调而非 EventBus](ADR-0001-explicit-callbacks-over-internal-event-bus.md) | Accepted | 2026-12-02 |
| ADR-0002 | [运行时读取原生配置，项目级仅覆写最小字段集](ADR-0002-native-runtime-config-boundary.md) | Accepted | 2026-12-02 |
| ADR-0003 | [用显式 Origin 与对象展开式 ProjectContext 统一项目能力归属](ADR-0003-explicit-origin-and-project-context.md) | Accepted | 2026-12-02 |
| ADR-0004 | [Pipeline 人工停靠采用 `approval` / `input` 二分模型与 6 种固定字段 Schema](ADR-0004-pipeline-human-wait-model.md) | Accepted | 2026-12-02 |

返回 [设计与决策](../README.md) · [文档首页](../../README.md)。
