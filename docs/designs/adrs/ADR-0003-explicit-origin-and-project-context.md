# ADR-0003: 用显式 Origin 与对象展开式 ProjectContext 统一项目能力归属

| 字段 | 值 |
| --- | --- |
| **Status** | `Accepted` |
| **Date** | `2026-12-02` |
| **Base Commit** | `31dcfdd66a8c2cd0d65179e55970d3eaf9b6e3ec` |
| **Related** | [Design 16](../16-project-context-and-tools/README.md) · [Project、Context、模块加载与工具系统](../../architecture/project-and-context.md) · [ProjectContext 与工具参考](../../references/project-context-and-tools.md) |

## 1. 背景

早期只有对话会话能发通知、写产物或调工具，后来陆续加入了定时任务、流水线代码节点、流水线收尾清理、HTTP Hook 和事件监听器。这些执行场景没有对应的 Agent 会话，如果为了复用既有通知/产物接口而伪造一个假的 `sessionId`，会导致审计记录失真、日志和链路追踪无法区分真正来源。同时，如果用类继承实现各类上下文，用户代码解构 `const { notify, logger } = ctx` 时容易丢失 `this` 绑定。

## 2. 决策

**引入 6 种判别式 `Origin`（`session`、`task`、`pipeline`、`pipeline_cleanup`、`hook`、`listener`），统一由 `ProjectRuntime.createContext(origin, options)` 构造纯对象字面量形式的 `ProjectContext`；各类特化上下文（`TaskContext`、`NodeContext`、`CleanupContext`、`ToolContext`、`HookContext`、`ListenerContext`）全部通过对象展开（`{ ...scoped.context, ... }`）扩展，禁止类继承，也禁止伪造 `sessionId`。**

## 3. 备选方案

1. **显式 `Origin` + 纯对象展开（采纳）**：所有通知、产物、日志、OTel span 和流水线 `createdBy` 都有准确归属；纯函数闭包天然支持解构赋值；缺失依赖在构造期直接报错而非静默降级。
2. **基类继承 `BaseContext` + 可选 `sessionId`（放弃）**：解构方法会触发 `this` 丢失 bug，且没有 `sessionId` 时很容易退化成“无归属”或塞入魔法字符串。

## 4. 影响与约束

- **收益**：新增任意项目扩展类型时只需新增一种 `Origin` 分支并在对象上扩展专属字段，全部基础能力（通知、产物、MCP、会话、流水线、事件、渲染、取消信号）开箱即用。
- **代价**：数据库审计表（如 `artifacts`、`notification_deliveries`、`tool_executions`）需存 `(origin_kind, origin_id)` 二元组而非单一外键。
- **后续约束**：`ProjectRuntime.createContext` 是唯一上下文工厂；所有能力方法调用前必须检查 `signal.throwIfAborted()`，并在作用域结束时调用 `scoped.dispose()` 释放 MCP 连接。
