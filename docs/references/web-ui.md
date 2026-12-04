# Web Studio 前端约定参考

| 字段 | 值 |
| --- | --- |
| **状态** | `Stable` |
| **对应源码** | `web/src/styles/`, `web/src/ui/`, `web/src/queries/`, `web/src/live/`, `web/src/app/` |
| **最后更新** | `2026-12-02` |

> 本文是在 `web/` 里写代码时的速查表，包括目录分工、数据取用方式、样式 token、组件清单，以及哪些规则由测试强制执行。设计背景见 [Design 22](../designs/22-web-ui-system/README.md)。如果本文和源码不一致，以源码为准，并同步更新本文。

## 1. 目录与职责

| 目录 | 放什么 | 约定 |
| --- | --- | --- |
| `app/` | 入口、providers、路由表、项目外壳（手机端 TabBar、桌面端 Rail 与顶栏）、项目切换 | 路由的 `handle` 有两个字段：`tab`（属于哪个 tab）和 `depth`（`root` 页显示 TabBar，`detail` 页显示返回键） |
| `ui/` | 通用组件与 `status.ts`（业务状态到色调和文案的映射） | 不引用业务代码 |
| `layouts/` | `Page`、`PageHeader`、`PageBody`、`ListDetailLayout`、`ResponsivePanel` | 断点切换尽量收在这里 |
| `api/` | `schema.gen.ts`（生成）、`client.ts`（`openapi-fetch`）、`types.ts`（类型别名）、`events.ts`（手写的事件 payload）、`sse.ts` | 不手写 REST 类型 |
| `queries/` | 按领域划分的 query options、hook 和 mutation | 组件只通过这里取数和写数 |
| `live/` | `projectEvents.ts`（项目事件流）、`session/`（会话流 store 与 reducer）、`status.ts`（连接状态） | 订阅放在组件之外 |
| `features/` | 各页面及其专用组件 | feature 之间可以互相引用 |
| `lib/` | `cn`、格式化、存储、主题、`useBreakpoint`、`useStickToBottom`、`useInView`、`useNow` | 不引用业务代码 |
| `styles/` | `tokens.css`、`base.css`、`animations.css`、`vendor.css` | 颜色、字号、动画只在这里定义 |

路径别名 `@/` 指向 `web/src/`。

## 2. 数据

### 2.1 契约

后端改了 `src/interfaces/gateway/contracts/` 之后，按顺序重新生成：

```bash
bun run generate:openapi          # 仓库根目录：生成 web/openapi.json
cd web && bun run generate:api    # 生成 web/src/api/schema.gen.ts
```

这两个文件如果过期，后端测试（`tests/openapi-document.test.ts`）和前端测试（`src/api/schema.test.ts`）都会失败。

### 2.2 服务端状态

- 每个领域一个 `queries/<domain>.ts`，用 `queryOptions` 把 query key 和请求函数绑在一起。所有 key 统一在 `queries/keys.ts` 中定义。
- 请求统一写成 `unwrap(api.GET("/api/v1/…", { params }))`。遇到非 2xx 响应，`unwrap` 会抛出 `ApiError`。
- 失败统一弹 toast：标题通过 `meta.errorTitle` 声明。mutation 的成功提示用 `meta.successMessage` 声明。组件里不要再写监听错误的 effect。
- mutation 成功后，把接口返回的实体直接写回缓存，再 invalidate 相关列表。pipeline 的人工操作都走 `useRunAction(runId)`。
- 轮询只在项目事件流断开时进行：`refetchInterval: pollWhenOffline(ms)`。run 详情的轮询规则见 `runDetailPollInterval`。

### 2.3 实时数据

| 流 | 地址 | 谁订阅 | 写到哪里 |
| --- | --- | --- | --- |
| 项目事件流 | `GET /api/v1/projects/{projectId}/events` | `ProjectLayout` 中的 `useProjectEvents`，每个项目只有一条连接 | 按事件类型 patch 或 invalidate React Query 缓存，对应关系见 `applyProjectEvents` |
| 会话流 | `GET /api/v1/sessions/{sessionId}/events?after=` | `SessionStreams` store，按会话引用计数 | store 自己的 state：`messages`、`events`、`running`、`pendingApprovals` |

- 会话流的状态只能通过以下 hook 读取：`useSessionMessages`、`useSessionEvents`、`useSessionRunning`、`useSessionApprovals`、`useSessionPhase`。
- reducer `reduceEvents` 是纯函数，不修改传入的数据；没有变化的消息保持原来的对象引用，所以不会重新渲染。
- 两条流在页面隐藏超过 30 秒时都会断开，重新可见时重连并补拉数据。

### 2.4 组件状态

- 派生值在渲染时直接计算；需要重置时用 `key` 重新挂载组件。`useEffect` 只用于和外部系统同步。
- 手机端 Drawer 的开关通过 `usePanel(name)` 放进 URL（`?panel=`），返回键可以关闭它。Run 页选中哪个节点用 `?node=<nodeRunId|overview>` 表示。
- 本地存储统一用 `lib/storage.ts`，key 会自动加上 `ao:` 前缀。
- React Compiler 已开启，不需要手写 `useMemo` 和 `useCallback`。

## 3. 样式 token

Tailwind 的默认调色板和字号已经清空，只有下面这些类名有效。颜色来自 Radix Colors 的 `slate`、`indigo`、`amber`、`green`、`red`。

| 类别 | 类名 |
| --- | --- |
| 背景 | `bg-canvas`、`bg-surface`、`bg-surface-hover`、`bg-surface-active`、`bg-muted`、`bg-overlay` |
| 边框 | `border-border-subtle`、`border-border`、`border-border-strong` |
| 文字 | `text-fg`、`text-fg-muted`、`text-fg-faint` |
| 强调色 | `bg-accent`、`hover:bg-accent-hover`、`text-on-accent`、`ring-focus` |
| 色调 | `{accent,success,warning,danger,neutral}-{soft,line,solid,text}`，例如 `bg-warning-soft text-warning-text` |
| 字号（手机 → 桌面） | `text-caption` 12/12、`text-small` 14/13、`text-body` 16/14、`text-title` 18/16、`text-heading` 22/20、`text-display` 28/24 |
| 控件高度 | `h-control`（44px，桌面端 32px）、`h-control-sm`（36px，桌面端 28px） |
| 圆角 | `rounded-sm` 6、`rounded-md` 8、`rounded-lg` 12、`rounded-xl` 16 |
| 动画 | `animate-fade-in`、`animate-zoom-in`、`animate-slide-up`、`animate-page-in`、`shimmer-text`；motion 预设见 `lib/motion.ts` |
| 工具类 | `pt-safe`、`pb-safe`（安全区）、`hover-reveal`（只在有 hover 能力的设备上悬停时显示）、`offscreen-skip`（跳过屏幕外内容的渲染） |

`foreground`、`muted-foreground`、`background`、`primary`、`sidebar` 这几个颜色名只供 streamdown 使用，业务代码不要用。

断点：`lg`（64rem）是结构断点，决定外壳布局、多栏和桌面密度；`md` 一般只用于调整 grid 列数。JS 里用 `useIsDesktop()` 判断，它查询的是等价的 `(min-width: 1024px)`。

## 4. 组件

| 组件 | 用途 |
| --- | --- |
| `Button`、`IconButton` | 按钮。`IconButton` 必须传 `label` |
| `Input`、`Textarea`、`Select`（原生）、`Checkbox`、`Switch`、`Field` | 表单 |
| `Badge`、`StatusBadge`、`StatusDot`、`status.ts` | 状态展示的唯一入口 |
| `Card`、`CardHeader`、`SectionLabel`、`ListGroup`、`ListRow`、`KeyValue`、`EmptyState`、`Loading`、`Spinner` | 展示 |
| `Dialog`（手机端为底部弹出）、`Drawer`（vaul）、`DropdownMenu`、`Tooltip`、`confirm()` | 弹层。只有 `ui/` 可以创建遮罩 |
| `Tabs`、`TabPanel`、`SegmentedControl` | 切换 |
| `Markdown`、`CodeBlock`、`Mermaid`、`ZoomableCanvas`、`LogView`、`Chart`、`CopyButton`、`Time` | 内容 |

## 5. 强制执行的规则

| 规则 | 由谁检查 |
| --- | --- |
| 任意字号（`text-[12px]`） | `src/conventions.test.ts` |
| 任意颜色（`bg-[#…]`、`text-[var(--…)]`） | `src/conventions.test.ts`（`styles/` 除外） |
| 在 `ui/` 之外手写 `fixed inset-0` 遮罩 | `src/conventions.test.ts` |
| 默认调色板和字号 | `tokens.css` 已清空，这类类名不会生成样式 |
| Hooks 规则与依赖数组 | Biome（`web/biome.json`） |
| `tokens.css` 新增的字号、间距 token 没有在 `lib/cn.ts` 中登记（否则 `cn()` 会把 `text-body` 当成文字颜色，和 `text-fg` 互相覆盖） | `src/lib/cn.test.ts` |
| 生成的 API 类型过期 | `src/api/schema.test.ts` |

## 6. 相关文档

- 设计与取舍：[Design 22](../designs/22-web-ui-system/README.md)
- 事件类型：[Listeners](listeners.md)
