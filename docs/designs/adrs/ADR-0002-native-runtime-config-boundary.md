# ADR-0002: 运行时读取原生配置，项目级仅覆写最小字段集

| 字段 | 值 |
| --- | --- |
| **Status** | `Accepted` |
| **Date** | `2026-12-02` |
| **Base Commit** | `31dcfdd66a8c2cd0d65179e55970d3eaf9b6e3ec` |
| **Related** | [Design 05](../05-native-runtime-config-and-single-repo-workspace/README.md) · [Session 与 Agent Runtime](../../architecture/session-and-runtime.md) · [运行时与项目配置](../../references/runtime-setup.md) |

## 1. 背景

编排器同时接入 Codex、Claude Code、Pi、Antigravity（`agy`）等多种编码 Agent 运行时。各家运行时的登录态、模型 Provider 配置、默认权限策略、全局 MCP 和本地 hooks 格式完全不同且频繁演进。如果编排器试图在自己的 `config.yaml` / `project.yaml` 中重新建模并托管这些配置，每次上游 CLI 更新都会引发大量适配与凭据同步问题。

## 2. 决策

**各 Agent 运行时直接读取自己的原生配置目录（`~/.codex`、`~/.claude`、`~/.pi/agent`、`~/.gemini/antigravity-cli`）；项目配置 `project.yaml` 仅允许覆写 `type`、`model`、`reasoningEffort`、`mcpServers`（以及 `.skills/`）。**

## 3. 备选方案

1. **原生配置优先 + 最小项目覆写（采纳）**：用户在终端里配好 CLI 就能直接被编排器复用，零重复配置，厂商特有能力无需在编排器层重复造轮子。
2. **由编排器统一托管所有 Provider API Key 与运行时配置（放弃）**：维护成本高，难以跟上 OAuth 登录、订阅鉴权与各厂商权限模型的演进，且会在编排器配置里堆积大量敏感密钥。

## 4. 影响与约束

- **收益**：新接入一个运行时只需做协议适配与少量参数覆写，极大降低维护负担；各厂商 quirks 严格收敛在对应适配器内部。
- **代价**：部署或容器化运行时，必须以持有原生凭据目录与 SSH 密钥的同一系统用户启动服务，否则会话会静默失去认证。
- **后续约束**：禁止在 `config.yaml` 或 `project.yaml` 中新增针对单一运行时的登录态、Provider 列表或厂商专属配置项；会话显式切换非项目默认运行时时，不继承项目默认运行时下的 `model` 与 `reasoningEffort`。
