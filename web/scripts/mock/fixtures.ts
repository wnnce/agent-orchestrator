import type { RuntimeEvent } from "../../src/api/events";
import type {
  ArtifactRecord,
  MemoryMetrics,
  MemoryRevision,
  MemoryTree,
  MemoryView,
  PipelineActionRecord,
  PipelineNodeLogRecord,
  PipelineNodeSnapshot,
  PipelineRunDetail,
  PipelineSummary,
  ProjectHook,
  ProjectListener,
  ProjectMetrics,
  ProjectOverview,
  ProjectSkill,
  ProjectSummary,
  ProjectTool,
  RuntimeCatalogEntry,
  ScheduledJobRecord,
  SessionDetail,
  SessionRoute,
  TaskDefinition,
  TaskExecutionLogRecord,
  TaskExecutionRecord,
} from "../../src/api/types";

export interface MockMemoryData {
  tree: MemoryTree;
  details: Record<string, MemoryView>;
  revisions: Record<string, MemoryRevision[]>;
  metrics: MemoryMetrics;
}

export interface MockState {
  projects: ProjectSummary[];
  runtimes: RuntimeCatalogEntry[];
  skills: Record<string, ProjectSkill[]>;
  tools: Record<string, ProjectTool[]>;
  hooks: Record<string, ProjectHook[]>;
  listeners: Record<string, ProjectListener[]>;
  sessions: Record<string, SessionDetail>;
  sessionEvents: Record<string, RuntimeEvent[]>;
  sessionArtifacts: Record<string, ArtifactRecord[]>;
  pipelines: Record<string, PipelineSummary[]>;
  pipelineRuns: Record<string, PipelineRunDetail>;
  pipelineActions: Record<string, PipelineActionRecord[]>;
  nodeLogs: Record<string, PipelineNodeLogRecord[]>;
  tasks: Record<string, TaskDefinition[]>;
  taskExecutions: TaskExecutionRecord[];
  taskExecutionLogs: Record<string, TaskExecutionLogRecord[]>;
  jobs: ScheduledJobRecord[];
  memory: Record<string, MockMemoryData>;
  metrics: Record<string, ProjectMetrics>;
}

const PROJECT_ID = "demo-studio";
const PIPELINE_ID = "feature-delivery";

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

function minutesFromNow(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function daysAgoDate(days: number): string {
  const d = new Date(Date.now() - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

const DELIVERY_NODES: PipelineNodeSnapshot[] = [
  {
    id: "design",
    name: "Design",
    executor: "agent",
    gate: "manual",
    allowPrev: false,
    prevTargets: [],
    maxLoops: 0,
    allowFinish: true,
  },
  {
    id: "implement",
    name: "Implement",
    executor: "agent",
    gate: "auto",
    allowPrev: true,
    prevTargets: ["design"],
    maxLoops: 3,
    allowFinish: false,
  },
  {
    id: "verify",
    name: "Verify",
    executor: "ts",
    gate: "auto",
    allowPrev: true,
    prevTargets: ["implement"],
    maxLoops: 2,
    allowFinish: true,
  },
  {
    id: "approve",
    name: "Release Approval",
    executor: "human",
    gate: "manual",
    allowPrev: true,
    prevTargets: ["implement", "design"],
    maxLoops: 2,
    allowFinish: false,
    fields: [
      {
        name: "rollout",
        label: "发布策略",
        type: "select",
        options: ["canary (10%)", "regional (30%)", "full (100%)"],
        defaultValue: "canary (10%)",
        description: "选择首轮灰度放量比例。\n选 canary 会先观察 30 分钟错误率后再全量。",
        required: true,
      },
      {
        name: "notifyOnCall",
        label: "通知值班群",
        type: "boolean",
        defaultValue: true,
        description: "审批通过后自动发送变更卡片到发布群",
        required: false,
      },
      {
        name: "releaseNote",
        label: "发布说明补充",
        type: "textarea",
        placeholder: "例如：需要在低峰期执行数据库迁移…",
        required: false,
      },
    ],
  },
];

function makeRevision() {
  return {
    projectId: PROJECT_ID,
    pipelineId: PIPELINE_ID,
    version: 2,
    topologyHash: "mock-topo-v2",
    nodesSnapshot: DELIVERY_NODES,
    createdAt: minutesAgo(240),
  };
}

function makeChatEvents(sessionId: string, topic: string): RuntimeEvent[] {
  let seq = 0;
  const ev = (
    type: string,
    payload: Record<string, unknown>,
    minsAgo: number,
    turnId: string,
  ): RuntimeEvent => ({
    id: `evt_${sessionId}_${++seq}`,
    projectId: PROJECT_ID,
    sessionId,
    turnId,
    sequence: seq,
    runtime: "codex",
    type,
    schemaVersion: 1,
    createdAt: minutesAgo(minsAgo),
    payload,
  });

  return [
    ev(
      "turn.queued",
      {
        turnId: "turn_1",
        input: `请先调研「${topic}」涉及的现有接口、权限边界和回归测试范围，整理设计方案后再决定是否需要人工补充信息。`,
      },
      38,
      "turn_1",
    ),
    ev("turn.started", { turnId: "turn_1" }, 38, "turn_1"),
    ev(
      "agent.reasoning.completed",
      {
        itemId: "rs_1",
        text: "先检索 gateway 路由、schema 定义和相关单测，确认哪些字段对外暴露、是否存在历史兼容包袱。",
      },
      37,
      "turn_1",
    ),
    ev(
      "command.completed",
      {
        itemId: "cmd_1",
        command: "rg -n 'pipeline_request_input|humanWait' src/ web/src/",
        exitCode: 0,
        output:
          "src/domain/pipeline.ts:203:export type PipelineHumanWait =\nweb/src/features/pipelines/HumanWaitBar.tsx:52:export function HumanWaitBar(\nweb/src/features/pipelines/NodePanel.tsx:163:function HumanNode(",
      },
      36,
      "turn_1",
    ),
    ev(
      "agent.message.completed",
      {
        itemId: "msg_1",
        text: [
          `已完成「${topic}」的第一轮代码梳理，核心发现如下：`,
          "",
          "### 1. 现状盘点",
          "- 核心状态机集中在 `src/features/pipelines/machine.ts`，节点上下文通过 `PipelineHumanWait` 下发到 Web Studio。",
          "- 现有外部 Webhook 调用方有 2 个历史集成，仍依赖 `v1` 响应里的 `summary` 字段。",
          "- 前端详情页使用 `RunPage` + `ChatThread` + `RunInfo` 三栏布局。",
          "",
          "### 2. 初步改动清单",
          "1. 保持后端 `PipelineHumanWait` 协议向后兼容，不改字段名；",
          "2. 调整前端交互与排版，分离阅读与填表区域；",
          "3. 补齐边界条件单元测试与回归用例。",
        ].join("\n"),
      },
      34,
      "turn_1",
    ),
    ev(
      "turn.completed",
      {
        turnId: "turn_1",
        usage: {
          inputTokens: 18420,
          cacheReadTokens: 12100,
          cacheWriteTokens: 1400,
          outputTokens: 640,
          reasoningTokens: 320,
          totalTokens: 19060,
          model: "gpt-5.4",
          contextUsedTokens: 21500,
          contextWindowTokens: 200000,
        },
      },
      34,
      "turn_1",
    ),
    ev(
      "turn.queued",
      {
        turnId: "turn_2",
        input: "继续深入检查兼容策略和异常分支，确认有歧义的地方列清楚再向我确认。",
      },
      26,
      "turn_2",
    ),
    ev("turn.started", { turnId: "turn_2" }, 26, "turn_2"),
    ev(
      "file_change.completed",
      {
        itemId: "fc_1",
        path: "docs/designs/pipeline-human-ui.md",
        kind: "modify",
        totalLinesAdded: 42,
        totalLinesRemoved: 8,
      },
      24,
      "turn_2",
    ),
    ev(
      "agent.message.completed",
      {
        itemId: "msg_2",
        text: [
          "我进一步检查了几个容易踩坑的边界场景，方便你滚屏对照查看上下文：",
          "",
          "- **多行纯文本 vs Markdown**：部分代码节点通过 `ctx.ask` 传入纯文本加单 `\\n` 换行，而 Agent 节点经常输出编号列表 + 行内代码。",
          "- **移动端视口**：小屏下顶部条按钮需要自动折行，浮层详情卡片限制最大高度并独立滚动。",
          "- **长对话流防重排**：在对话流已经拉到最底部的状态下，展开详情浮层必须完全脱离文档流（`position: absolute`），避免 `ChatThread` 高度变化触发重绘和滚动抖动。",
          "",
          "为了避免我自行假设业务策略，下面有几个关键决策点需要你先确认，我已调用 `pipeline_request_input` 暂停节点等待你的回复。",
        ].join("\n"),
      },
      21,
      "turn_2",
    ),
    ev(
      "tool.called",
      {
        itemId: "tc_1",
        toolName: "pipeline_request_input",
        args: {
          summary: "需要确认兼容范围、灰度策略与异常兜底方式",
          fields: ["compatMode", "targets", "enableAudit", "notes"],
        },
        status: "success",
        result: { accepted: true, status: "waiting_human" },
      },
      20,
      "turn_2",
    ),
    ev(
      "turn.completed",
      {
        turnId: "turn_2",
        usage: {
          inputTokens: 24100,
          cacheReadTokens: 19800,
          cacheWriteTokens: 900,
          outputTokens: 820,
          reasoningTokens: 410,
          totalTokens: 24920,
          model: "gpt-5.4",
          contextUsedTokens: 32800,
          contextWindowTokens: 200000,
        },
      },
      20,
      "turn_2",
    ),
  ];
}

function makeSessionRoute(
  sessionId: string,
  title: string,
  status: SessionRoute["status"],
  minsAgo: number,
  source = "pipeline",
): SessionRoute {
  return {
    sessionId,
    projectId: PROJECT_ID,
    projectRuntimeId: "rt_codex",
    runtimeSessionId: `fake_${sessionId}`,
    runtime: "codex",
    model: "gpt-5.4",
    reasoningEffort: "medium",
    status,
    title,
    source,
    workspacePath: `/workspaces/${PROJECT_ID}/${sessionId}`,
    lastActiveAt: minutesAgo(minsAgo),
    createdAt: minutesAgo(minsAgo + 30),
    updatedAt: minutesAgo(minsAgo),
  };
}

function makeSessionDetail(
  route: SessionRoute,
  project: ProjectSummary,
  turnCount: number,
  totalTokens: number,
): SessionDetail {
  return {
    project: {
      projectId: project.projectId,
      displayName: project.displayName,
      description: project.description,
    },
    session: route,
    usage: {
      inputTokens: Math.round(totalTokens * 0.82),
      cacheReadTokens: Math.round(totalTokens * 0.56),
      cacheWriteTokens: Math.round(totalTokens * 0.05),
      outputTokens: Math.round(totalTokens * 0.14),
      reasoningTokens: Math.round(totalTokens * 0.04),
      totalTokens,
      turnCount,
      lastModel: route.model ?? "gpt-5.4",
      contextUsedTokens: 32800,
      contextWindowTokens: 200000,
    },
  };
}

export function createInitialMockState(): MockState {
  const projects: ProjectSummary[] = [
    {
      projectId: PROJECT_ID,
      displayName: "Demo Studio",
      description:
        "Frontend offline mock workspace with full pipeline, session, task & memory data.",
      repository: "git@github.com:example/demo-studio.git",
      keywords: ["demo", "studio", "ui"],
      hints: ["Use this mock project to test UI states without a running backend."],
      runtime: { type: "codex", model: "gpt-5.4", reasoningEffort: "medium" },
    },
  ];

  const runtimes: RuntimeCatalogEntry[] = [
    {
      type: "codex",
      displayName: "Codex",
      description: "Mock Codex runtime",
      defaultModel: "gpt-5.4",
      defaultReasoningEfforts: ["low", "medium", "high"],
      models: [
        {
          id: "gpt-5.4",
          displayName: "GPT-5.4",
          contextWindow: 200000,
          defaultReasoningEffort: "medium",
          reasoningEfforts: ["low", "medium", "high"],
        },
        {
          id: "gpt-5.4-mini",
          displayName: "GPT-5.4 Mini",
          contextWindow: 128000,
          defaultReasoningEffort: "low",
          reasoningEfforts: ["low", "medium"],
        },
      ],
    },
    {
      type: "claude",
      displayName: "Claude Code",
      description: "Mock Claude runtime",
      defaultModel: "claude-sonnet-4-6",
      defaultReasoningEfforts: ["low", "medium", "high"],
      models: [
        {
          id: "claude-sonnet-4-6",
          displayName: "Claude Sonnet 4.6",
          contextWindow: 200000,
          defaultReasoningEffort: "medium",
          reasoningEfforts: ["low", "medium", "high"],
        },
      ],
    },
  ];

  const sesAgentInput = makeSessionRoute(
    "ses-mock-agent-input",
    "Design · 鉴权与回调网关改造",
    "active",
    5,
  );
  const sesAgentApproval = makeSessionRoute(
    "ses-mock-agent-approval",
    "Design · 审批门禁设计评审",
    "active",
    12,
  );
  const sesHumanImpl = makeSessionRoute(
    "ses-mock-human-impl",
    "Implement · 灰度发布开关接入",
    "idle",
    18,
  );
  const sesLoopImpl = makeSessionRoute(
    "ses-mock-loop-impl",
    "Implement · 表单校验与重试逻辑",
    "active",
    9,
  );
  const sesStandalone = makeSessionRoute(
    "ses-mock-chat",
    "排查 Web Studio SSE 重连日志",
    "active",
    2,
    "studio",
  );

  const project = projects[0]!;
  const sessions: Record<string, SessionDetail> = {
    [sesAgentInput.sessionId]: makeSessionDetail(sesAgentInput, project, 2, 43980),
    [sesAgentApproval.sessionId]: makeSessionDetail(sesAgentApproval, project, 2, 38200),
    [sesHumanImpl.sessionId]: makeSessionDetail(sesHumanImpl, project, 3, 52100),
    [sesLoopImpl.sessionId]: makeSessionDetail(sesLoopImpl, project, 4, 61400),
    [sesStandalone.sessionId]: makeSessionDetail(sesStandalone, project, 2, 29400),
  };

  const sessionEvents: Record<string, RuntimeEvent[]> = {
    [sesAgentInput.sessionId]: makeChatEvents(sesAgentInput.sessionId, "鉴权与回调网关改造"),
    [sesAgentApproval.sessionId]: makeChatEvents(sesAgentApproval.sessionId, "审批门禁设计评审"),
    [sesHumanImpl.sessionId]: makeChatEvents(sesHumanImpl.sessionId, "灰度发布开关接入"),
    [sesLoopImpl.sessionId]: makeChatEvents(sesLoopImpl.sessionId, "表单校验与重试逻辑"),
    [sesStandalone.sessionId]: makeChatEvents(sesStandalone.sessionId, "Web Studio SSE 重连排查"),
  };

  const sessionArtifacts: Record<string, ArtifactRecord[]> = {
    [sesAgentInput.sessionId]: [
      {
        id: "art_design_spec",
        projectId: PROJECT_ID,
        originKind: "session",
        originId: sesAgentInput.sessionId,
        kind: "file",
        path: "artifacts/gateway-auth-design.md",
        contentType: "text/markdown",
        sizeBytes: 4280,
        createdAt: minutesAgo(22),
      },
    ],
  };

  const rev = makeRevision();

  // 1. Agent node waiting for human input (multi-line Markdown question + rich fields + long chat)
  const runAgentInput: PipelineRunDetail = {
    run: {
      id: 108,
      runId: "mock-agent-input",
      projectId: PROJECT_ID,
      pipelineId: PIPELINE_ID,
      pipelineVersion: 2,
      externalKey: "PROJ-412",
      externalUrl: "https://github.com/example/demo-studio/issues/412",
      title: "[Mock] Agent 节点等待补充信息（长多行文本 + 对话流）",
      description:
        "用于验证 **Agent 节点 `pipeline_request_input`** 场景：\n- 顶部固定高度折叠条\n- 点击「展开」弹出浮层卡片，不引起下方对话流重排\n- 点击「回复」打开加宽表单弹窗，完整保留换行与列表",
      data: { service: "auth-gateway", priority: "P1" },
      metadata: { mockScenario: "agent-input" },
      currentNodeId: "design",
      status: "waiting_human",
      branchName: "feat/proj-412-auth-gateway",
      workspaceStatus: "active",
      loopCounts: {},
      statusSummary: "等待人工补充鉴权兼容范围、灰度目标环境及审计日志策略。",
      activeNodeRunId: "nr-agent-input-1",
      latestNodeOutputs: {},
      createdBy: "studio:user",
      stateVersion: 4,
      createdAt: minutesAgo(42),
      updatedAt: minutesAgo(5),
    },
    revision: rev,
    nodeRuns: [
      {
        nodeRunId: "nr-agent-input-1",
        runId: "mock-agent-input",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "design",
        attempt: 1,
        sequence: 1,
        executorType: "agent",
        status: "waiting_human",
        sessionId: sesAgentInput.sessionId,
        inputContext: { service: "auth-gateway", priority: "P1" },
        stepState: {},
        pollCount: 0,
        reminderSent: false,
        humanWait: {
          kind: "input",
          summary: "需要确认兼容策略与发布范围",
          question: [
            "在继续产出最终实现方案前，有 4 个关键业务边界需要确认（单行换行与 Markdown 混合测试）：",
            "请结合下方对话流中的代码梳理结果回复：",
            "",
            "1. **旧版 Token 兼容期**：",
            "   目前 `v1/callback` 仍有 2 个历史调用方，是否需要双写兼容 14 天？",
            "2. **首批验证环境**：",
            "   需要覆盖哪些集群（可多选），是否包含预发灰度？",
            "3. **失败降级策略**：",
            "   当签名校验服务超时（> 800ms）时，默认 fail-closed 还是允许白名单放行？",
            "4. **补充背景说明**：",
            "   如有指定压测指标或上线时间窗口，请在备注里一并说明。",
          ].join("\n"),
          fields: [
            {
              name: "compatMode",
              label: "旧版 Token 兼容策略",
              type: "select",
              options: ["双写兼容 14 天", "仅兼容白名单调用方", "直接切换不兼容"],
              defaultValue: "双写兼容 14 天",
              description: "选择兼容方案。\n「双写兼容」会保留 `X-Legacy-Sig` 校验逻辑。",
              required: true,
            },
            {
              name: "targets",
              label: "首批验证环境",
              type: "multi_select",
              options: ["staging-cn", "staging-us", "canary-prod"],
              defaultValue: ["staging-cn", "canary-prod"],
              required: true,
            },
            {
              name: "failClosed",
              label: "超时默认 Fail-Closed",
              type: "boolean",
              defaultValue: true,
              description: "开启后签名服务超时直接拒绝请求并触发告警",
              required: false,
            },
            {
              name: "notes",
              label: "上线窗口与其他约束",
              type: "textarea",
              placeholder: "例如：避开周五晚高峰，QPS 需压测到 3000+",
              required: false,
            },
          ],
        },
        startedAt: minutesAgo(42),
        createdAt: minutesAgo(42),
        updatedAt: minutesAgo(5),
      },
    ],
    cleanups: [],
    actionCount: 1,
  };

  // 2. Pure human node waiting for approval + inline form
  const runHumanApprove: PipelineRunDetail = {
    run: {
      id: 107,
      runId: "mock-human-node",
      projectId: PROJECT_ID,
      pipelineId: PIPELINE_ID,
      pipelineVersion: 2,
      externalKey: "PROJ-409",
      externalUrl: "https://github.com/example/demo-studio/pull/409",
      title: "[Mock] Human 节点主画布内联审批表单",
      description:
        "用于验证 **`node.human` 节点**：\n- 当前停留在 `Release Approval`（`human` 节点）时，主画布直接内联展示说明 + 表单 + 审批/驳回按钮\n- 顶部 `HumanWaitBar` 自动隐藏，避免内容重复\n- 切换到 Overview 或其他历史阶段时，顶部条会重新出现并带「查看阶段」跳转按钮",
      data: { prNumber: 409, prUrl: "https://github.com/example/demo-studio/pull/409" },
      metadata: { mockScenario: "human-node" },
      currentNodeId: "approve",
      status: "waiting_human",
      branchName: "feat/proj-409-rollout-flag",
      workspaceStatus: "active",
      loopCounts: {},
      statusSummary: "验证已通过，等待发布负责人确认灰度比例并批准上线。",
      activeNodeRunId: "nr-human-4",
      latestNodeOutputs: {
        verify: {
          nodeId: "verify",
          attempt: 1,
          recordId: "act-human-3",
          action: "pipeline_next",
          summary: "所有单元测试、lint 与预发冒烟均已通过。",
          createdAt: minutesAgo(10),
        },
      },
      createdBy: "studio:user",
      stateVersion: 7,
      createdAt: minutesAgo(85),
      updatedAt: minutesAgo(10),
    },
    revision: rev,
    nodeRuns: [
      {
        nodeRunId: "nr-human-1",
        runId: "mock-human-node",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "design",
        attempt: 1,
        sequence: 1,
        executorType: "agent",
        status: "completed",
        finalAction: "pipeline_next",
        outputSummary: "完成灰度发布开关设计方案，无破坏性 API 变更。",
        inputContext: {},
        stepState: {},
        pollCount: 0,
        reminderSent: false,
        startedAt: minutesAgo(85),
        finishedAt: minutesAgo(62),
        durationMs: 23 * 60_000,
        createdAt: minutesAgo(85),
        updatedAt: minutesAgo(62),
      },
      {
        nodeRunId: "nr-human-2",
        runId: "mock-human-node",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "implement",
        attempt: 1,
        sequence: 2,
        executorType: "agent",
        status: "completed",
        sessionId: sesHumanImpl.sessionId,
        finalAction: "pipeline_next",
        outputSummary: "实现 rollout 开关与监控埋点，PR #409 已更新。",
        inputContext: {},
        stepState: {},
        pollCount: 0,
        reminderSent: false,
        startedAt: minutesAgo(62),
        finishedAt: minutesAgo(26),
        durationMs: 36 * 60_000,
        createdAt: minutesAgo(62),
        updatedAt: minutesAgo(26),
      },
      {
        nodeRunId: "nr-human-3",
        runId: "mock-human-node",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "verify",
        attempt: 1,
        sequence: 3,
        executorType: "ts",
        status: "completed",
        finalAction: "pipeline_next",
        outputSummary: "Verify 通过：unit 142/142，e2e 18/18，无回归。",
        inputContext: { changedFiles: ["src/rollout.ts", "tests/rollout.test.ts"] },
        stepState: {
          steps: {
            "create-env": { envId: "verify-mock-human-node" },
            "collect-info": { changedFileCount: 2, checks: ["unit", "e2e"] },
          },
        },
        pollCount: 1,
        reminderSent: false,
        startedAt: minutesAgo(26),
        finishedAt: minutesAgo(10),
        durationMs: 16 * 60_000,
        createdAt: minutesAgo(26),
        updatedAt: minutesAgo(10),
      },
      {
        nodeRunId: "nr-human-4",
        runId: "mock-human-node",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "approve",
        attempt: 1,
        sequence: 4,
        executorType: "human",
        status: "waiting_human",
        inputContext: { prNumber: 409, checks: ["unit", "e2e"] },
        stepState: {},
        pollCount: 0,
        reminderSent: false,
        humanWait: {
          kind: "approval",
          summary: [
            "### 发布前检查摘要",
            "- PR #409 已完成代码实现与自测（涉及 2 个核心文件，无数据库 Schema 变更）",
            "- `Verify` 阶段：单元测试 142/142、E2E 18/18 全部通过",
            "- 回滚方案：关闭 `ROLLOUT_GATE_ENABLED` 环境变量即可秒级回退",
            "",
            "请确认下方灰度策略与通知设置，确认无误后直接点击「批准」即可触发发布；如需修改代码可点击「驳回」退回上游节点。",
          ].join("\n"),
          proposal: {
            action: "next",
            recordId: "act-human-3",
            fields: DELIVERY_NODES[3]!.fields,
          },
        },
        startedAt: minutesAgo(10),
        createdAt: minutesAgo(10),
        updatedAt: minutesAgo(10),
      },
    ],
    cleanups: [
      {
        key: "cln_mock_1",
        runId: "mock-human-node",
        projectId: PROJECT_ID,
        cleanupName: "releaseVerifyEnv",
        status: "pending",
        attempts: 0,
        sequence: 1,
        registeredBy: "verify",
        data: { envId: "verify-mock-human-node" },
        logs: [],
        createdAt: minutesAgo(25),
        updatedAt: minutesAgo(25),
      },
    ],
    actionCount: 3,
  };

  // 3. Agent node manual gate approval (Approve / Revise / Reject)
  const runAgentApproval: PipelineRunDetail = {
    run: {
      id: 106,
      runId: "mock-agent-approval",
      projectId: PROJECT_ID,
      pipelineId: PIPELINE_ID,
      pipelineVersion: 2,
      externalKey: "PROJ-405",
      title: "[Mock] Agent 节点人工关卡审批（批准 / 修改 / 驳回）",
      description:
        "验证 Agent 节点到达 `gate: manual` 时顶部折叠条展示批准、要求修改、驳回三个入口。",
      data: {},
      metadata: { mockScenario: "agent-approval" },
      currentNodeId: "design",
      status: "waiting_human",
      branchName: "feat/proj-405-gate-review",
      workspaceStatus: "active",
      loopCounts: {},
      statusSummary: "Design 节点已产出技术方案，等待人工审批进入 Implement 阶段。",
      activeNodeRunId: "nr-agent-approval-1",
      latestNodeOutputs: {},
      createdBy: "studio:user",
      stateVersion: 3,
      createdAt: minutesAgo(50),
      updatedAt: minutesAgo(12),
    },
    revision: rev,
    nodeRuns: [
      {
        nodeRunId: "nr-agent-approval-1",
        runId: "mock-agent-approval",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "design",
        attempt: 1,
        sequence: 1,
        executorType: "agent",
        status: "waiting_human",
        sessionId: sesAgentApproval.sessionId,
        inputContext: {},
        stepState: {},
        pollCount: 0,
        reminderSent: false,
        humanWait: {
          kind: "approval",
          summary: [
            "Design 方案已准备就绪，建议直接进入 `Implement` 阶段：",
            "",
            "1. 拆分 `HumanWaitBar` 为顶部固定条 + 浮层详情面板，零重排风险",
            "2. `HumanNode` 主画布内联表单与按钮，去掉二次弹窗",
            "3. `RunActionDialog` 将多行说明移入独立滚动区，并放宽至 `max-w-2xl`",
            "",
            "如对任意细节有调整意见，可点击「要求修改」让 Agent 直接在当前 Session 内迭代。",
          ].join("\n"),
          proposal: { action: "next", recordId: "act-ap-1" },
        },
        startedAt: minutesAgo(50),
        createdAt: minutesAgo(50),
        updatedAt: minutesAgo(12),
      },
    ],
    cleanups: [],
    actionCount: 1,
  };

  // 4. TypeScript code node waiting for ctx.ask input
  const runTsAsk: PipelineRunDetail = {
    run: {
      id: 105,
      runId: "mock-ts-ask",
      projectId: PROJECT_ID,
      pipelineId: PIPELINE_ID,
      pipelineVersion: 2,
      externalKey: "PROJ-401",
      title: "[Mock] Code 节点 ctx.ask 等待补充信息 + 日志流",
      description: "验证 `ts` 代码节点调用 `ctx.ask` 暂停后的顶部折叠条、日志视图与表单弹窗。",
      data: {
        changedFiles: ["web/src/ui/Markdown.tsx", "web/src/features/pipelines/HumanWaitBar.tsx"],
      },
      metadata: { mockScenario: "ts-ask" },
      currentNodeId: "verify",
      status: "waiting_human",
      branchName: "feat/proj-401-verify-ask",
      workspaceStatus: "active",
      loopCounts: {},
      statusSummary: "Verify 节点正在等待确认需要执行的校验套件。",
      activeNodeRunId: "nr-ts-ask-3",
      latestNodeOutputs: {},
      createdBy: "studio:user",
      stateVersion: 5,
      createdAt: minutesAgo(65),
      updatedAt: minutesAgo(8),
    },
    revision: rev,
    nodeRuns: [
      {
        nodeRunId: "nr-ts-ask-1",
        runId: "mock-ts-ask",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "design",
        attempt: 1,
        sequence: 1,
        executorType: "agent",
        status: "completed",
        finalAction: "pipeline_next",
        outputSummary: "设计已确认。",
        inputContext: {},
        stepState: {},
        pollCount: 0,
        reminderSent: false,
        startedAt: minutesAgo(65),
        finishedAt: minutesAgo(48),
        durationMs: 17 * 60_000,
        createdAt: minutesAgo(65),
        updatedAt: minutesAgo(48),
      },
      {
        nodeRunId: "nr-ts-ask-2",
        runId: "mock-ts-ask",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "implement",
        attempt: 1,
        sequence: 2,
        executorType: "agent",
        status: "completed",
        finalAction: "pipeline_next",
        outputSummary: "代码已提交。",
        inputContext: {},
        stepState: {},
        pollCount: 0,
        reminderSent: false,
        startedAt: minutesAgo(48),
        finishedAt: minutesAgo(14),
        durationMs: 34 * 60_000,
        createdAt: minutesAgo(48),
        updatedAt: minutesAgo(14),
      },
      {
        nodeRunId: "nr-ts-ask-3",
        runId: "mock-ts-ask",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "verify",
        attempt: 1,
        sequence: 3,
        executorType: "ts",
        status: "waiting_human",
        inputContext: {
          changedFiles: ["web/src/ui/Markdown.tsx", "web/src/features/pipelines/HumanWaitBar.tsx"],
        },
        stepState: {
          steps: {
            "inspect-diff": { files: 2, linesChanged: 184 },
          },
        },
        pollCount: 0,
        reminderSent: false,
        humanWait: {
          kind: "input",
          askKey: "verify-scope",
          summary: "请选择本次变更需要运行的检查项",
          question: [
            "检测到本次变更修改了 2 个前端核心组件文件：",
            "- `web/src/ui/Markdown.tsx`",
            "- `web/src/features/pipelines/HumanWaitBar.tsx`",
            "",
            "请选择本次 `Verify` 阶段需要执行的校验集合（选中 `e2e` 会额外拉起临时预览环境，预计多耗时 4 分钟）。",
          ].join("\n"),
          fields: [
            {
              name: "checks",
              label: "需要运行的检查项",
              type: "multi_select",
              options: ["unit", "typecheck", "lint", "e2e"],
              defaultValue: ["unit", "typecheck", "lint"],
              required: true,
            },
            {
              name: "timeoutMinutes",
              label: "超时阈值（分钟）",
              type: "number",
              min: 5,
              max: 60,
              integer: true,
              defaultValue: 15,
              required: true,
            },
          ],
        },
        startedAt: minutesAgo(14),
        createdAt: minutesAgo(14),
        updatedAt: minutesAgo(8),
      },
    ],
    cleanups: [],
    actionCount: 3,
  };

  // 5. Loop-limit approval (proposal.action === "prev")
  const runLoopLimit: PipelineRunDetail = {
    run: {
      id: 104,
      runId: "mock-loop-limit",
      projectId: PROJECT_ID,
      pipelineId: PIPELINE_ID,
      pipelineVersion: 2,
      externalKey: "PROJ-398",
      title: "[Mock] 循环上限人工确认（退回上游节点）",
      description: "验证达到 `maxLoops` 后触发人工确认退回的场景。",
      data: {},
      metadata: { mockScenario: "loop-limit" },
      currentNodeId: "implement",
      status: "waiting_human",
      branchName: "feat/proj-398-loop-check",
      workspaceStatus: "active",
      loopCounts: { "implement->design": 3 },
      statusSummary: "Implement 请求退回 Design，但已触发循环上限（3/3）。",
      activeNodeRunId: "nr-loop-2",
      latestNodeOutputs: {},
      createdBy: "studio:user",
      stateVersion: 9,
      createdAt: minutesAgo(120),
      updatedAt: minutesAgo(9),
    },
    revision: rev,
    nodeRuns: [
      {
        nodeRunId: "nr-loop-1",
        runId: "mock-loop-limit",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "design",
        attempt: 1,
        sequence: 1,
        executorType: "agent",
        status: "completed",
        finalAction: "pipeline_next",
        outputSummary: "初版设计输出。",
        inputContext: {},
        stepState: {},
        pollCount: 0,
        reminderSent: false,
        startedAt: minutesAgo(120),
        finishedAt: minutesAgo(95),
        durationMs: 25 * 60_000,
        createdAt: minutesAgo(120),
        updatedAt: minutesAgo(95),
      },
      {
        nodeRunId: "nr-loop-2",
        runId: "mock-loop-limit",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "implement",
        attempt: 3,
        sequence: 2,
        executorType: "agent",
        status: "waiting_human",
        sessionId: sesLoopImpl.sessionId,
        inputContext: {},
        stepState: {},
        pollCount: 0,
        reminderSent: false,
        humanWait: {
          kind: "approval",
          summary:
            "实现阶段发现上游接口契约仍有字段冲突：\n- `POST /respond` 期望 `values` 为对象\n- 当前 Schema 定义缺少可空声明\n\n建议再次退回 `Design` 补充契约定义，或由人工直接介入修订。",
          proposal: {
            action: "prev",
            recordId: "act-loop-3",
            targetNodeId: "design",
            loop: { edge: "implement->design", count: 3, max: 3 },
          },
        },
        startedAt: minutesAgo(35),
        createdAt: minutesAgo(35),
        updatedAt: minutesAgo(9),
      },
    ],
    cleanups: [],
    actionCount: 2,
  };

  // 6. Failed code node (danger top bar + retry dialog with preserveStepState)
  const runFailed: PipelineRunDetail = {
    run: {
      id: 103,
      runId: "mock-failed",
      projectId: PROJECT_ID,
      pipelineId: PIPELINE_ID,
      pipelineVersion: 2,
      externalKey: "PROJ-395",
      title: "[Mock] 失败节点重试（含多行报错堆栈）",
      description:
        "验证 `failed` 状态顶部红色折叠条、展开错误详情及带「保留已完成步骤」的重试弹窗。",
      data: {},
      metadata: { mockScenario: "failed" },
      currentNodeId: "verify",
      status: "failed",
      branchName: "feat/proj-395-retry",
      workspaceStatus: "active",
      loopCounts: {},
      statusSummary: "Verify 阶段执行 E2E 测试超时退出（exit code 1）。",
      activeNodeRunId: "nr-failed-1",
      latestNodeOutputs: {},
      createdBy: "studio:user",
      stateVersion: 4,
      createdAt: minutesAgo(90),
      updatedAt: minutesAgo(15),
    },
    revision: rev,
    nodeRuns: [
      {
        nodeRunId: "nr-failed-1",
        runId: "mock-failed",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "verify",
        attempt: 1,
        sequence: 1,
        executorType: "ts",
        status: "failed",
        errorMessage: [
          "Error: E2E preview container did not become healthy within 120s",
          "  at waitForHealth (pipelines/handlers/verify.ts:68:13)",
          "  at verifyHandler.run (pipelines/handlers/verify.ts:49:5)",
          "",
          "Last health check response: 502 Bad Gateway (upstream 127.0.0.1:7070 refused connection)",
        ].join("\n"),
        inputContext: {},
        stepState: {
          steps: {
            "create-env": { envId: "verify-mock-failed" },
          },
        },
        pollCount: 0,
        reminderSent: false,
        startedAt: minutesAgo(22),
        finishedAt: minutesAgo(15),
        durationMs: 7 * 60_000,
        createdAt: minutesAgo(22),
        updatedAt: minutesAgo(15),
      },
    ],
    cleanups: [],
    actionCount: 1,
  };

  // 7. Waiting (polling external condition)
  const runWaiting: PipelineRunDetail = {
    run: {
      id: 102,
      runId: "mock-waiting",
      projectId: PROJECT_ID,
      pipelineId: PIPELINE_ID,
      pipelineVersion: 2,
      externalKey: "PROJ-392",
      title: "[Mock] 外部条件轮询等待（立即检查）",
      description: "验证 `waiting` 状态顶部蓝色提示条与「立即检查」按钮。",
      data: {},
      metadata: { mockScenario: "waiting" },
      currentNodeId: "verify",
      status: "waiting",
      branchName: "feat/proj-392-ci-wait",
      workspaceStatus: "active",
      loopCounts: {},
      statusSummary:
        "等待 GitHub Actions CI 工作流 `checks / build-and-test` 完成（每 30 秒轮询一次）。",
      activeNodeRunId: "nr-waiting-1",
      latestNodeOutputs: {},
      createdBy: "studio:user",
      stateVersion: 2,
      createdAt: minutesAgo(30),
      updatedAt: minutesAgo(1),
    },
    revision: rev,
    nodeRuns: [
      {
        nodeRunId: "nr-waiting-1",
        runId: "mock-waiting",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "verify",
        attempt: 1,
        sequence: 1,
        executorType: "ts",
        status: "waiting",
        inputContext: {},
        stepState: {
          waits: { "ci-green": { workflowRunId: 981231, status: "in_progress" } },
        },
        pollCount: 4,
        nextPollAt: minutesFromNow(1),
        reminderSent: false,
        startedAt: minutesAgo(12),
        createdAt: minutesAgo(12),
        updatedAt: minutesAgo(1),
      },
    ],
    cleanups: [],
    actionCount: 1,
  };

  // 8. Completed run
  const runCompleted: PipelineRunDetail = {
    run: {
      id: 101,
      runId: "mock-completed",
      projectId: PROJECT_ID,
      pipelineId: PIPELINE_ID,
      pipelineVersion: 2,
      externalKey: "PROJ-388",
      externalUrl: "https://github.com/example/demo-studio/pull/388",
      title: "[Mock] 已完成运行（含完整历史与已完成 Human 节点）",
      description: "展示运行结束后的 Overview、Deliverables 与已完成 `human` 节点决策视图。",
      data: { prNumber: 388, prUrl: "https://github.com/example/demo-studio/pull/388" },
      metadata: { mockScenario: "completed" },
      currentNodeId: "approve",
      status: "completed",
      branchName: "feat/proj-388-done",
      workspaceStatus: "cleaned",
      loopCounts: {},
      statusSummary: "发布审批通过并完成全量上线。",
      outcome: {
        kind: "completed",
        nodeId: "approve",
        action: "human_approve",
        actorType: "human",
        actorId: "studio:user",
        summary: "已按 canary (10%) 策略批准上线，观察无异常后自动全量。",
        at: minutesAgo(95),
      },
      latestNodeOutputs: {},
      createdBy: "studio:user",
      stateVersion: 10,
      createdAt: minutesAgo(180),
      finishedAt: minutesAgo(95),
      updatedAt: minutesAgo(95),
    },
    revision: rev,
    nodeRuns: [
      {
        nodeRunId: "nr-done-1",
        runId: "mock-completed",
        projectId: PROJECT_ID,
        pipelineId: PIPELINE_ID,
        nodeId: "approve",
        attempt: 1,
        sequence: 1,
        executorType: "human",
        status: "completed",
        finalAction: "human_approve",
        outputSummary:
          "已批准按 **canary (10%)** 放量：\n- 监控告警群已通知\n- 30 分钟内错误率 0%，已切换至全量。",
        inputContext: {},
        stepState: {},
        pollCount: 0,
        reminderSent: false,
        startedAt: minutesAgo(110),
        finishedAt: minutesAgo(95),
        durationMs: 15 * 60_000,
        createdAt: minutesAgo(110),
        updatedAt: minutesAgo(95),
      },
    ],
    cleanups: [
      {
        key: "cln_done_1",
        runId: "mock-completed",
        projectId: PROJECT_ID,
        cleanupName: "releaseVerifyEnv",
        status: "done",
        attempts: 1,
        sequence: 1,
        registeredBy: "verify",
        data: { envId: "verify-mock-completed" },
        logs: [
          {
            level: "info",
            message: "Released verification environment verify-mock-completed",
            createdAt: minutesAgo(94),
          },
        ],
        finishedAt: minutesAgo(94),
        createdAt: minutesAgo(120),
        updatedAt: minutesAgo(94),
      },
    ],
    actionCount: 1,
  };

  const pipelineRuns: Record<string, PipelineRunDetail> = {
    [runAgentInput.run.runId]: runAgentInput,
    [runHumanApprove.run.runId]: runHumanApprove,
    [runAgentApproval.run.runId]: runAgentApproval,
    [runTsAsk.run.runId]: runTsAsk,
    [runLoopLimit.run.runId]: runLoopLimit,
    [runFailed.run.runId]: runFailed,
    [runWaiting.run.runId]: runWaiting,
    [runCompleted.run.runId]: runCompleted,
  };

  const pipelineActions: Record<string, PipelineActionRecord[]> = {
    "mock-agent-input": [
      {
        recordId: "act-ai-1",
        runId: "mock-agent-input",
        projectId: PROJECT_ID,
        nodeId: "design",
        fromNodeId: "design",
        nodeRunId: "nr-agent-input-1",
        attempt: 1,
        sequence: 1,
        fromStatus: "running",
        toStatus: "waiting_human",
        action: "pipeline_request_input",
        actorType: "agent",
        actorId: "codex",
        result: {},
        context: {
          summary: "需要确认兼容策略与发布范围",
          question:
            "在继续产出最终实现方案前，有 4 个关键业务边界需要确认：\n1. 旧版 Token 兼容期\n2. 首批验证环境\n3. 超时失败降级策略\n4. 上线窗口与其他约束",
        },
        createdAt: minutesAgo(5),
      },
    ],
    "mock-human-node": [
      {
        recordId: "act-human-1",
        runId: "mock-human-node",
        projectId: PROJECT_ID,
        nodeId: "design",
        fromNodeId: "design",
        nodeRunId: "nr-human-1",
        toNodeId: "implement",
        attempt: 1,
        sequence: 1,
        fromStatus: "running",
        toStatus: "running",
        action: "pipeline_next",
        actorType: "agent",
        actorId: "codex",
        result: {},
        context: { summary: "设计方案已通过评审。" },
        createdAt: minutesAgo(62),
      },
      {
        recordId: "act-human-2",
        runId: "mock-human-node",
        projectId: PROJECT_ID,
        nodeId: "implement",
        fromNodeId: "implement",
        nodeRunId: "nr-human-2",
        toNodeId: "verify",
        attempt: 1,
        sequence: 2,
        fromStatus: "running",
        toStatus: "running",
        action: "pipeline_next",
        actorType: "agent",
        actorId: "codex",
        result: {},
        context: {
          summary: "完成灰度开关实现。",
          data: {
            prNumber: 409,
            prUrl: "https://github.com/example/demo-studio/pull/409",
            branch: "feat/proj-409-rollout-flag",
          },
        },
        createdAt: minutesAgo(26),
      },
      {
        recordId: "act-human-3",
        runId: "mock-human-node",
        projectId: PROJECT_ID,
        nodeId: "verify",
        fromNodeId: "verify",
        nodeRunId: "nr-human-3",
        toNodeId: "approve",
        attempt: 1,
        sequence: 3,
        fromStatus: "running",
        toStatus: "waiting_human",
        action: "pipeline_next",
        actorType: "ts",
        actorId: "verifyHandler",
        result: {},
        context: { summary: "全部检查通过，移交发布审批。" },
        createdAt: minutesAgo(10),
      },
    ],
    "mock-agent-approval": [
      {
        recordId: "act-ap-1",
        runId: "mock-agent-approval",
        projectId: PROJECT_ID,
        nodeId: "design",
        fromNodeId: "design",
        nodeRunId: "nr-agent-approval-1",
        toNodeId: "implement",
        attempt: 1,
        sequence: 1,
        fromStatus: "running",
        toStatus: "waiting_human",
        action: "pipeline_next",
        actorType: "agent",
        actorId: "codex",
        result: {},
        context: { summary: "Design 方案已完成，等待人工门禁审批。" },
        createdAt: minutesAgo(12),
      },
    ],
    "mock-ts-ask": [
      {
        recordId: "act-ts-1",
        runId: "mock-ts-ask",
        projectId: PROJECT_ID,
        nodeId: "verify",
        fromNodeId: "verify",
        nodeRunId: "nr-ts-ask-3",
        attempt: 1,
        sequence: 1,
        fromStatus: "running",
        toStatus: "waiting_human",
        action: "pipeline_request_input",
        actorType: "ts",
        actorId: "verifyHandler",
        result: {},
        context: {
          summary: "请选择本次变更需要运行的检查项",
          question: "检测到前端核心组件变更，请确认需要运行的校验套件与超时阈值。",
        },
        createdAt: minutesAgo(8),
      },
    ],
    "mock-loop-limit": [
      {
        recordId: "act-loop-3",
        runId: "mock-loop-limit",
        projectId: PROJECT_ID,
        nodeId: "implement",
        fromNodeId: "implement",
        nodeRunId: "nr-loop-2",
        toNodeId: "design",
        attempt: 3,
        sequence: 1,
        fromStatus: "running",
        toStatus: "waiting_human",
        action: "system_loop_breaker",
        actorType: "system",
        result: {},
        context: { reason: "Edge implement->design reached loop limit (3/3)." },
        createdAt: minutesAgo(9),
      },
    ],
    "mock-failed": [
      {
        recordId: "act-fail-1",
        runId: "mock-failed",
        projectId: PROJECT_ID,
        nodeId: "verify",
        fromNodeId: "verify",
        nodeRunId: "nr-failed-1",
        attempt: 1,
        sequence: 1,
        fromStatus: "running",
        toStatus: "failed",
        action: "pipeline_fail",
        actorType: "ts",
        actorId: "verifyHandler",
        result: {},
        context: { reason: "E2E preview container did not become healthy within 120s" },
        createdAt: minutesAgo(15),
      },
    ],
    "mock-waiting": [],
    "mock-completed": [
      {
        recordId: "act-done-1",
        runId: "mock-completed",
        projectId: PROJECT_ID,
        nodeId: "approve",
        fromNodeId: "approve",
        nodeRunId: "nr-done-1",
        attempt: 1,
        sequence: 1,
        fromStatus: "waiting_human",
        toStatus: "completed",
        action: "human_approve",
        actorType: "human",
        actorId: "studio:user",
        result: {},
        context: {
          summary: "批准按 canary (10%) 发布",
          data: { rollout: "canary (10%)", notifyOnCall: true },
        },
        createdAt: minutesAgo(95),
      },
    ],
  };

  const nodeLogs: Record<string, PipelineNodeLogRecord[]> = {
    "nr-ts-ask-3": [
      {
        nodeRunId: "nr-ts-ask-3",
        runId: "mock-ts-ask",
        projectId: PROJECT_ID,
        sequence: 1,
        level: "info",
        message: "Started verifyHandler for feat/proj-401-verify-ask",
        fields: { changedFiles: 2 },
        createdAt: minutesAgo(14),
      },
      {
        nodeRunId: "nr-ts-ask-3",
        runId: "mock-ts-ask",
        projectId: PROJECT_ID,
        sequence: 2,
        level: "info",
        message: "Completed step inspect-diff",
        fields: { linesChanged: 184 },
        createdAt: minutesAgo(12),
      },
      {
        nodeRunId: "nr-ts-ask-3",
        runId: "mock-ts-ask",
        projectId: PROJECT_ID,
        sequence: 3,
        level: "warn",
        message: "Paused at ctx.ask('verify-scope'): waiting for human input",
        fields: { askKey: "verify-scope" },
        createdAt: minutesAgo(8),
      },
    ],
    "nr-failed-1": [
      {
        nodeRunId: "nr-failed-1",
        runId: "mock-failed",
        projectId: PROJECT_ID,
        sequence: 1,
        level: "info",
        message: "Created temporary preview env verify-mock-failed",
        createdAt: minutesAgo(21),
      },
      {
        nodeRunId: "nr-failed-1",
        runId: "mock-failed",
        projectId: PROJECT_ID,
        sequence: 2,
        level: "error",
        message: "Health check failed after 120s: 502 Bad Gateway",
        fields: { envId: "verify-mock-failed", attempts: 24 },
        createdAt: minutesAgo(15),
      },
    ],
    "nr-waiting-1": [
      {
        nodeRunId: "nr-waiting-1",
        runId: "mock-waiting",
        projectId: PROJECT_ID,
        sequence: 1,
        level: "info",
        message: "Waiting for GitHub Actions workflow #981231 to finish",
        fields: { pollCount: 4 },
        createdAt: minutesAgo(1),
      },
    ],
  };

  const pipelines: Record<string, PipelineSummary[]> = {
    [PROJECT_ID]: [
      {
        id: PIPELINE_ID,
        name: "Feature Delivery",
        description:
          "Mock pipeline showcasing Design (Agent + manual gate), Implement (Agent), Verify (TS + ctx.ask), and Release Approval (Human node).",
        enabled: true,
        currentVersion: 2,
        currentTopologyHash: rev.topologyHash,
        nodes: DELIVERY_NODES,
        activeVersions: [
          {
            version: 2,
            nodes: DELIVERY_NODES,
            activeRunCount: 7,
            totalRunCount: 8,
          },
        ],
      },
    ],
  };

  const tasks: Record<string, TaskDefinition[]> = {
    [PROJECT_ID]: [
      {
        taskId: "daily-health-digest",
        taskKey: `${PROJECT_ID}:daily-health-digest`,
        projectId: PROJECT_ID,
        name: "Daily Health Digest",
        description: "Summarizes overnight pipeline runs and failed checks.",
        cron: "0 9 * * *",
        timezone: "Asia/Shanghai",
        enabled: true,
        isScheduled: true,
        nextRun: minutesFromNow(180),
        filePath: "projects/demo-studio/tasks/daily-health-digest.ts",
        sourceFormat: "typescript",
        executor: "ts",
        promptTemplate: "",
      },
    ],
  };

  const taskExecutions: TaskExecutionRecord[] = [
    {
      id: 1,
      executionId: "exec-mock-1",
      projectId: PROJECT_ID,
      taskId: "daily-health-digest",
      taskKey: `${PROJECT_ID}:daily-health-digest`,
      taskType: "project_task",
      status: "success",
      startedAt: minutesAgo(300),
      finishedAt: minutesAgo(299),
      durationMs: 4200,
      createdAt: minutesAgo(300),
    },
  ];

  const taskExecutionLogs: Record<string, TaskExecutionLogRecord[]> = {
    "exec-mock-1": [
      {
        executionId: "exec-mock-1",
        projectId: PROJECT_ID,
        taskKey: `${PROJECT_ID}:daily-health-digest`,
        sequence: 1,
        level: "info",
        message: "Collected 8 pipeline runs and 5 sessions.",
        createdAt: minutesAgo(300),
      },
    ],
  };

  const jobs: ScheduledJobRecord[] = [
    {
      id: 1,
      jobId: "job-mock-1",
      projectId: PROJECT_ID,
      sessionId: sesStandalone.sessionId,
      name: "Follow up on canary metrics",
      prompt: "Check 5xx error rate and latency after canary rollout.",
      delayMinutes: 30,
      status: 1,
      triggerAt: minutesFromNow(22),
      metadata: { source: "mock" },
      createdAt: minutesAgo(8),
      updatedAt: minutesAgo(8),
    },
  ];

  const mem1: MemoryView = {
    hash: "mem_mock_pipeline_ui",
    title: "Pipeline human wait UI uses top overlay banner + inline human form",
    body: "Agent and code nodes show a fixed-height top bar whose expanded details float above the conversation/log stream without triggering reflow. Pure human nodes render their decision form inline in the main canvas.",
    keywords: ["pipeline-ui", "web-studio"],
    categories: { "pipeline-ui": "frontend", "web-studio": "frontend" },
    status: "active",
    version: 1,
    createdAt: minutesAgo(120),
    updatedAt: minutesAgo(15),
    related: [],
  };

  const memory: Record<string, MockMemoryData> = {
    [PROJECT_ID]: {
      tree: {
        memories: { active: 1, archived: 0 },
        categories: [
          {
            name: "frontend",
            description: "Web Studio UI conventions and architecture notes",
            aliases: ["ui", "web"],
            keywordCount: 2,
            memoryCount: 1,
            keywords: [
              {
                name: "pipeline-ui",
                description: "Pipeline run page layout & human wait interactions",
                aliases: ["human-wait"],
                memoryCount: 1,
              },
              {
                name: "web-studio",
                description: "General Studio conventions",
                aliases: [],
                memoryCount: 1,
              },
            ],
          },
        ],
      },
      details: { [mem1.hash]: mem1 },
      revisions: {
        [mem1.hash]: [
          {
            id: 1,
            hash: mem1.hash,
            version: 1,
            op: "create",
            reason: "Initial mock memory entry",
            snapshot: {
              title: mem1.title,
              body: mem1.body,
              keywords: mem1.keywords,
              status: mem1.status,
            },
            source: { originKind: "session", originId: sesStandalone.sessionId },
            createdAt: mem1.createdAt,
          },
        ],
      },
      metrics: {
        days: 7,
        since: minutesAgo(7 * 1440),
        health: {
          categories: 1,
          keywords: 2,
          memories: { active: 1, archived: 0 },
          dormant: [],
          noisy: [],
          singleMemoryKeywordRate: 1,
        },
        lookup: {
          turns: 12,
          searches: 6,
          reads: 8,
          browses: { root: 2, category: 2, keyword: 1 },
          readsBy: { browse: 3, direct: 2, search: 3 },
          searchAdoptionRate: 0.5,
          zeroResultSearches: 0,
          zeroResultRate: 0,
          recentZeroResultQueries: [],
        },
        writes: {
          created: 1,
          updated: 0,
          forgotten: 0,
          duplicateSuspects: 0,
          duplicateSuspectRate: 0,
        },
      },
    },
  };

  const daily = Array.from({ length: 7 }, (_, i) => {
    const dayOffset = 6 - i;
    const input = 18000 + i * 3200;
    const cacheRead = Math.round(input * 0.62);
    const output = 2400 + i * 400;
    return {
      date: daysAgoDate(dayOffset),
      inputTokens: input,
      cacheReadTokens: cacheRead,
      cacheWriteTokens: 1200,
      outputTokens: output,
      reasoningTokens: 800,
      totalTokens: input + output,
      cacheHitRate: 0.62,
      turnCount: 6 + i,
      taskSuccess: 2,
      taskFailed: i === 2 ? 1 : 0,
      pipelineCompleted: 1 + (i % 2),
      pipelineFailed: i === 5 ? 1 : 0,
    };
  });

  const metrics: Record<string, ProjectMetrics> = {
    [PROJECT_ID]: {
      range: "7d",
      days: 7,
      tz: "UTC",
      since: daysAgoDate(6),
      generatedAt: new Date().toISOString(),
      daily,
      summary: {
        inputTokens: daily.reduce((s, d) => s + d.inputTokens, 0),
        cacheReadTokens: daily.reduce((s, d) => s + d.cacheReadTokens, 0),
        cacheWriteTokens: daily.reduce((s, d) => s + d.cacheWriteTokens, 0),
        outputTokens: daily.reduce((s, d) => s + d.outputTokens, 0),
        reasoningTokens: daily.reduce((s, d) => s + d.reasoningTokens, 0),
        totalTokens: daily.reduce((s, d) => s + d.totalTokens, 0),
        cacheHitRate: 0.62,
        turnCount: daily.reduce((s, d) => s + d.turnCount, 0),
        taskSuccess: 14,
        taskFailed: 1,
        taskTotal: 15,
        taskSuccessRate: 14 / 15,
        pipelineCompleted: 10,
        pipelineFailed: 1,
        pipelineTotal: 11,
      },
      byModel: [
        {
          model: "gpt-5.4",
          inputTokens: 162000,
          cacheReadTokens: 101000,
          cacheWriteTokens: 8400,
          outputTokens: 24800,
          reasoningTokens: 5600,
          totalTokens: 186800,
          cacheHitRate: 0.62,
          turnCount: 63,
        },
      ],
      bySource: [
        { source: "pipeline", sessionCount: 4, turnCount: 42, totalTokens: 132000 },
        { source: "studio", sessionCount: 1, turnCount: 21, totalTokens: 54800 },
      ],
    },
  };

  return {
    projects,
    runtimes,
    skills: {
      [PROJECT_ID]: [
        {
          id: "mock-skill",
          name: "pipeline-review",
          description: "Review pipeline definitions and human-wait prompts.",
          source: "project",
        },
      ],
    },
    tools: {
      [PROJECT_ID]: [
        {
          name: "pipeline_request_input",
          description: "Pause an agent node to request structured input from a human.",
          inputSchema: { type: "object" },
          source: "builtin",
          overridesBuiltin: false,
        },
      ],
    },
    hooks: {
      [PROJECT_ID]: [
        {
          id: "github-pr",
          name: "GitHub PR Hook",
          description: "Starts a feature-delivery run when a PR is labeled.",
          path: `/hooks/${PROJECT_ID}/github-pr`,
        },
      ],
    },
    listeners: {
      [PROJECT_ID]: [
        {
          id: "pipeline-alerts",
          name: "Pipeline Status Alerts",
          on: ["pipeline.run.changed"],
          stats: { delivered: 12, dropped: 0, failed: 0, skipped: 3 },
        },
      ],
    },
    sessions,
    sessionEvents,
    sessionArtifacts,
    pipelines,
    pipelineRuns,
    pipelineActions,
    nodeLogs,
    tasks,
    taskExecutions,
    taskExecutionLogs,
    jobs,
    memory,
    metrics,
  };
}

export function buildProjectOverview(state: MockState, projectId: string): ProjectOverview {
  const runs = Object.values(state.pipelineRuns)
    .map((d) => d.run)
    .filter((r) => r.projectId === projectId);
  const projectSessions = Object.values(state.sessions)
    .map((s) => s.session)
    .filter((s) => s.projectId === projectId);
  const projectJobs = state.jobs.filter((j) => j.projectId === projectId);
  const projectTasks = state.tasks[projectId] ?? [];

  const toRunAttention = (r: (typeof runs)[number]) => ({
    runId: r.runId,
    pipelineId: r.pipelineId,
    pipelineVersion: r.pipelineVersion,
    title: r.title,
    status: r.status,
    currentNodeId: r.currentNodeId,
    ...(r.statusSummary ? { statusSummary: r.statusSummary } : {}),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  });

  const activePipelineNodes = Object.values(state.pipelineRuns)
    .filter((d) => d.run.projectId === projectId && d.run.activeNodeRunId)
    .flatMap((d) => {
      const nr = d.nodeRuns.find((n) => n.nodeRunId === d.run.activeNodeRunId);
      if (!nr || nr.status === "completed" || nr.status === "cancelled" || nr.status === "failed") {
        return [];
      }
      return [
        {
          nodeRunId: nr.nodeRunId,
          runId: d.run.runId,
          pipelineId: d.run.pipelineId,
          nodeId: nr.nodeId,
          runTitle: d.run.title,
          executorType: nr.executorType,
          status: nr.status,
          ...(nr.startedAt ? { startedAt: nr.startedAt } : {}),
          ...(nr.nextPollAt ? { nextPollAt: nr.nextPollAt } : {}),
          updatedAt: nr.updatedAt,
        },
      ];
    });

  return {
    generatedAt: new Date().toISOString(),
    sessions: {
      total: projectSessions.length,
      active: projectSessions.filter((s) => s.status === "active").length,
      idle: projectSessions.filter((s) => s.status === "idle").length,
      suspended: projectSessions.filter((s) => s.status === "suspended").length,
      archived: projectSessions.filter((s) => s.status === "archived").length,
    },
    pipelines: {
      total: runs.length,
      running: runs.filter((r) => r.status === "running").length,
      waiting: runs.filter((r) => r.status === "waiting").length,
      waitingHuman: runs.filter((r) => r.status === "waiting_human").length,
      failed: runs.filter((r) => r.status === "failed").length,
      settling: runs.filter((r) => r.status === "settling").length,
      completed: runs.filter((r) => r.status === "completed").length,
      cancelled: runs.filter((r) => r.status === "cancelled").length,
    },
    tasks: {
      total: projectTasks.length,
      enabled: projectTasks.filter((t) => t.enabled).length,
    },
    scheduledJobs: {
      pending: projectJobs.filter((j) => j.status === 1).length,
    },
    attention: {
      waitingHumanRuns: runs.filter((r) => r.status === "waiting_human").map(toRunAttention),
      failedPipelineRuns: runs.filter((r) => r.status === "failed").map(toRunAttention),
      failedTaskExecutions: [],
    },
    live: {
      activeSessions: projectSessions
        .filter((s) => s.status === "active")
        .map((s) => ({
          sessionId: s.sessionId,
          title: s.title,
          status: s.status,
          runtime: s.runtime,
          model: s.model,
          source: s.source,
          lastActiveAt: s.lastActiveAt,
        })),
      activePipelineNodes,
      upcomingJobs: projectJobs
        .filter((j) => j.status === 1)
        .map((j) => ({
          jobId: j.jobId,
          name: j.name,
          sessionId: j.sessionId,
          delayMinutes: j.delayMinutes,
          triggerAt: j.triggerAt,
        })),
    },
  };
}
