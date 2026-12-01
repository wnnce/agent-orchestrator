import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PipelineCleanupRecord, PipelineNodeRunRecord, PipelineRunRecord } from "../../types";
import { LiveDuration } from "../common/LiveTime";
import { PipelineCleanupsSection } from "./PipelineCleanupsSection";
import {
  getPipelineRunTiming,
  PipelineNodeDuration,
  PipelineRunDuration,
} from "./PipelineDuration";

const createdAt = "2026-01-01T00:00:00Z";
const finishedAt = "2026-01-01T00:01:15Z";
const failedRun: PipelineRunRecord = {
  runId: "run",
  projectId: "project",
  pipelineId: "pipeline",
  pipelineVersion: 1,
  title: "Example",
  data: {},
  metadata: {},
  status: "failed",
  currentNodeId: "stage",
  activeNodeRunId: "attempt",
  workspaceStatus: "none",
  loopCounts: {},
  latestNodeOutputs: {},
  createdBy: "operator",
  stateVersion: 1,
  createdAt,
  updatedAt: finishedAt,
};
const failedNode: PipelineNodeRunRecord = {
  nodeRunId: "attempt",
  runId: "run",
  projectId: "project",
  pipelineId: "pipeline",
  nodeId: "stage",
  attempt: 1,
  sequence: 1,
  executorType: "ts",
  status: "failed",
  inputContext: {},
  stepState: { steps: {}, waits: {} },
  pollCount: 0,
  reminderSent: false,
  createdAt,
  startedAt: createdAt,
  finishedAt,
  updatedAt: finishedAt,
};

test("failed runs freeze at the failed attempt's finish and resume on retry", () => {
  const failedTiming = getPipelineRunTiming(failedRun, failedNode);
  expect(failedTiming.running).toBe(false);
  expect(renderToStaticMarkup(createElement(LiveDuration, failedTiming))).toContain(">1m 15s<");
  expect(
    renderToStaticMarkup(createElement(LiveDuration, getPipelineRunTiming(failedRun))),
  ).toContain(">-<");

  const retried = getPipelineRunTiming({ ...failedRun, status: "queued" }, failedNode);
  expect(retried).toEqual({ startedAt: createdAt, finishedAt: undefined, running: true });
});

test("settling runs keep counting and completed or cancelled runs use their finish timestamp", () => {
  expect(getPipelineRunTiming({ ...failedRun, status: "settling" }, failedNode).running).toBe(true);
  for (const status of ["completed", "cancelled"] as const) {
    const timing = getPipelineRunTiming({ ...failedRun, status, finishedAt }, failedNode);
    expect(timing).toEqual({ startedAt: createdAt, finishedAt, running: false });
  }
});

test.each([
  [60_009_000, "1000m 9s"],
  [60_010_000, "1000m 10s"],
] as const)("total duration reserves room for long runs (%i ms)", (elapsedMs, text) => {
  const finishedAt = new Date(Date.parse(createdAt) + elapsedMs).toISOString();
  const markup = renderToStaticMarkup(
    createElement(PipelineRunDuration, { startedAt: createdAt, finishedAt, running: false }),
  );
  expect(markup).toBe(
    `<span class="tabular-nums inline-block min-w-[10ch] whitespace-nowrap">${text}</span>`,
  );
});

test("a finished attempt uses its own timing and legacy terminal attempts stay static", () => {
  expect(
    renderToStaticMarkup(createElement(PipelineNodeDuration, { nodeRun: failedNode })),
  ).toContain(">1m 15s<");
  const legacyNode = { ...failedNode, finishedAt: undefined };
  expect(
    renderToStaticMarkup(createElement(PipelineNodeDuration, { nodeRun: legacyNode })),
  ).toContain(">-<");
});

test("a pending cleanup keeps its own retry countdown after the run ends", () => {
  const run: PipelineRunRecord = { ...failedRun, status: "completed", finishedAt };
  const cleanup: PipelineCleanupRecord = {
    runId: run.runId,
    projectId: run.projectId,
    key: "cleanup",
    cleanupName: "cleanup",
    data: {},
    sequence: 1,
    registeredBy: "stage",
    status: "pending",
    attempts: 1,
    nextAttemptAt: finishedAt,
    logs: [],
    createdAt,
    updatedAt: finishedAt,
  };

  function renderCleanup(record: PipelineCleanupRecord): string {
    return renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(PipelineCleanupsSection, { run, cleanups: [record] }),
      ),
    );
  }

  expect(renderCleanup(cleanup)).toContain(">due now<");
  expect(renderCleanup({ ...cleanup, status: "done" })).not.toContain(">due now<");
});
