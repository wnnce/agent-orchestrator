import type { RuntimeEvent } from "../../src/api/events";
import type {
  PipelineActionRecord,
  PipelineNodeRunRecord,
  PipelineRunDetail,
} from "../../src/api/types";
import { buildProjectOverview, createInitialMockState, type MockState } from "./fixtures";

export interface MockResult {
  status: number;
  body: unknown;
}

type JsonObject = Record<string, unknown>;

function ok(body: unknown, status = 200): MockResult {
  return { status, body };
}

function fail(status: number, error: string, message: string): MockResult {
  return { status, body: { error, message } };
}

function nowIso(): string {
  return new Date().toISOString();
}

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export class MockApiStore {
  private state: MockState;
  private seq = 500;
  private sessionSubscribers = new Map<string, Set<(event: RuntimeEvent) => void>>();

  constructor() {
    this.state = createInitialMockState();
  }

  reset(): void {
    this.state = createInitialMockState();
  }

  subscribeSession(sessionId: string, listener: (event: RuntimeEvent) => void): () => void {
    let set = this.sessionSubscribers.get(sessionId);
    if (!set) {
      set = new Set();
      this.sessionSubscribers.set(sessionId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.sessionSubscribers.delete(sessionId);
    };
  }

  private emitSessionEvent(sessionId: string, type: string, payload: JsonObject, turnId?: string) {
    const list = this.state.sessionEvents[sessionId] ?? [];
    const sequence = (list.at(-1)?.sequence ?? 0) + 1;
    const session = this.state.sessions[sessionId]?.session;
    const event: RuntimeEvent = {
      id: `evt_mock_${++this.seq}`,
      projectId: session?.projectId ?? this.state.projects[0]?.projectId ?? "demo-studio",
      sessionId,
      ...(turnId ? { turnId } : {}),
      sequence,
      runtime: session?.runtime ?? "codex",
      type,
      schemaVersion: 1,
      createdAt: nowIso(),
      payload,
    };
    this.state.sessionEvents[sessionId] = [...list, event];
    for (const listener of this.sessionSubscribers.get(sessionId) ?? []) {
      listener(event);
    }
  }

  private appendAction(
    runId: string,
    action: Omit<PipelineActionRecord, "recordId" | "createdAt" | "sequence" | "result">,
  ) {
    const existing = this.state.pipelineActions[runId] ?? [];
    const record: PipelineActionRecord = {
      ...action,
      recordId: `act_mock_${++this.seq}`,
      sequence: existing.length + 1,
      result: {},
      createdAt: nowIso(),
    };
    this.state.pipelineActions[runId] = [...existing, record];
    const detail = this.state.pipelineRuns[runId];
    if (detail) {
      detail.actionCount = this.state.pipelineActions[runId].length;
    }
    return record;
  }

  handle(method: string, rawUrl: string, rawBody?: unknown): MockResult | null {
    const url = new URL(rawUrl, "http://localhost");
    const pathname = url.pathname;
    const body = asObject(rawBody);
    const upper = method.toUpperCase();

    if (upper === "GET" && pathname === "/healthz") {
      return ok({ status: "ok", version: "0.0.0-mock" });
    }
    if (upper === "POST" && pathname === "/api/v1/__mock/reset") {
      this.reset();
      return ok({ ok: true });
    }
    if (!pathname.startsWith("/api/v1/")) return null;

    if (upper === "GET" && pathname === "/api/v1/projects") {
      return ok({ projects: this.state.projects });
    }
    if (upper === "GET" && pathname === "/api/v1/runtimes") {
      return ok({ runtimes: this.state.runtimes });
    }

    // Project-scoped GET/POST routes
    const projMatch = pathname.match(/^\/api\/v1\/projects\/([^/]+)\/(.+)$/);
    if (projMatch) {
      const projectId = decodeURIComponent(projMatch[1]!);
      const rest = projMatch[2]!;
      return this.handleProjectRoute(upper, projectId, rest, url.searchParams, body);
    }

    // Pipeline run routes
    const runMatch = pathname.match(/^\/api\/v1\/pipeline-runs\/([^/]+)(?:\/(.+))?$/);
    if (runMatch) {
      const runId = decodeURIComponent(runMatch[1]!);
      const action = runMatch[2];
      return this.handlePipelineRunRoute(upper, runId, action, body);
    }

    // Pipeline node logs
    const nodeLogMatch = pathname.match(/^\/api\/v1\/pipeline-node-runs\/([^/]+)\/logs$/);
    if (upper === "GET" && nodeLogMatch) {
      const nodeRunId = decodeURIComponent(nodeLogMatch[1]!);
      const afterSeq = Number(url.searchParams.get("afterSeq") ?? "0");
      const logs = (this.state.nodeLogs[nodeRunId] ?? []).filter((l) => l.sequence > afterSeq);
      return ok({ logs });
    }

    // Session routes
    if (upper === "GET" && pathname === "/api/v1/sessions") {
      const projectId = url.searchParams.get("projectId");
      const sessions = Object.values(this.state.sessions)
        .map((s) => s.session)
        .filter((s) => !projectId || s.projectId === projectId);
      return ok({ sessions });
    }

    const sesMatch = pathname.match(/^\/api\/v1\/sessions\/([^/]+)(?:\/(.+))?$/);
    if (sesMatch) {
      const sessionId = decodeURIComponent(sesMatch[1]!);
      const sub = sesMatch[2];
      return this.handleSessionRoute(upper, sessionId, sub, body);
    }

    // Scheduled jobs
    if (upper === "GET" && pathname === "/api/v1/scheduled-jobs") {
      const projectId = url.searchParams.get("projectId");
      const sessionId = url.searchParams.get("sessionId");
      const statusParam = url.searchParams.get("status");
      const jobs = this.state.jobs.filter((j) => {
        if (projectId && j.projectId !== projectId) return false;
        if (sessionId && j.sessionId !== sessionId) return false;
        if (statusParam !== null && j.status !== Number(statusParam)) return false;
        return true;
      });
      return ok({ jobs });
    }
    const cancelJobMatch = pathname.match(/^\/api\/v1\/scheduled-jobs\/([^/]+)\/cancel$/);
    if (upper === "POST" && cancelJobMatch) {
      const jobId = decodeURIComponent(cancelJobMatch[1]!);
      const job = this.state.jobs.find((j) => j.jobId === jobId);
      if (!job) return fail(404, "not_found", "Scheduled job not found");
      job.status = 3;
      job.updatedAt = nowIso();
      return ok({ job });
    }

    // Task executions & logs
    if (upper === "GET" && pathname === "/api/v1/tasks/executions") {
      const projectId = url.searchParams.get("projectId");
      const taskKey = url.searchParams.get("taskKey");
      const status = url.searchParams.get("status");
      const executions = this.state.taskExecutions.filter((e) => {
        if (projectId && e.projectId !== projectId) return false;
        if (taskKey && e.taskKey !== taskKey) return false;
        if (status && e.status !== status) return false;
        return true;
      });
      return ok({ executions, hasMore: false, nextBeforeId: null });
    }
    const execLogMatch = pathname.match(/^\/api\/v1\/tasks\/executions\/([^/]+)\/logs$/);
    if (upper === "GET" && execLogMatch) {
      const executionId = decodeURIComponent(execLogMatch[1]!);
      const level = url.searchParams.get("level");
      const logs = (this.state.taskExecutionLogs[executionId] ?? []).filter(
        (l) => !level || l.level === level,
      );
      return ok({
        logs,
        hasMore: false,
        nextAfterSeq: logs.at(-1)?.sequence ?? 0,
      });
    }

    return fail(404, "not_found", `Mock route not implemented: ${upper} ${pathname}`);
  }

  private handleProjectRoute(
    method: string,
    projectId: string,
    rest: string,
    query: URLSearchParams,
    body: JsonObject,
  ): MockResult {
    if (method === "GET" && rest === "overview") {
      return ok(buildProjectOverview(this.state, projectId));
    }
    if (method === "GET" && rest === "metrics") {
      const m = this.state.metrics[projectId];
      if (!m) return fail(404, "not_found", "Metrics not found");
      const range = query.get("range");
      return ok({ ...m, range: range === "14d" || range === "30d" ? range : "7d" });
    }
    if (method === "GET" && rest === "skills") {
      return ok({ skills: this.state.skills[projectId] ?? [] });
    }
    if (method === "GET" && rest === "tools") {
      return ok({ tools: this.state.tools[projectId] ?? [] });
    }
    if (method === "GET" && rest === "hooks") {
      return ok({ hooks: this.state.hooks[projectId] ?? [] });
    }
    if (method === "GET" && rest === "listeners") {
      return ok({ listeners: this.state.listeners[projectId] ?? [] });
    }
    if (method === "POST" && rest.startsWith("reload/")) {
      return ok({ ok: true, reloaded: rest.slice("reload/".length) });
    }
    if (method === "GET" && rest === "pipelines") {
      return ok({ pipelines: this.state.pipelines[projectId] ?? [] });
    }

    const runsMatch = rest.match(/^pipelines\/([^/]+)\/runs$/);
    if (runsMatch) {
      const pipelineId = decodeURIComponent(runsMatch[1]!);
      if (method === "GET") {
        const versionParam = query.get("version");
        const beforeId = query.get("beforeId");
        const limit = Number(query.get("limit") ?? "60");
        const runs = Object.values(this.state.pipelineRuns)
          .map((d) => d.run)
          .filter((r) => {
            if (r.projectId !== projectId || r.pipelineId !== pipelineId) return false;
            if (versionParam && r.pipelineVersion !== Number(versionParam)) return false;
            if (beforeId && typeof r.id === "number" && r.id >= Number(beforeId)) return false;
            return true;
          })
          .toSorted((a, b) => (b.id ?? 0) - (a.id ?? 0))
          .slice(0, limit);
        return ok({ runs });
      }
      if (method === "POST") {
        const pipeline = (this.state.pipelines[projectId] ?? []).find((p) => p.id === pipelineId);
        if (!pipeline) return fail(404, "not_found", "Pipeline not found");
        const runId = `mock-run-${++this.seq}`;
        const nodeRunId = `nr-${runId}-1`;
        const firstNode = pipeline.nodes[0]!;
        const now = nowIso();
        const detail: PipelineRunDetail = {
          run: {
            id: this.seq,
            runId,
            projectId,
            pipelineId,
            pipelineVersion: pipeline.currentVersion,
            title: asString(body.title) ?? `Mock Run ${this.seq}`,
            ...(asString(body.description) ? { description: asString(body.description) } : {}),
            ...(asString(body.externalKey) ? { externalKey: asString(body.externalKey) } : {}),
            ...(asString(body.externalUrl) ? { externalUrl: asString(body.externalUrl) } : {}),
            data: asObject(body.data),
            metadata: asObject(body.metadata),
            currentNodeId: firstNode.id,
            status: "waiting_human",
            workspaceStatus: "active",
            loopCounts: {},
            statusSummary: "Mock 新建运行：已暂停在首个节点等待补充信息。",
            activeNodeRunId: nodeRunId,
            latestNodeOutputs: {},
            createdBy: "studio:user",
            stateVersion: 1,
            createdAt: now,
            updatedAt: now,
          },
          revision: {
            projectId,
            pipelineId,
            version: pipeline.currentVersion,
            topologyHash: pipeline.currentTopologyHash,
            nodesSnapshot: pipeline.nodes,
            createdAt: now,
          },
          nodeRuns: [
            {
              nodeRunId,
              runId,
              projectId,
              pipelineId,
              nodeId: firstNode.id,
              attempt: 1,
              sequence: 1,
              executorType: firstNode.executor,
              status: "waiting_human",
              inputContext: asObject(body.data),
              stepState: {},
              pollCount: 0,
              reminderSent: false,
              humanWait: {
                kind: "input",
                summary: "请补充该新运行的初始需求说明",
                question:
                  "这是一个通过前端 Mock 创建的运行：\n1. 请确认需求背景\n2. 选择目标优先级",
                fields: [
                  {
                    name: "priority",
                    label: "优先级",
                    type: "select",
                    options: ["P0", "P1", "P2"],
                    defaultValue: "P1",
                    required: true,
                  },
                  {
                    name: "context",
                    label: "补充说明",
                    type: "textarea",
                    required: true,
                  },
                ],
              },
              startedAt: now,
              createdAt: now,
              updatedAt: now,
            },
          ],
          cleanups: [],
          actionCount: 0,
        };
        this.state.pipelineRuns[runId] = detail;
        this.state.pipelineActions[runId] = [];
        return ok({ run: detail.run }, 201);
      }
    }

    if (method === "POST" && rest === "sessions") {
      const sessionId = `ses-mock-${++this.seq}`;
      const now = nowIso();
      const route = {
        sessionId,
        projectId,
        projectRuntimeId: "rt_codex",
        runtimeSessionId: `fake_${sessionId}`,
        runtime: asString(body.runtime) ?? "codex",
        model: asString(body.model) ?? "gpt-5.4",
        reasoningEffort: asString(body.reasoningEffort) ?? "medium",
        status: "active" as const,
        title: asString(body.title) ?? `Mock Session ${this.seq}`,
        source: "studio",
        lastActiveAt: now,
        createdAt: now,
        updatedAt: now,
      };
      const proj =
        this.state.projects.find((p) => p.projectId === projectId) ?? this.state.projects[0]!;
      this.state.sessions[sessionId] = {
        project: {
          projectId: proj.projectId,
          displayName: proj.displayName,
          description: proj.description,
        },
        session: route,
        usage: null,
      };
      this.state.sessionEvents[sessionId] = [];
      return ok({ session: route }, 201);
    }

    if (method === "GET" && rest === "tasks") {
      return ok({ tasks: this.state.tasks[projectId] ?? [] });
    }
    const runTaskMatch = rest.match(/^tasks\/([^/]+)\/run$/);
    if (method === "POST" && runTaskMatch) {
      const taskId = decodeURIComponent(runTaskMatch[1]!);
      const executionId = `exec-mock-${++this.seq}`;
      const now = nowIso();
      this.state.taskExecutions.unshift({
        id: this.seq,
        executionId,
        projectId,
        taskId,
        taskKey: `${projectId}:${taskId}`,
        taskType: "project_task",
        status: "success",
        startedAt: now,
        finishedAt: now,
        durationMs: 320,
        createdAt: now,
      });
      return ok({ executionId });
    }

    if (rest.startsWith("memory/")) {
      return this.handleMemoryRoute(method, projectId, rest.slice("memory/".length), query, body);
    }

    return fail(404, "not_found", `Mock project route not implemented: ${method} ${rest}`);
  }

  private handlePipelineRunRoute(
    method: string,
    runId: string,
    action: string | undefined,
    body: JsonObject,
  ): MockResult {
    const detail = this.state.pipelineRuns[runId];
    if (!detail) return fail(404, "not_found", `Pipeline run "${runId}" not found`);

    if (method === "GET" && !action) return ok(detail);
    if (method === "GET" && action === "actions") {
      return ok({ actions: this.state.pipelineActions[runId] ?? [] });
    }
    if (method !== "POST" || !action) {
      return fail(404, "not_found", `Unsupported pipeline run route: ${method} ${action ?? ""}`);
    }

    const active = detail.nodeRuns.find((n) => n.nodeRunId === detail.run.activeNodeRunId);
    const prevStatus = detail.run.status;
    const prevNodeId = detail.run.currentNodeId;
    const now = nowIso();

    switch (action) {
      case "respond": {
        const values = asObject(body.values);
        if (active) {
          active.humanWait = undefined;
          active.status = "running";
          active.updatedAt = now;
          if (active.sessionId) {
            this.emitSessionEvent(active.sessionId, "turn.queued", {
              turnId: `turn_reply_${this.seq}`,
              input: `Human input submitted:\n\`\`\`json\n${JSON.stringify(values, null, 2)}\n\`\`\``,
            });
            this.emitSessionEvent(active.sessionId, "agent.message.completed", {
              itemId: `msg_reply_${this.seq}`,
              text: "已收到你补充的结构化信息（Mock 模拟），节点已恢复执行。",
            });
          }
        }
        detail.run.status = "running";
        detail.run.statusSummary = "已收到人工补充信息，节点继续执行中（Mock）。";
        detail.run.updatedAt = now;
        this.appendAction(runId, {
          runId,
          projectId: detail.run.projectId,
          nodeId: prevNodeId,
          fromNodeId: prevNodeId,
          ...(active ? { nodeRunId: active.nodeRunId } : {}),
          attempt: active?.attempt ?? 1,
          fromStatus: prevStatus,
          toStatus: detail.run.status,
          action: "human_respond",
          actorType: "human",
          actorId: asString(body.actorId) ?? "studio:user",
          context: { values },
        });
        return ok({ run: detail.run });
      }

      case "approve": {
        const note = asString(body.humanNote);
        const data = asObject(body.data);
        const nodes = detail.revision?.nodesSnapshot ?? [];
        const currentIndex = nodes.findIndex((n) => n.id === detail.run.currentNodeId);
        const nextNode = currentIndex >= 0 ? nodes[currentIndex + 1] : undefined;

        if (active) {
          active.humanWait = undefined;
          active.status = "completed";
          active.finalAction = "human_approve";
          active.finishedAt = now;
          active.updatedAt = now;
          active.outputSummary =
            note ??
            (Object.keys(data).length > 0
              ? `已批准并提交配置：${JSON.stringify(data)}`
              : "人工审批通过。");
        }

        if (nextNode) {
          const nextNodeRun: PipelineNodeRunRecord = {
            nodeRunId: `nr-${runId}-${detail.nodeRuns.length + 1}`,
            runId,
            projectId: detail.run.projectId,
            pipelineId: detail.run.pipelineId,
            nodeId: nextNode.id,
            attempt: 1,
            sequence: detail.nodeRuns.length + 1,
            executorType: nextNode.executor,
            status: nextNode.executor === "human" ? "waiting_human" : "running",
            inputContext: data,
            stepState: {},
            pollCount: 0,
            reminderSent: false,
            ...(nextNode.executor === "human"
              ? {
                  humanWait: {
                    kind: "approval" as const,
                    summary: "上游阶段已审批通过，等待最终发布确认。",
                    proposal: { action: "next" as const, fields: nextNode.fields },
                  },
                }
              : {}),
            startedAt: now,
            createdAt: now,
            updatedAt: now,
          };
          detail.nodeRuns.push(nextNodeRun);
          detail.run.currentNodeId = nextNode.id;
          detail.run.activeNodeRunId = nextNodeRun.nodeRunId;
          detail.run.status = nextNode.executor === "human" ? "waiting_human" : "running";
          detail.run.statusSummary = `已进入「${nextNode.name}」阶段（Mock）。`;
        } else {
          detail.run.status = "completed";
          detail.run.finishedAt = now;
          detail.run.statusSummary = active?.outputSummary ?? "运行已完成。";
          detail.run.outcome = {
            kind: "completed",
            nodeId: detail.run.currentNodeId,
            action: "human_approve",
            actorType: "human",
            actorId: asString(body.actorId) ?? "studio:user",
            summary: detail.run.statusSummary,
            at: now,
          };
        }
        detail.run.updatedAt = now;
        this.appendAction(runId, {
          runId,
          projectId: detail.run.projectId,
          nodeId: active?.nodeId ?? prevNodeId,
          fromNodeId: prevNodeId,
          ...(active ? { nodeRunId: active.nodeRunId } : {}),
          ...(nextNode ? { toNodeId: nextNode.id } : {}),
          attempt: active?.attempt ?? 1,
          fromStatus: prevStatus,
          toStatus: detail.run.status,
          action: "human_approve",
          actorType: "human",
          actorId: asString(body.actorId) ?? "studio:user",
          context: {
            ...(note ? { humanNote: note } : {}),
            ...(Object.keys(data).length > 0 ? { data } : {}),
          },
        });
        return ok({ run: detail.run });
      }

      case "revise": {
        const feedback = asString(body.feedback) ?? "";
        if (active) {
          active.humanWait = undefined;
          active.status = "running";
          active.updatedAt = now;
          if (active.sessionId) {
            this.emitSessionEvent(active.sessionId, "turn.queued", {
              turnId: `turn_revise_${this.seq}`,
              input: feedback,
            });
            this.emitSessionEvent(active.sessionId, "agent.message.completed", {
              itemId: `msg_revise_${this.seq}`,
              text: "已收到你的修改意见（Mock 模拟），正在调整方案。",
            });
          }
        }
        detail.run.status = "running";
        detail.run.statusSummary = "已发回修改意见，Agent 迭代中（Mock）。";
        detail.run.updatedAt = now;
        this.appendAction(runId, {
          runId,
          projectId: detail.run.projectId,
          nodeId: prevNodeId,
          fromNodeId: prevNodeId,
          ...(active ? { nodeRunId: active.nodeRunId } : {}),
          attempt: active?.attempt ?? 1,
          fromStatus: prevStatus,
          toStatus: detail.run.status,
          action: "human_revise",
          actorType: "human",
          actorId: asString(body.actorId) ?? "studio:user",
          context: { feedback },
        });
        return ok({ run: detail.run });
      }

      case "reject": {
        const reason = asString(body.reason) ?? "Rejected";
        const feedback = asString(body.feedback) ?? "";
        const targetNodeId = asString(body.targetNodeId);
        if (active) {
          active.humanWait = undefined;
          active.status = "completed";
          active.finalAction = "human_reject";
          active.outputSummary = `${reason}\n${feedback}`.trim();
          active.finishedAt = now;
          active.updatedAt = now;
        }
        detail.run.status = "running";
        detail.run.statusSummary = `已驳回并退回${targetNodeId ? ` ${targetNodeId}` : "上游节点"}（Mock）。`;
        detail.run.updatedAt = now;
        this.appendAction(runId, {
          runId,
          projectId: detail.run.projectId,
          nodeId: prevNodeId,
          fromNodeId: prevNodeId,
          ...(active ? { nodeRunId: active.nodeRunId } : {}),
          ...(targetNodeId ? { toNodeId: targetNodeId } : {}),
          attempt: active?.attempt ?? 1,
          fromStatus: prevStatus,
          toStatus: detail.run.status,
          action: "human_reject",
          actorType: "human",
          actorId: asString(body.actorId) ?? "studio:user",
          context: { reason, feedback },
        });
        return ok({ run: detail.run });
      }

      case "retry": {
        if (active) {
          active.status = "running";
          active.errorMessage = undefined;
          active.updatedAt = now;
        }
        detail.run.status = "running";
        detail.run.statusSummary = "已触发重试（Mock）。";
        detail.run.updatedAt = now;
        this.appendAction(runId, {
          runId,
          projectId: detail.run.projectId,
          nodeId: prevNodeId,
          fromNodeId: prevNodeId,
          ...(active ? { nodeRunId: active.nodeRunId } : {}),
          attempt: active?.attempt ?? 1,
          fromStatus: prevStatus,
          toStatus: detail.run.status,
          action: "human_retry",
          actorType: "human",
          actorId: asString(body.actorId) ?? "studio:user",
          context: {},
        });
        return ok({ run: detail.run });
      }

      case "finish": {
        const summary = asString(body.summary) ?? "Finished early";
        const reason = asString(body.reason);
        if (active) {
          active.humanWait = undefined;
          active.status = "completed";
          active.finalAction = "human_finish";
          active.finishedAt = now;
          active.updatedAt = now;
        }
        detail.run.status = "completed";
        detail.run.finishedAt = now;
        detail.run.statusSummary = summary;
        detail.run.outcome = {
          kind: "finished",
          nodeId: detail.run.currentNodeId,
          action: "human_finish",
          actorType: "human",
          actorId: asString(body.actorId) ?? "studio:user",
          summary,
          ...(reason ? { reason } : {}),
          at: now,
        };
        detail.run.updatedAt = now;
        this.appendAction(runId, {
          runId,
          projectId: detail.run.projectId,
          nodeId: prevNodeId,
          fromNodeId: prevNodeId,
          ...(active ? { nodeRunId: active.nodeRunId } : {}),
          attempt: active?.attempt ?? 1,
          fromStatus: prevStatus,
          toStatus: detail.run.status,
          action: "human_finish",
          actorType: "human",
          actorId: asString(body.actorId) ?? "studio:user",
          context: { summary, ...(reason ? { reason } : {}) },
        });
        return ok({ run: detail.run });
      }

      case "cancel": {
        const reason = asString(body.reason);
        if (active) {
          active.humanWait = undefined;
          active.status = "cancelled";
          active.finishedAt = now;
          active.updatedAt = now;
        }
        detail.run.status = "cancelled";
        detail.run.finishedAt = now;
        detail.run.statusSummary = reason ?? "已手动取消运行。";
        detail.run.outcome = {
          kind: "cancelled",
          nodeId: detail.run.currentNodeId,
          action: "human_cancel",
          actorType: "human",
          actorId: asString(body.actorId) ?? "studio:user",
          summary: detail.run.statusSummary,
          ...(reason ? { reason } : {}),
          at: now,
        };
        detail.run.updatedAt = now;
        this.appendAction(runId, {
          runId,
          projectId: detail.run.projectId,
          nodeId: prevNodeId,
          fromNodeId: prevNodeId,
          ...(active ? { nodeRunId: active.nodeRunId } : {}),
          attempt: active?.attempt ?? 1,
          fromStatus: prevStatus,
          toStatus: detail.run.status,
          action: "human_cancel",
          actorType: "human",
          actorId: asString(body.actorId) ?? "studio:user",
          context: { ...(reason ? { reason } : {}) },
        });
        return ok({ run: detail.run });
      }

      case "signal": {
        if (active) {
          active.pollCount += 1;
          active.updatedAt = now;
        }
        detail.run.updatedAt = now;
        return ok({ run: detail.run });
      }

      case "cleanups/retry": {
        for (const c of detail.cleanups) {
          if (c.status === "failed") {
            c.status = "done";
            c.finishedAt = now;
            c.updatedAt = now;
          }
        }
        return ok({ cleanups: detail.cleanups });
      }

      default:
        return fail(404, "not_found", `Unknown pipeline action: ${action}`);
    }
  }

  private handleSessionRoute(
    method: string,
    sessionId: string,
    sub: string | undefined,
    body: JsonObject,
  ): MockResult {
    const detail = this.state.sessions[sessionId];
    if (!detail) return fail(404, "not_found", `Session "${sessionId}" not found`);

    if (method === "GET" && !sub) return ok(detail);
    if (method === "DELETE" && !sub) {
      delete this.state.sessions[sessionId];
      delete this.state.sessionEvents[sessionId];
      return ok({ deleted: true });
    }
    if (method === "GET" && sub === "events") {
      return ok({ events: this.state.sessionEvents[sessionId] ?? [] });
    }
    if (method === "GET" && sub === "artifacts") {
      return ok({ artifacts: this.state.sessionArtifacts[sessionId] ?? [] });
    }
    if (method === "POST" && sub === "rename") {
      const title = asString(body.title);
      if (title) {
        detail.session.title = title;
        detail.session.updatedAt = nowIso();
      }
      return ok({ session: detail.session });
    }
    if (method === "POST" && sub === "turns") {
      const input = asString(body.input) ?? "";
      const turnId = `turn_mock_${++this.seq}`;
      this.emitSessionEvent(sessionId, "turn.queued", { turnId, input }, turnId);
      this.emitSessionEvent(sessionId, "turn.started", { turnId }, turnId);
      this.emitSessionEvent(
        sessionId,
        "agent.message.completed",
        {
          itemId: `msg_mock_${this.seq}`,
          text: `收到你的消息（前端 Mock 模式）：\n\n> ${input.replace(/\n/g, "\n> ")}`,
        },
        turnId,
      );
      this.emitSessionEvent(sessionId, "turn.completed", { turnId }, turnId);
      detail.session.lastActiveAt = nowIso();
      return ok({ turnId }, 202);
    }
    if (method === "POST" && (sub === "interrupt" || sub === "approvals")) {
      return ok({ ok: true });
    }

    return fail(404, "not_found", `Unsupported session route: ${method} ${sub ?? ""}`);
  }

  private handleMemoryRoute(
    method: string,
    projectId: string,
    rest: string,
    query: URLSearchParams,
    body: JsonObject,
  ): MockResult {
    const data = this.state.memory[projectId];
    if (!data) return fail(404, "not_found", "Memory not initialized for project");

    if (method === "GET" && rest === "tree") return ok(data.tree);
    if (method === "GET" && rest === "metrics") return ok(data.metrics);
    if (method === "GET" && rest === "memories") {
      const q = query.get("query")?.toLowerCase();
      const kw = query.get("keyword");
      const status = query.get("status");
      const memories = Object.values(data.details)
        .filter((m) => {
          if (kw && !m.keywords.includes(kw)) return false;
          if (status && m.status !== status) return false;
          if (q && !`${m.title} ${m.body} ${m.keywords.join(" ")}`.toLowerCase().includes(q)) {
            return false;
          }
          return true;
        })
        .map(({ hash, title, keywords, status: s, updatedAt }) => ({
          hash,
          title,
          keywords,
          status: s,
          updatedAt,
        }));
      return ok({ memories });
    }

    const revMatch = rest.match(/^memories\/([^/]+)\/revisions$/);
    if (method === "GET" && revMatch) {
      const hash = decodeURIComponent(revMatch[1]!);
      return ok({ revisions: data.revisions[hash] ?? [] });
    }

    const memMatch = rest.match(/^memories\/([^/]+)$/);
    if (memMatch) {
      const hash = decodeURIComponent(memMatch[1]!);
      const mem = data.details[hash];
      if (!mem) return fail(404, "not_found", "Memory not found");
      if (method === "GET") return ok(mem);
      if (method === "PATCH") {
        if (asString(body.title)) mem.title = asString(body.title)!;
        if (typeof body.body === "string") mem.body = body.body;
        if (body.status === "active" || body.status === "archived") mem.status = body.status;
        mem.version += 1;
        mem.updatedAt = nowIso();
        return ok(mem);
      }
      if (method === "DELETE") {
        delete data.details[hash];
        return ok({ deleted: true });
      }
    }

    if (method === "POST" || method === "PATCH" || method === "DELETE") {
      return ok({ ok: true });
    }

    return fail(404, "not_found", `Mock memory route not implemented: ${method} ${rest}`);
  }
}
