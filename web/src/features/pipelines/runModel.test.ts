import { describe, expect, test } from "bun:test";
import type { PipelineNodeRunRecord, PipelineRunDetail, PipelineRunRecord } from "@/api/types";
import { runLinks, runPermissions, runTiming, selectView } from "./runModel";

const at = "2026-01-01T00:00:00Z";
const end = "2026-01-01T00:01:15Z";

const run: PipelineRunRecord = {
  runId: "run",
  projectId: "p",
  pipelineId: "pl",
  pipelineVersion: 1,
  title: "Run",
  data: {},
  metadata: {},
  status: "running",
  currentNodeId: "review",
  activeNodeRunId: "nr2",
  workspaceStatus: "none",
  loopCounts: {},
  latestNodeOutputs: {},
  createdBy: "me",
  stateVersion: 1,
  createdAt: at,
  updatedAt: at,
};

function nodeRun(
  id: string,
  nodeId: string,
  patch: Partial<PipelineNodeRunRecord> = {},
): PipelineNodeRunRecord {
  return {
    nodeRunId: id,
    runId: "run",
    projectId: "p",
    pipelineId: "pl",
    nodeId,
    attempt: 1,
    sequence: Number(id.slice(2)),
    executorType: "agent",
    status: "completed",
    inputContext: {},
    stepState: {},
    pollCount: 0,
    reminderSent: false,
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

function detail(
  patch: Partial<PipelineRunRecord> = {},
  active: Partial<PipelineNodeRunRecord> = {},
): PipelineRunDetail {
  return {
    run: { ...run, ...patch },
    nodeRuns: [nodeRun("nr1", "build"), nodeRun("nr2", "review", { status: "running", ...active })],
    revision: {
      projectId: "p",
      pipelineId: "pl",
      version: 1,
      topologyHash: "h",
      createdAt: at,
      nodesSnapshot: [
        {
          id: "build",
          name: "Build",
          executor: "agent",
          gate: "auto",
          allowPrev: false,
          prevTargets: [],
          maxLoops: 0,
          allowFinish: false,
        },
        {
          id: "review",
          name: "Review",
          executor: "agent",
          gate: "manual",
          allowPrev: true,
          prevTargets: ["build"],
          maxLoops: 3,
          allowFinish: true,
        },
      ],
    },
    cleanups: [],
    actionCount: 0,
  };
}

describe("runTiming", () => {
  test("a failed run stops at its failed attempt; open runs keep counting", () => {
    const failed = { ...run, status: "failed" as const };
    expect(runTiming(failed, nodeRun("nr2", "review", { finishedAt: end }))).toEqual({
      startedAt: at,
      finishedAt: end,
      running: false,
    });
    expect(runTiming({ ...run, status: "settling" }).running).toBe(true);
    expect(runTiming({ ...run, status: "completed", finishedAt: end })).toMatchObject({
      running: false,
      finishedAt: end,
    });
  });
});

describe("runPermissions", () => {
  test("an agent's approval can be approved, revised and rejected", () => {
    const wait = {
      kind: "approval" as const,
      summary: "ok?",
      proposal: { action: "next" as const },
    };
    const permissions = runPermissions(
      detail({ status: "waiting_human" }, { status: "waiting_human", humanWait: wait }),
    );
    expect(permissions).toMatchObject({
      approve: true,
      revise: true,
      respond: false,
      reject: true,
      finish: true,
      cancel: true,
      retry: false,
    });
  });

  test("an input wait is answered; a failed run is retried; an ended one allows nothing", () => {
    const wait = { kind: "input" as const, summary: "s", question: "q", fields: [] };
    expect(
      runPermissions(
        detail({ status: "waiting_human" }, { status: "waiting_human", humanWait: wait }),
      ),
    ).toMatchObject({ respond: true, approve: false });
    expect(runPermissions(detail({ status: "failed" })).retry).toBe(true);
    expect(runPermissions(detail({ status: "waiting" })).signal).toBe(true);
    expect(Object.values(runPermissions(detail({ status: "completed" }))).some(Boolean)).toBe(
      false,
    );
  });
});

describe("selectView", () => {
  test("follows the active attempt while the flow is open and shows the overview after", () => {
    expect(selectView(detail(), null)).toMatchObject({
      kind: "node",
      nodeRun: { nodeRunId: "nr2" },
    });
    expect(selectView(detail({ status: "completed" }), null)).toEqual({ kind: "overview" });
  });

  test("an explicit pick wins; an unknown one falls back", () => {
    expect(selectView(detail(), "nr1")).toMatchObject({ nodeRun: { nodeRunId: "nr1" } });
    expect(selectView(detail(), "overview")).toEqual({ kind: "overview" });
    expect(selectView(detail(), "gone")).toMatchObject({ nodeRun: { nodeRunId: "nr2" } });
  });
});

describe("runLinks", () => {
  test("collects the external link, reported URLs newest first, and the branch", () => {
    const actions = [
      { context: { data: { prUrl: "https://x/pr/1", prNumber: 1 } } },
      { context: { data: { branch: "feat/x", reportUrl: "https://x/report" } } },
    ] as unknown as Parameters<typeof runLinks>[1];
    const result = runLinks(
      { ...run, externalUrl: "https://jira/X-1", externalKey: "X-1" },
      actions,
    );
    expect(result.links).toEqual([
      { url: "https://jira/X-1", label: "X-1" },
      { url: "https://x/report", label: "Report" },
      { url: "https://x/pr/1", label: "PR #1" },
    ]);
    expect(result.branch).toBe("feat/x");
  });
});
