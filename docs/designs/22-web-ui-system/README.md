# Design 22: Web Studio 移动端优先重构与前端规范化

| 字段 | 值 |
| --- | --- |
| **Status** | `Implemented` |
| **Target Module** | `web/`，以及少量后端改动：`src/gateway/`、`src/events/`、`scripts/` |
| **Base Commit** | `ba1aa3471cb171edf98dc2f1bd37dd23138f5a06` |
| **Created** | `2026-12-02` |
| **Updated** | `2026-12-02` |
| **Related ADRs** | 无 |

这次整体重写 Web Studio（`web/`），覆盖两层。

**数据层**
- 前端的类型和请求客户端从后端的 OpenAPI 契约生成，不再手写。
- 服务端状态只由 React Query 管理，每种数据只有一个来源。
- 实时数据统一成两种流：
  - 每个项目一条事件流，负责实体的状态变化；
  - 每个会话一条 token 流，由一个 React 之外的 store 管理。
- 组件不再自己订阅、自己同步缓存。

**界面层**
- 移动端优先。
- 一套 token（颜色来自 Radix Colors 的 12 阶色板，"中性灰 + 单一强调色"）。
- 一个 `ui/` 组件库，界面文案统一用英文。

只有乱象的源头（随手写颜色和字号、各写一套弹层）由工具拦截，其余规范靠约定，不为规则本身增加样板代码。这是一次不保留旧代码的重写：新架构搭好以后按 feature 逐个迁移，最后删除旧目录。

## 1. 背景与思路

### 1.1 界面层现状

以下数字统计自 `web/src`，基线是 Base Commit。

| 方面 | 现状 |
| --- | --- |
| 组件复用 | `common/Button` 和 `Badge` 各只有 1 处引用，`Card` 没有引用。全项目手写了 100 多个 `<button>`、21 个 `<input>`、8 个 `<textarea>`、3 个 `<select>`。`Header.tsx` 和 `Sidebar.tsx`（共 514 行）已经没有任何引用 |
| 样式 token | 有 CSS 变量，但没接入 Tailwind，className 中出现了 2294 次 `[var(--…)]`。字号 token 没人用，实际用的是 `text-[11px]`（159 处）、`[10px]`（116 处）、`[10.5px]`（72 处）、`[11.5px]`、`[9.5px]` 等 9 种写法。调色板色直接写了约 400 处，绕过了主题 |
| 状态色 | 亮色主题下 success 和 info 是同一个蓝色，暗色主题下 success 变成荧光绿。每个页面各写一份状态到颜色的映射 |
| 动画 | `motion`、自定义 keyframes、不起作用的 `animate-in` 三套并存。每次切换路由都要先等 exit 动画 |
| 弹层 | 5 种实现，遮罩、Esc 关闭、焦点锁定、滚动锁定的处理各不相同 |
| 响应式 | 45 个 tsx 文件里只有 44 处断点前缀。外壳是 `h-screen w-screen`，Inspector 固定 360px，Sessions 看板是 `min-w-[1050px]`。有 9 处操作只在 hover 时显示，`select-none` 出现了 61 次 |
| 代码组织 | 有 5 个文件在 880–1200 行之间，`ProjectInfoView` 是一个 1100 行的函数 |
| 文案 | 中英混排，例如导航写 `Project Overview (项目信息)` |

### 1.2 数据层现状

下表按编号列出问题，第 3.2 节的方案会按编号逐条对应。

**契约与请求**

| 编号 | 问题 | 位置 |
| --- | --- | --- |
| D1 | `types/index.ts` 有 836 行手写类型，后端改契约（例如 `humanWait`）时只能靠人工逐个对字段 | `types/index.ts` |
| D2 | 因为类型不可信，响应处理到处写防御代码，比如 `data.x ?? []`、`Boolean(data.hasMore)`、`typeof v === "number" ? v : null` | `api/*.ts` |
| D3 | 事件 payload 直接当成 `Record<string, any>` 使用 | `messageParser.ts` |
| D4 | "从错误对象取 message"这段写法重复了约 10 处，toast 文案中英混杂，还夹着 `console.error` | 各个 View 和 Modal |
| D5 | 前端不处理 runtime 的审批请求。codex、claude、acp 都会发 `approval.requested`，后端也有 `POST /sessions/{id}/approvals`，但界面上既不显示也不能回复，agent 会一直卡在那里 | `messageParser.ts`、`api/sessions.ts` |

**服务端状态**

| 编号 | 问题 | 位置 |
| --- | --- | --- |
| D6 | 15 个组件文件里直接写 `useQuery` 和 `useMutation`，query key 随手拼 | 各组件 |
| D7 | 会话状态有 4 个来源：列表缓存、详情缓存、`liveStatusOverride`，以及 `setSessions` 手工修改的那一份 | SessionConversation、SessionBoard、StudioContext |
| D8 | 同一个操作写了两份 mutation（respond 在 `PipelineRunView` 和 `PipelineActionModals` 里各一个）。接口返回了更新后的实体，却不直接写进缓存，而是把相关查询全部 invalidate | pipeline 组件 |
| D9 | 用 effect 监听 `query.error` 再弹 toast | Tasks、Pipelines、SessionBoard、TaskExecutionDetail |
| D10 | 全局 `staleTime` 15s，并关闭了窗口聚焦时的重新请求。手机切回 app 后看到的是旧数据 | `queries/client.ts` |
| D11 | 无限列表配合 SSE 的 invalidate，每来一个事件就把已加载的所有页重拉一遍 | PipelinesView |
| D12 | Sessions 看板不是实时的：后端没有会话状态的事件，看板只在数据过期后重新导航时才更新 | SessionBoard |
| D13 | Overview 同时用 15s 轮询和 SSE 刷新 | ProjectInfoView |
| D14 | TS 节点日志一次性拉 500 条、不分页；是否重拉靠 effect 拼字符串比较 | PipelineTsNodePanel |

**实时流**

| 编号 | 问题 | 位置 |
| --- | --- | --- |
| D15 | 会话流用 9 个 `useRef`、11 个 `useState`、3 个 `useEffect`，把订阅、节流、去重、临时覆盖、回写缓存全部揉在一个组件里 | `SessionConversation.tsx:115-370` |
| D16 | 每个 token 都会执行 `setEvents([...events, evt])`：每次复制整个数组，再整页重渲染一次。嵌入 Run 页时，还会通过回调让整个 Run 页也重渲染 | 同上 |
| D17 | 消息 reducer 是原地修改的：`target.content += delta` 直接改了新旧 state 共用的 part 对象，memo 无法正确工作 | `messageParser.ts` |
| D18 | 回放历史和处理实时事件是两套逻辑（`reconstructMessagesFromEvents` 与 `handleEvent`），处理的事件范围也不一致 | 同上 |
| D19 | 同一条 pipeline 事件流在三处订阅，写法各不相同，每处各开一条连接 | Pipelines、ProjectInfo、pipelineRunSync |
| D20 | 连接没有统一管理：页面隐藏时不暂停；HTTP/1.1 下同一个源最多只能有 6 个并发连接，多开几个标签页就可能把普通请求卡住；手机从后台切回来时，也没有统一补拉数据 | 全局 |

**组件状态**

| 编号 | 问题 | 位置 |
| --- | --- | --- |
| D21 | 数据流倒挂：子组件通过 `onInspectorDataChange` 把内部状态推给父组件，父组件再转交给 Sidebar | SessionConversation → PipelineRunView |
| D22 | 同一个 Inspector 界面有 3 份实现：`Inspector.tsx`、`PipelineRunSidebar` 的事件和产物 tab、`SessionConversation` 嵌入模式的 tab | 三处 |
| D23 | 用 effect 同步状态：Run 页"跟随活动节点"靠 effect 配合 prevRef，表单靠 `JSON.stringify(fields)` 判断是否重置，创建会话表单靠 effect 套用默认 runtime，id 变化时用 effect 重置一批 state | PipelineRunView、DynamicInputForm、SessionBoard 等 |
| D24 | 手写点击外部关闭和 Esc 监听 | PipelinesView、StudioHeader、两个 Modal |
| D25 | 主题有两套：`ThemeContext` 支持 dark、light、cyber，但不能跟随系统；`hooks/useTheme` 能跟随系统，但是死代码。主题在 effect 里才应用，首屏会闪一下 | context、hooks |
| D26 | localStorage 的 key 命名不统一，也没有统一的异常处理 | 多处 |
| D27 | 拆掉 `StudioContext` 之前，项目、会话列表和 Inspector 开关混放在一个 Context 里 | `StudioContext.tsx` |

**性能**

| 编号 | 问题 |
| --- | --- |
| D28 | 没有任何 memo，每条消息都会反复解析 Markdown；Inspector 每次渲染都要把全部事件过滤一遍 |
| D29 | 每次 messages 变化都会执行一次自动滚动，滚动事件的节流是手写的 |
| D30 | 没有路由级拆包，只有 ECharts 做了懒加载 |

值得保留的部分：
- `pipelineRunSync.ts`：纯函数、有测试、批量刷新的逻辑是对的。
- `useNow`：已经是 `useSyncExternalStore` 写法，页面隐藏时会暂停。
- `dynamicInputFormState.ts`：表单状态是纯函数。
- `queryClient` 的重试策略：4xx 不重试。

### 1.3 根因

1. **规范的写法反而更难写。** token 没接入 Tailwind，组件没有 `cn` 和 variant 机制，手写比用组件更省事。
2. **数据没有模型。** 契约靠手抄；服务端状态、实时流、界面状态三种数据混在一起，没有约定各自归谁管，于是每个组件都按自己的方式拼凑。
3. **状态被锁在组件实例里。** 会话流只存在于 `SessionConversation` 内部，其他组件想用，只能靠回调往外导，或者再实现一遍。
4. **布局从桌面三栏出发。** 小屏只能靠打补丁。

### 1.4 思路

- **数据先于界面。** 先定好契约生成、query 模块和实时流模块，页面只是消费它们。否则换完皮，旧的状态逻辑还会被原样搬进新目录。
- **每种数据只归一个地方管。** 服务端状态归 React Query，实时流归 `live/`，界面状态归组件。
- **让规范写法最省事，只卡死乱象的源头。**
- **移动端是默认形态。** `lg:` 才是桌面端。
- **抽象按需提取。**

## 2. 目标与非目标

**目标**
- **数据层**
  - 前端的 REST 类型和请求客户端从后端 OpenAPI 生成；后端改了契约却没同步，CI 会失败。
  - 每个实体只有一个数据来源。
  - 实时数据统一走"每个项目一条事件流 + 当前会话一条 token 流"，每个标签页最多两条 SSE 连接。
  - 会话流的 reducer 是纯函数、不可变，回放历史和处理实时事件共用这一个 reducer。
  - 流式输出时，只有正在变化的那条消息会重新渲染。
  - Sessions 看板、Pipelines 看板、Overview 都是实时的。
  - 手机从后台切回来时，数据会自动补齐。
  - 处理 runtime 的审批请求：在对话中显示审批卡片，可以批准或拒绝。
- **界面层**
  - 所有页面在 390px 宽的手机上完整可用。
  - 桌面端（≥1024px）保留多栏、可拖动面板、看板等高效布局。
  - 颜色和字号只从 token 取值，弹层只有一种实现，状态映射只有一份。
  - 文案统一为英文，亮色和暗色主题都完整可用。
- **工程**
  - web 的 TypeScript、Biome、Prettier 配置独立于后端。

**非目标**
- Web 认证暂不处理。现在的前端不发送 token，只能在后端没开鉴权（未配置 `apiToken` 或开启了 `allowUnauthenticated`）时使用，这个限制保持不变。
- steer 和 compact 的界面以后再做。
- 不做 i18n 和 PWA。
- 后端的 canonical events（会话流里的事件）暂不补 zod schema，前端先手写所用事件的 payload 类型。
- Sessions 列表暂不分页；Pipelines 看板的搜索仍然只在已加载的 run 里过滤。
- 不追求规则全覆盖。依赖方向、原生控件、取数位置等都只作为约定。

## 3. 设计方案

### 3.1 目录与分层

```text
web/
  openapi.json        后端导出的契约（生成后提交）
  src/
    app/              入口、providers、router、AppShell（TopBar / TabBar / Rail）
    ui/               通用组件，不含业务逻辑，也不知道 API
    layouts/          Page、ListDetailLayout、ResponsivePanel、SplitPane
    api/              schema.gen.ts（生成）、client.ts（openapi-fetch）、events.ts（手写的事件类型）
    queries/          按领域划分：projects、sessions、pipelines、tasks、jobs、runtimes
    live/             projectEvents.ts（项目事件流）、session/（会话流 store 与 reducer）
    features/         project、sessions、pipelines、tasks、jobs 的页面和组件
    lib/              cn、errorMessage、storage、formatters、motion、useBreakpoint、useStickToBottom
    styles/           tokens.css · base.css · animations.css · vendor.css
```

约定（不做自动检查）：

- **`ui/` 和 `lib/` 不引用业务代码。** feature 之间可以互相引用，例如 Pipeline Run 页直接使用 sessions 的 `ChatThread` 和 `SessionInspector`。
- **组件只通过 `queries/` 和 `live/` 导出的 hook 取数**，不直接调用 api client，也不内联 `useQuery`。
- **只保留两个 Context**：`ThemeProvider` 和 `QueryClientProvider`。拆掉 `StudioContext`（D27）。确认框改为 `useConfirm()`。
- **feature 目录按规模组织。** 小的直接平铺，文件多了再拆 `components/` 子目录。
- **统一用 `@/` 别名**。组件文件用 PascalCase，hook 和工具函数用 camelCase，页面组件叫 `XxxPage.tsx`。

### 3.2 数据层

三种数据，各有唯一的归属：

| 数据 | 归属 | 例子 |
| --- | --- | --- |
| 服务端状态 | React Query，由 `queries/<domain>.ts` 导出 | 会话列表与详情、run 详情、任务执行、overview |
| 实时流 | `live/`：订阅放在组件之外，按 key 引用计数，事件写进 React Query 缓存或会话 store | 项目事件流、会话 token 流 |
| 界面状态 | 组件 state；移动端 Drawer 的开关放进 URL | 选中的 tab、表单草稿、筛选条件 |

#### 3.2.1 契约与请求（D1–D4）

```mermaid
flowchart LR
  C["src/gateway/contracts/*.ts<br/>createRoute"] -->|"bun run generate:openapi"| J["web/openapi.json"]
  J -->|"bun run generate:api<br/>(openapi-typescript)"| S["web/src/api/schema.gen.ts"]
  S --> F["api/client.ts<br/>(openapi-fetch)"]
  F --> Q["queries/*.ts"]
```

- **后端导出契约。**
  - 新增脚本 `scripts/generate-openapi.ts`：把 contracts 中所有的 `createRoute` 注册到一个空的 OpenAPI registry，导出 `web/openapi.json`。不需要启动服务，也不需要任何运行时依赖。
  - 后端的 `bun run check` 会重新生成一次并比对，文件不是最新就失败。
  - 这样后端改了契约却忘了重新导出，后端 CI 就会拦住。
- **前端生成类型。**
  - `web` 新增 `generate:api` 脚本，用 `openapi-typescript` 生成 `src/api/schema.gen.ts`，并提交到仓库。
  - `web` 的 `check` 也会重新生成并比对。
  - 业务代码用的类型从生成结果里取别名，例如 `type PipelineRunDetail = components["schemas"]["PipelineRunDetail"]`。
- **请求客户端。**
  - `api/client.ts` 用 `openapi-fetch` 创建一个带类型的客户端。路径、参数、请求体、响应都由契约推导。
  - 中间件统一处理两件事：非 2xx 响应转成 `ApiError`；返回的 `data` 确定存在。
  - query 模块直接调用这个客户端，手写的 `api/*.ts` 请求函数和 `types/index.ts` 全部删除。
  - 响应不再写 `?? []` 这类防御代码（D2）。
- **事件 payload**：契约里是 `z.unknown()`，生成不出类型。前端在 `api/events.ts` 手写实际用到的那部分事件类型，按 `type` 区分（D3）。
- **错误信息**：只有 `lib/errorMessage(err)` 这一个实现（D4）。

#### 3.2.2 Query 模块（D6–D11、D13、D14）

每个领域一个 `queries/<domain>.ts`。query key 和请求函数用 `queryOptions` 绑在一起，作为 query 的唯一定义；组件使用由它派生的 hook：

```ts
export const pipelineQueries = {
  runs: (projectId: string, pipelineId: string, version: number) => infiniteQueryOptions({...}),
  run: (runId: string) => queryOptions({...}),
  runActions: (runId: string) => queryOptions({...}),
};
export function usePipelineRun(runId: string) { return useQuery(pipelineQueries.run(runId)); }
export function useApproveRun() { return useMutation({...}); }
```

规则：

- **key 只在 query 模块里定义**（D6）。invalidate 时也只引用 `pipelineQueries.run(id).queryKey` 这样的派生值。
- **每个实体一个来源**（D7）。
  - 会话的状态和标题只存在 React Query 的会话列表缓存和详情缓存中，由项目事件流（第 3.2.3 节）更新。
  - 删除 `liveStatusOverride`、`setSessions` 和 `StudioContext.sessions`。
- **mutation 自己维护缓存**（D8）。
  - 每种操作只有一个 mutation hook。
  - 接口返回了实体的，在 `onSuccess` 里用 `setQueryData` 直接写回详情缓存，再 invalidate 相关列表。
  - pipeline 的人工操作（approve、respond、revise、reject、retry、finish、cancel）收敛成一个 `useRunAction()`。
  - 操作人统一用常量 `STUDIO_ACTOR_ID`。
- **统一的错误和成功提示**（D9）。
  - `QueryCache` 和 `MutationCache` 的 `onError` 统一弹 toast，标题从 `meta.errorTitle` 取。
  - mutation 的成功提示通过 `meta.successMessage` 声明。
  - 组件里不再出现监听错误的 effect。
- **刷新策略适配移动端**（D10、D13）。
  - 全局打开 `refetchOnWindowFocus` 和 `refetchOnReconnect`。React Query 的"聚焦"判断依据就是 `visibilitychange`，所以手机切回前台也会触发。
  - 只有项目事件流断开时才轮询：`refetchInterval` 读取连接状态，连接正常时返回 `false`。现在 `pipelineRunDetailPollInterval` 中针对特殊状态的规则保留。
- **无限列表**（D11）。
  - 项目事件流里的 `pipeline.run.changed` 带有 run 的完整视图。已在列表中的 run，用 `setQueriesData` 原地更新字段，不再重拉。
  - 新建的 run 不在任何一页里，所以对列表执行一次 invalidate。
- **日志分页**（D14）。TS 节点日志和任务执行日志用同一种写法：`useInfiniteQuery` 按 `afterSeq` 往后翻页。节点有新进展时，由项目事件流 invalidate，不再用 effect 比较签名。
- **翻页和切换筛选时**用 `placeholderData: keepPreviousData`，避免列表闪烁。

#### 3.2.3 项目事件流（D12、D19、D20）

后端把 `GET /projects/{projectId}/pipeline-events` 改为 **`GET /projects/{projectId}/events`**（详见第 3.9 节）。它推送这个项目的全部内置领域事件，并新增 `session.changed` 状态事件，覆盖会话状态的每一次变化。

前端只有一个 `live/projectEvents.ts`：

- `useProjectEvents(projectId)` 只在 `ProjectLayout` 里挂载一次，每个标签页每个项目只开一条连接。页面自己不再订阅（D19）。
- 收到的事件按下表更新缓存。同一个 subject 的状态事件在 250ms 内合并处理，沿用现在 `pipelineRunSync` 的做法。

| 事件 | 缓存更新 |
| --- | --- |
| `session.created` / `session.changed` / `session.ended` | 用 `setQueryData` 更新会话列表里对应的条目和会话详情；新建的会话插入列表（D12） |
| `turn.finished` | invalidate 会话详情（用量）、产物、定时任务 |
| `pipeline.run.changed` | 原地更新 run 列表；run 详情如果已加载就 invalidate；invalidate pipelines 汇总和 overview |
| `pipeline.node.finished`、`pipeline.cleanup.failed` | invalidate run 详情、操作记录、节点日志 |
| `task.execution.finished` | invalidate 该任务的执行列表和 overview |

- **连接状态**通过 `useProjectEventsStatus()` 暴露，第 3.2.2 节的轮询策略据此判断要不要轮询。
- **页面可见性**（D20）。
  - 页面隐藏超过 30 秒就断开连接。
  - 重新可见时重连，同时 invalidate 当前处于活动状态的查询，补齐断开期间的数据。
  - `useNow` 已经是这样处理的。
- **重连**保持现有的退避重连；连上时触发一次补拉。

#### 3.2.4 会话流 store（D5、D15–D18、D21、D22）

会话的 token 流频率很高，不适合写进 React Query 缓存：每次 `setQueryData` 都会通知所有观察者。所以它放在一个 React 之外的 store 里，`useNow` 已经验证过这种模式。

```mermaid
flowchart LR
  H["GET /sessions/{id}/events<br/>历史快照"] --> R
  E["SSE /sessions/{id}/events?after=seq"] --> B["事件队列<br/>(按 sequence 去重)"] -->|"requestAnimationFrame"| R["sessionReducer<br/>(纯函数)"]
  R --> S["SessionStreamState"]
  S --> U1["ChatThread<br/>useSessionMessages"]
  S --> U2["SessionInspector<br/>useSessionEvents"]
  S --> U3["ApprovalCard<br/>useSessionApprovals"]
```

- **状态**

  ```ts
  interface SessionStreamState {
    phase: "loading" | "live" | "ended" | "error";
    lastSequence: number;
    events: RuntimeEvent[];
    messages: ChatMessage[];
    turn: { running: boolean; turnId?: string };
    pendingApprovals: ApprovalRequest[];
  }
  ```

- **reducer**（D17、D18）
  - `sessionReducer(state, event): state` 是纯函数，不修改传入的 state。
  - 一个 delta 只替换最后一条消息和它被改动的那个 part，之前的消息对象保持原引用。
  - 回放历史就是 `history.reduce(sessionReducer, initial)`，和处理实时事件走同一条代码路径。
  - `reconstructMessagesFromEvents` 和 `applyEventToAssistantMessage` 合并进这个 reducer。
  - 用户消息来自 `turn.queued` 事件，发送时不再在本地乐观插入，所以不会出现两个来源。
- **生命周期**
  - `acquire(sessionId)` 和 `release(sessionId)` 做引用计数。
  - 第一个订阅者到来时：先拉取历史快照、回放，再从最大序号开始连接 SSE。
  - 最后一个订阅者离开后断开连接，state 保留在一个容量为 5 的 LRU 里。再次进入时，用 `after=lastSequence` 接着连，不用重新回放。
  - 页面隐藏和重连的策略与项目事件流一致。
- **批量合并**（D16）
  - 事件先按 sequence 去重后放进队列，每帧（`requestAnimationFrame`）执行一次 reduce，只通知订阅者一次。
  - `events` 数组每帧只扩展一次，不再每个 token 复制一遍。
- **副作用**
  - 收到 turn 结束的事件时，store 自己 invalidate 会话详情、产物和定时任务。
  - 会话的状态和标题由项目事件流负责，store 不处理。
- **读取**
  - 组件通过 `useSyncExternalStore` 加 selector 订阅自己需要的部分，selector 返回值不变时不会重渲染：`useSessionMessages(id)`、`useSessionEvents(id)`、`useSessionTurn(id)`、`useSessionApprovals(id)`。
- **审批**（D5）
  - reducer 根据 `approval.requested` 和 `approval.resolved` 维护 `pendingApprovals`。
  - 有待审批的请求时，`ChatThread` 的底部显示审批卡片：工具名、参数摘要、Approve 和 Deny 两个按钮。
  - 点击后调用 `useApproveSessionTool()`，也就是 `POST /sessions/{id}/approvals`。
- **组件拆分**（D21、D22）
  - `ChatThread({ sessionId, readOnly })` 和 `SessionInspector({ sessionId })` 各自按 sessionId 订阅。
  - 会话页、Pipeline Run 页、任务执行页按自己的布局组合这两个组件。
  - 删除 `onInspectorDataChange`、`mode` 和 `embedded` 这类 prop；Inspector 只保留一份实现。

#### 3.2.5 组件状态约定（D23–D26）

- **useEffect 只用于和外部系统同步**，比如 DOM 测量、ECharts 这类命令式库、`live/` 内部的订阅。不用于取数、计算派生值、重置 state、监听错误（D23）。
- **派生值在渲染时直接计算。**
- **id 变化时用 `key` 让组件重新挂载**，例如 `<DynamicInputForm key={waitKey} />`。
- **Run 页"跟随活动节点"改为派生值。**
  - URL 里有 `?node=` 时显示这个节点；没有时显示当前活动节点，run 已结束则显示 Overview。
  - 用户点选某个节点就写入 `?node=`，点"跟随"则清掉它。
  - 这样不再需要 effect 和 prevRef，返回键也能正常使用。
- **点击外部关闭、Esc 关闭、焦点管理**全部交给 Radix 组件（D24）。
- **主题只保留一套**（D25）。
  - 支持 `system`、`light`、`dark` 三种。
  - `index.html` 里用一段内联脚本，在首屏渲染之前就设置好 `.dark`。
  - 删除 `cyber` 主题和死代码 `hooks/useTheme.ts`。
- **本地存储**统一用 `lib/storage.ts`：key 加 `ao:` 前缀，读写都包在 try/catch 里（D26）。

#### 3.2.6 性能（D28–D30）

- **开启 React Compiler**（`babel-plugin-react-compiler`，通过 `@vitejs/plugin-react` 的 babel 选项接入）。
  - 由编译器自动 memo，业务代码不再手写 `useMemo` 和 `useCallback`。
  - 前提是 reducer 不可变，第 3.2.4 节已经保证。
  - 实际效果是：流式输出时只有最后一条消息重新渲染，其他消息的 Markdown 不会重新解析（D28）。
- **长内容**：长对话、事件列表和日志的条目加上 CSS `content-visibility: auto`，暂不引入虚拟列表。
- **筛选**：事件筛选用 `useDeferredValue`，输入时不卡顿。
- **自动滚动**：用一个基于 `ResizeObserver` 的 `lib/useStickToBottom`，只在用户停留在底部时才跟随内容滚动，不再在每次 messages 变化时执行，也不需要手写节流（D29）。
- **路由懒加载**：每个页面都用 React Router 的 `lazy` 加载，ECharts、Mermaid、代码高亮都不进首屏包（D30）。

### 3.3 设计 token

所有 token 都定义在 `styles/tokens.css` 的 Tailwind v4 `@theme` 中，生成的是语义类名。

同时用 `--color-*: initial` 和 `--text-*: initial` 清空 Tailwind 的默认颜色和字号，`bg-red-500`、`text-sm` 这类类名根本生成不出样式。`white`、`black` 在 token 里重新补上；`transparent`、`current` 是 Tailwind 内置的，不受影响。圆角直接用同名 token 覆盖默认值，间距沿用默认刻度。

#### 颜色

颜色来自 `@radix-ui/colors` 的 12 阶色板，亮色和暗色两套各自独立引入。各阶的用途是固定的：

| 阶 | 用途 |
| --- | --- |
| 1–2 | 页面背景 |
| 3–5 | 组件背景（常态、hover、按下） |
| 6–8 | 边框（分隔线、控件边框、hover 或聚焦） |
| 9–10 | 实心填充 |
| 11–12 | 文字（次要、主要） |

中性色用 `slate`，强调色用 `indigo`，暗色背景是 `slate-1`（约 `#111113`）。

| Token（类名） | 亮色 | 暗色 | 用途 |
| --- | --- | --- | --- |
| `canvas` | slate-2 | slate-1 | 页面背景 |
| `surface` | white | slate-2 | 卡片、列表组、Sheet、Dialog |
| `surface-hover` / `surface-active` | slate-3 / slate-4 | slate-3 / slate-4 | 可点击表面的 hover 和按下状态 |
| `muted` | slate-3 | slate-3 | 输入框、chip、代码块的背景 |
| `border-subtle` / `border` / `border-strong` | slate-5 / 6 / 8 | 同左 | 分隔线 / 控件边框 / hover 与聚焦 |
| `fg` / `fg-muted` / `fg-faint` | slate-12 / 11 / 10 | 同左 | 正文 / 次要信息 / 占位与禁用 |
| `accent` / `accent-hover` / `on-accent` | indigo-9 / 10 / white | 同左 | 主按钮、选中、链接 |
| `focus` | indigo-8 | indigo-8 | 焦点环 |

状态色固定为 5 个 tone。每个 tone 有四种用法：`soft`（第 3 阶，背景）、`line`（第 7 阶，边框）、`solid`（第 9 阶，状态点、实心标签）、`text`（第 11 阶，文字）。

| Tone | 色板 | 对应的业务状态 |
| --- | --- | --- |
| `accent` | indigo | running、active、info |
| `warning` | amber | `waiting_human`、需要人处理、suspended、待审批 |
| `success` | green | succeeded、completed |
| `danger` | red | failed、error |
| `neutral` | slate | queued、pending、idle、cancelled、archived、skipped |

各业务状态到 tone 和标签的映射只有一份，在 `ui/status.ts` 里，`StatusBadge` 是展示状态的统一入口。只有进行中的状态，状态点才会闪动。代码高亮用一组独立的 `--code-*` 变量；ECharts 的主题在运行时读取 CSS 变量生成。

#### 字号

字号以移动端为基准，桌面端在 `@media (width >= 64rem)` 中通过改变 CSS 变量统一降一档，组件只写 `text-body`。

| Token | 移动端（字号/行高） | 桌面端（字号/行高） | 用途 |
| --- | --- | --- | --- |
| `text-caption` | 12/16 | 12/16 | 时间、badge、辅助说明 |
| `text-small` | 14/20 | 13/18 | 元信息、表单提示、日志 |
| `text-body` | 16/24 | 14/20 | 正文、列表标题、输入框 |
| `text-title` | 18/26 | 16/24 | 卡片和 Sheet 的标题 |
| `text-heading` | 22/28 | 20/28 | 页面标题（桌面端） |
| `text-display` | 28/34 | 24/32 | 移动端列表页的大标题 |

- 最小字号 12px；移动端输入框至少 16px，避免 iOS 聚焦时缩放页面。
- 字重只用 400、500、600。
- 正文用系统字体栈；等宽字体只用在 ID、代码、日志和时长上。
- 数字显示统一加 `tabular-nums`。

#### 尺寸与圆角

| 类别 | Token | 值 |
| --- | --- | --- |
| 控件高度 | `h-control` / `h-control-sm` | 移动端 44 / 36px，桌面端 32 / 28px |
| 圆角 | `rounded-sm` / `md` / `lg` / `xl` | 6 / 8 / 12 / 16px。控件用 `md`，卡片用 `lg`，Sheet 顶部用 `xl` |
| 间距 | Tailwind 默认的 4px 刻度 | 一次性的布局值（如 `max-w-[60ch]`、`grid-cols-[auto_1fr]`）可以用任意值 |
| 断点 | `md`（48rem）/ `lg`（64rem） | `lg` 是结构断点，决定外壳、多栏和密度；`md` 一般只用于 grid 列数 |

在移动端，可点击元素的点击区域至少 44×44px。图标按钮可以用 `after:` 伪元素扩大点击区域，视觉尺寸不变。

### 3.4 组件体系（`src/ui/`）

组件采用 shadcn/ui 的做法：源码拷进仓库，代码归我们所有，底层是 Radix 和 Tailwind，样式改成第 3.3 节的 token。移动端的底部抽屉用 `vaul`。className 一律用 `cn()`（`clsx` 加 `tailwind-merge`）合并，有多个 variant 的组件用 `cva` 定义。

**先做的核心组件：**

| 分类 | 组件 | 说明 |
| --- | --- | --- |
| 操作 | `Button`、`IconButton` | variant 有 `primary`、`secondary`、`ghost`、`danger`；`IconButton` 的 `label` 是必填项 |
| 表单 | `Input`、`Textarea`、`Select`、`Checkbox`、`Switch` | Pipeline 的 6 种输入字段都由这些组件组合而成 |
| 展示 | `Badge`、`StatusBadge`、`Card`、`ListRow`、`EmptyState` | `ListRow` 是移动端列表的统一行样式：左侧状态点，中间是标题和元信息，右侧是时间或箭头 |
| 弹层 | `Dialog`、`Drawer`、`DropdownMenu`、`Tooltip`、`useConfirm` | 只有这些组件可以创建遮罩；`Tooltip` 只在有 hover 能力的设备上出现 |
| 导航 | `Tabs`、`SegmentedControl` | 激活指示器用 motion 的 `layoutId` 做位移动画 |

**按需提取：**`Field`、`KeyValue`、`Stat`、`Skeleton`、`Time` 等组件，等迁移中同一种写法出现第二次时再放进 `ui/`。`Markdown`、`CodeBlock`、`LogView`、`Chart`、`Mermaid`、`ZoomableCanvas` 由现有实现迁移过来，样式改用 token。

常用控件优先用 `ui/` 的组件。确实需要原生元素时（例如隐藏的 file input）可以直接写，但样式同样只用 token。

### 3.5 布局与导航

#### 外壳

```mermaid
flowchart TB
  subgraph Mobile["< lg（手机、竖屏平板）"]
    T1["TopBar：返回或项目切换 · 标题 · 至多 2 个动作，其余收进 ⋯"] --> C1["Page（单栏，可滚动）"] --> B1["TabBar：Overview · Pipelines · Sessions · Tasks · Jobs"]
  end
  subgraph Desktop["≥ lg"]
    R2["Rail（图标 + tooltip）"] --- H2["TopBar：项目切换 · 面包屑 · 动作"]
    H2 --> C2["多栏内容（SplitPane / 看板）"]
  end
```

- 路由元信息 `RouteHandle` 有三个字段：`tab`、`title`、`depth`（`root` 或 `detail`）。
  - `root` 页面显示 TabBar，TopBar 左侧是项目切换（点开是一个 Drawer）。
  - `detail` 页面隐藏 TabBar，TopBar 左侧显示返回按钮。
- 高度用 `100dvh`，顶部和底部按 `env(safe-area-inset-*)` 留出安全区。viewport meta 加上 `viewport-fit=cover` 和 `interactive-widget=resizes-content`，弹出键盘时底部输入框会被顶上去。
- 内容区默认可以选中文字，只在控件上禁用选择。
- 只在有 hover 能力的设备上（`@media (hover: hover)`）把操作隐藏到 hover 时才显示；触屏上操作常显，或者收进 `⋯` 菜单。

#### 布局组件

| 组件 | 移动端 | 桌面端 |
| --- | --- | --- |
| `Page` | 单栏滚动容器，处理安全区；可以带移动端大标题 | 带内边距的滚动容器，有最大宽度 |
| `ListDetailLayout` | 当前路由是列表就只显示列表，是详情就只显示详情 | 列表栏和详情栏并排 |
| `ResponsivePanel` | 由 URL 参数控制开关的底部 `Drawer` | 详情右侧的可拖动面板（`SplitPane`） |

响应式优先用 CSS 解决，确实需要在 JS 里判断时用 `lib/useBreakpoint()`。

#### 各页面形态

| 路由 | 移动端 | 桌面端 |
| --- | --- | --- |
| `/project` Overview | 自上而下依次是：**Needs attention**（等人处理的 run、失败的 run、失败的任务执行，来自 overview 的 `attention`）→ 2 列统计卡片 → 正在运行的工作 → 指标图表 → 项目配置（可折叠的分组） | 同样的分区改成多列 grid |
| `/sessions` | 搜索框加 SegmentedControl（Active / Idle / Suspended / Closed），下面是单列 `ListRow` 列表 | 4 列看板 |
| `/sessions/:id` | 全屏 `ChatThread`，输入框和审批卡片固定在底部；信息按钮打开 `SessionInspector`（`ResponsivePanel`） | 对话加右侧 Inspector |
| `/pipelines(/:pipelineId)` | TopBar 中选择 pipeline（Drawer），下面用 SegmentedControl 按泳道筛选 run 列表 | 横向泳道看板 |
| `/pipelines/:pid/runs/:rid` | 顶部是 run 状态，下面是一排横向滚动的阶段 chip 和节点详情（`?node=`）。人工等待的操作栏固定在底部：主要操作直接显示，其余收进 `⋯`。Run 的信息放在 `ResponsivePanel` 里 | 左侧阶段栏、中间节点详情、右侧 run 面板 |
| `/tasks`、`/tasks/:taskId`、`/tasks/:taskId/:executionId` | 三层页面，由路由决定显示哪一层 | 三栏 `ListDetailLayout` |
| `/jobs` | 状态筛选加 `ListRow` 列表，点开是一个 Drawer 显示详情 | 列表加右侧详情面板 |

### 3.6 动画规范

| 机制 | 用于 | 定义位置 |
| --- | --- | --- |
| CSS keyframes | 弹层进出场（通过 Radix 的 `data-state`）、路由进场的淡入、spin、pulse、shimmer | `styles/animations.css` |
| `motion` | 布局动画：列表项因状态变化重新分组时的位移、tab 激活指示器、展开收起 | `lib/motion.ts` 中的预设 |

- 切换路由时只做 120ms 的进场淡入，没有退场动画，也不再等待。
- `Drawer` 的拖拽和回弹由 `vaul` 负责。
- 时长统一用三档：120、180、240ms；缓动统一用 `cubic-bezier(0.22, 1, 0.36, 1)`。
- `prefers-reduced-motion` 由全局 CSS 和 `MotionConfig reducedMotion="user"` 一起处理。

### 3.7 文案与可访问性

- 界面文案全部用英文，标题用 Sentence case。状态值显示为可读的标签，例如 `waiting_human` 按 `humanWait` 显示为 `Needs approval` 或 `Needs input`。
- 焦点环统一用 `focus-visible:ring-2 ring-focus`。
- 只有图标的按钮必须提供 `label`。
- 状态点总是配有文字标签或 aria-label。
- 弹层的焦点管理、Esc 关闭和滚动锁定都交给 Radix 和 vaul。

### 3.8 工程配置与约束

web 是独立的前端项目，所有工具配置都放在 `web/` 下。

| 项 | 配置 |
| --- | --- |
| TypeScript | 开 `strict` 和 `verbatimModuleSyntax`，加 `@/` 别名。**不开** `exactOptionalPropertyTypes`（传可选 prop 时要到处写 `?? undefined`）和 `noUncheckedIndexedAccess`（UI 里大量的下标访问都要写 `!`） |
| Biome | `web/` 单独安装，配置写在 `web/biome.json`：只开 lint，formatter 交给 Prettier；用 recommended 规则，加上 `useExhaustiveDependencies` 和 `useHookAtTopLevel`，关掉吵闹的 a11y 规则（`useButtonType`、`noSvgWithoutTitle`、`useKeyWithClickEvents`、`noStaticElementInteractions`）；用 `--diagnostic-level=error` 运行 |
| Prettier | 新建 `web/.prettierrc.json`，格式规则与后端相同，另加 `prettier-plugin-tailwindcss` 排序类名 |
| React Compiler | `babel-plugin-react-compiler` |
| 脚本 | 新增 `generate:api` 和 `lint`；`check` 依次运行 formatCheck、lint、api 一致性检查、test、build |
| CI | `web.yml` 的触发路径去掉根目录的 `.prettierrc.json`，只监听 `web/**` 和工作流文件本身 |

源码约束只有两层：一是主题重置（默认颜色和字号不生成样式）；二是 `web/src/conventions.test.ts`，只检查下面 3 条规则：

| 规则 | 禁止的写法 | 例外 |
| --- | --- | --- |
| 任意字号 | `text-[12px]`、`text-[0.8rem]` 等 | 无 |
| 任意颜色 | 类名中的 `[#hex]`、`[rgb(…)]`、`[hsl(…)]`、`[var(--…)]` | `src/styles/` |
| 手写遮罩 | `fixed inset-0` | `src/ui/` |

其余规范都只是约定，靠代码评审保证。

### 3.9 后端与 API 变更

| 变更 | 说明 |
| --- | --- |
| 导出 OpenAPI | 新增 `scripts/generate-openapi.ts`（`bun run generate:openapi`），从 contracts 生成 `web/openapi.json`，不需要启动服务。后端的 `check` 会比对这个文件，不是最新就失败 |
| 项目事件流 | `GET /projects/{projectId}/pipeline-events` 改为 **`GET /projects/{projectId}/events`**：推送该项目的全部内置领域事件，去掉 `pipelineId` 和 `runId` 两个过滤参数，由客户端自行过滤。旧路由直接删除 |
| `session.changed` | 新增状态事件（加入 `STATE_EVENT_TYPES`），在会话的状态或标题变化时发布，数据是带 `status` 的 `SessionView`。listener 也可以订阅这个事件 |

同步更新的文档：`docs/references/listeners.md`（新增事件类型）、`docs/architecture/tasks-hooks-listeners.md`（"Pipeline SSE 路由订阅 EventBus"改为项目事件流）。

会话流里的 delta 事件不落库（见 `docs/architecture/session-and-runtime.md`），所以断开后用 `after=lastSequence` 续接时，会漏掉断开期间的 delta。但完整的 `agent.message.completed` 和 `agent.reasoning.completed` 事件是落库的，reducer 会用它们覆盖拼接出来的内容，最终结果是一致的。

### 3.10 依赖变化

| 新增 | 用途 |
| --- | --- |
| `openapi-fetch`；`openapi-typescript`（dev） | 带类型的请求客户端，以及从 OpenAPI 生成类型 |
| `@radix-ui/colors` | 色板 |
| `radix-ui` | Dialog、DropdownMenu、Tooltip、Tabs、Select、Checkbox、Switch 等 primitives（替换现在的 `@radix-ui/react-alert-dialog`） |
| `vaul` | 移动端底部抽屉 |
| `clsx`、`tailwind-merge`、`class-variance-authority` | 类名合并和 variant 定义 |
| `@biomejs/biome`、`prettier-plugin-tailwindcss`、`babel-plugin-react-compiler`（dev） | lint、类名排序、自动 memo |

保留：`motion`、`lucide-react`、`sonner`、`@tanstack/react-query`、`react-router`、`streamdown`、`echarts`、`beautiful-mermaid`、`@speed-highlight/core`。

### 3.11 迁移步骤

前端按**重写**处理，不做新旧并存。旧代码只作为参考：需要业务细节时从 git 历史里查，不在旧文件上修补。

- **后端 commit**：每个都能通过 `bun run check`，因为后端是线上在跑的服务。
- **前端 commit**：按逻辑单元拆分，但中间状态可以不完整，不要求每一步都通过 web check；最终状态必须全部通过。
- **视觉验证**：只在里程碑时用 Obscura 截图检查。里程碑是：外壳与布局完成、一个完整页面完成、一个复杂组件完成。

1. **后端**：OpenAPI 导出脚本和一致性检查；`session.changed` 事件；项目事件流路由；更新相关文档。旧前端在这一步之后不再维护。
2. **web 工程配置**：独立的 Biome 和 Prettier 配置、tsconfig 别名、React Compiler、`lib/` 基础工具、`conventions.test.ts`，以及 CI 触发路径。
3. **契约与 query**（从这一步开始，旧的 `src/` 被新代码替换）：生成 `schema.gen.ts`，实现 `api/client.ts` 和 `api/events.ts`，实现各领域的 `queries/` 模块和全局 QueryCache、MutationCache 配置。
4. **实时流**：`live/projectEvents.ts`；`live/session/` 的 reducer、store 和 hook。这一步完成并测试后，才开始迁移页面。
5. **token 与核心 `ui/` 组件**：`styles/`、Radix Colors、`ui/status.ts`、核心组件清单、主题（内联脚本）。
6. **外壳与布局**：`app/`、`layouts/`，拆掉 `StudioContext`。
7. **sessions**：会话列表、`ChatThread`（含审批卡片）、`SessionInspector`。
8. **pipelines**：看板、Run 页面、`useRunAction`、节点日志。
9. **tasks**，然后 **jobs**，然后 **project**（Overview）。
10. **收尾**：确认旧代码已经全部移除；规范测试覆盖整个 `src/`；同步更新 `docs/architecture/`；新增 `docs/references/web-ui.md`，作为 token 表、组件清单和数据层约定的长期参考；在 `AGENTS.md` 里注明 web 使用独立的、较宽松的 TypeScript 配置。

## 4. 测试覆盖点

只测有逻辑的部分，不给纯样式组件写测试。

- **契约**：后端的 OpenAPI 导出结果与提交的文件一致；前端的生成结果与 `openapi.json` 一致；`api/client.ts` 把非 2xx 响应转成带 code 的 `ApiError`。
- **`sessionReducer`**
  - 把历史事件逐个 reduce 的结果，等于先回放一部分、再处理剩余实时事件的结果。
  - 一个 delta 之后，除最后一条消息外，其他消息的引用都没有变；传入的 state 没有被修改。
  - reasoning、message、command、tool、turn 结束、审批的请求和解决，这些事件都有覆盖。
  - 用户消息只来自 `turn.queued`，不会重复。
- **会话 store**
  - 引用计数：最后一个订阅者离开后断开，再次进入时用 `after=lastSequence` 续接。
  - 按 sequence 去重。
  - 同一帧内的多个事件只通知订阅者一次（用假的帧调度器测试）。
  - turn 结束时会 invalidate 正确的 query。
- **项目事件流**
  - 第 3.2.3 节表中的每一种事件，都会产生对应的缓存更新。
  - 同一个 subject 的状态事件会被合并。
  - 断开时回退到轮询，重连后补拉一次（保留并迁移现有 `pipelineRunSync` 的测试）。
- **后端**
  - `session.changed` 会在状态变化和改标题时发布。
  - `/projects/{id}/events` 只推送该项目的内置事件，并且支持断开。
- **query 模块**：mutation 成功后，详情缓存被写入了返回的实体，相关列表被 invalidate；`meta` 中的错误和成功提示生效。
- **`ui/status.ts`**：所有会话、run、节点、任务执行、定时任务的状态都映射到了 tone 和标签；`waiting_human` 能按 `humanWait` 区分。
- **规范测试**：3 条规则各有一个能触发失败的示例，并确认例外目录不会误报。
- **布局与路由**：`ResponsivePanel` 由 URL 参数控制开关；每条路由的 `tab`、`title`、`depth` 正确；Run 页的 `?node=` 派生规则正确。
- **现有逻辑测试**：`dynamicInputFormState`、`LiveTime`、`PipelineDuration`、`useNow` 等测试跟着代码迁移，并保持通过。
- **视觉与实际验证**：每个 feature 迁移完成后，用本机的 `obscura` 在 390×844 和 1440×900 两个视口下，各截取亮色和暗色主题的图。重点检查：TabBar 和安全区、键盘弹出时的输入框、Drawer 的开关、人工等待时底部的操作栏、审批卡片、长 ID 的截断。流式输出时，用 React Profiler 确认只有最后一条消息在重新渲染。

## 5. 实现说明

在分支 `feat/web-studio-rewrite` 上落地。后端 3 个 commit 各自都能通过 `bun run check`；前端按层提交，最后一个 commit 通过 `cd web && bun run check`（格式、lint、测试、构建）。

**与原提案的差异**

- **边框 token 的命名**：沿用 shadcn 的命名方式，叫 `border`、`border-subtle`、`border-strong`，对应类名 `border-border` 等。这正好也是 streamdown 用的名字。另外补了 `foreground`、`muted-foreground`、`background`、`primary`、`sidebar` 几个别名，只供 streamdown 内部的控件使用。
- **Context 多了一个**：会话流 store 通过 `SessionStreamsProvider` 注入（store 在模块作用域创建，持有 `queryClient`），所以一共有三个 Context：`QueryClientProvider`、`ThemeProvider`、`SessionStreamsProvider`。
- **没有手写的请求函数层**：`queries/` 直接调用 `openapi-fetch` 客户端，不再有 `api/<domain>.ts`。
- **没有可拖动的 SplitPane**：桌面端的侧面板、阶段栏和执行列表都用固定宽度。
- **Sessions 只分 3 组**：Active、Suspended、Closed。`idle` 状态后端从不设置，归入 Active。
- **Pipelines 在手机上按状态筛选**：分为 All、Needs you、Active、Ended，而不是按泳道筛选；每行的元信息里显示当前所在阶段。
- **Run 页选择节点**：用 `?node=<nodeRunId|overview>` 表示；没有这个参数时跟随当前活动节点。还没执行到的节点只做展示，不能点选。
- **`ZoomableCanvas`**：改用原生滚动加分档缩放，不再劫持滚轮和拖拽，手指和触控板的操作也都一致。
- **两种弹层**：`Dialog` 在手机上是底部弹出的面板，用于表单；`Drawer`（vaul）用于侧面板和各种选择器。
- **`motion` 的动画特性改为异步加载**（`LazyMotion features={…}`），减小首屏包体积。
- **会话流的事件列表只保留会落库的事件**：delta 只合并进消息，不进 `events`。最后一个订阅者离开后，state 还会多保留 5 个会话，用于快速返回。
- **`useIsDesktop()` 的媒体查询**：用 `(min-width: 1024px)`，与 `lg`（64rem）在默认字号下等价。这样写是因为 Obscura 的 `matchMedia` 不认 `rem`，用 `px` 才能在截图里验证桌面布局。
- **视觉验证的方式**：Obscura 的 `fetch` 命令只能导出文本，所以通过 `obscura serve` 的 CDP 接口（`Page.captureScreenshot`）截图。Obscura 的排版引擎并不完整，截图只能用来检查布局结构和信息层级，不能作为像素级的视觉验收；canvas 绘制的 ECharts 图表在 Obscura 里无法正确显示，没有验证。

**同步更新的文档**

- 新增 [references/web-ui.md](../../references/web-ui.md)。
- [references/listeners.md](../../references/listeners.md)：新增 `session.changed` 事件，`session` 视图新增 `status` 字段。
- [architecture/tasks-hooks-listeners.md](../../architecture/tasks-hooks-listeners.md)：改为项目事件流路由。
- `AGENTS.md`：补充 web 项目的说明。
