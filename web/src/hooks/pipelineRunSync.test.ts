import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { pipelinesApi } from "../api/pipelines";
import { queryKeys } from "../queries/keys";
import type { PipelineRunDetail, PipelineStreamEventType } from "../types";
import {
  pipelineRunDetailPollInterval,
  pipelineRunPollInterval,
  startPipelineRunSync,
} from "./pipelineRunSync";

const projectId = "project";
const runId = "run";
const pipelineId = "pipeline";
const detailKey = queryKeys.pipelineRun(runId);
const actionsKey = queryKeys.pipelineRunActions(runId);

function setupSync(client: QueryClient) {
  const connectionChanges: boolean[] = [];
  const subscription = Promise.withResolvers<Parameters<typeof pipelinesApi.subscribeEvents>>();
  const timers = new Set<() => Promise<void>>();
  let unsubscribeCount = 0;

  const stop = startPipelineRunSync({
    projectId,
    runId,
    queryClient: client,
    onConnectionChange: (connected) => connectionChanges.push(connected),
    subscribe: (...args) => {
      subscription.resolve(args);
      return () => {
        unsubscribeCount++;
        args[3]?.(false);
      };
    },
    schedule: (refresh, delayMs) => {
      expect(delayMs).toBe(250);
      timers.add(refresh);
      return () => timers.delete(refresh);
    },
  });

  return {
    subscription: subscription.promise,
    timers,
    connectionChanges,
    stop,
    unsubscribeCount: () => unsubscribeCount,
  };
}

function fireRefresh(timers: Set<() => Promise<void>>): Promise<void> {
  expect(timers.size).toBe(1);
  const [refresh] = timers;
  timers.delete(refresh);
  return refresh();
}

function runEvent(type: PipelineStreamEventType) {
  return {
    id: "event",
    type,
    at: "2026-01-01T00:00:00Z",
    projectId,
    subject: { kind: "pipeline_run", id: runId } as const,
    data: {
      run: {
        runId,
        pipelineId,
        pipelineName: "Pipeline",
        title: "Run",
        status: "running" as const,
        currentNodeId: "task",
      },
    },
  };
}

test("first connection and reconnection each refresh both snapshots; a burst shares one batch", async () => {
  const client = new QueryClient();
  const boardKey = queryKeys.pipelineRuns(projectId, pipelineId, 1);
  const otherBoardKey = queryKeys.pipelineRuns(projectId, "other", 1);
  client.setQueryData(boardKey, []);
  client.setQueryData(otherBoardKey, []);
  client.setQueryData(detailKey, 0);
  client.setQueryData(actionsKey, 0);
  let detailReads = 0;
  let actionReads = 0;
  const detail = new QueryObserver(client, {
    queryKey: detailKey,
    queryFn: async () => ++detailReads,
    staleTime: Infinity,
  });
  const actions = new QueryObserver(client, {
    queryKey: actionsKey,
    queryFn: async () => ++actionReads,
    staleTime: Infinity,
  });
  const releaseDetail = detail.subscribe(() => {});
  const releaseActions = actions.subscribe(() => {});
  const sync = setupSync(client);

  try {
    const [subscribedProject, emit, filter, connection] = await sync.subscription;
    expect(subscribedProject).toBe(projectId);
    expect(filter).toEqual({ runId });

    connection!(true);
    await fireRefresh(sync.timers);
    expect([detailReads, actionReads]).toEqual([1, 1]);

    connection!(false);
    expect(sync.timers.size).toBe(0);
    connection!(true);
    await fireRefresh(sync.timers);
    expect([detailReads, actionReads]).toEqual([2, 2]);

    emit(runEvent("pipeline.run.changed"));
    emit(runEvent("pipeline.node.finished"));
    await fireRefresh(sync.timers);
    expect([detailReads, actionReads]).toEqual([3, 3]);
    expect(sync.timers.size).toBe(0);
    expect(sync.connectionChanges).toEqual([true, false, true]);
    expect(client.getQueryState(boardKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(otherBoardKey)?.isInvalidated).toBe(false);
  } finally {
    sync.stop();
    releaseDetail();
    releaseActions();
    client.clear();
  }
});

test("events replace pending initial snapshots and queue one follow-up during an active refresh", async () => {
  const client = new QueryClient();
  const initialResponse = Promise.withResolvers<string>();
  const batchResponse = Promise.withResolvers<string>();
  const batchesStarted = Promise.withResolvers<void>();
  const detailSignals: AbortSignal[] = [];
  const actionSignals: AbortSignal[] = [];
  const detail = new QueryObserver(client, {
    queryKey: detailKey,
    queryFn: ({ signal }) => {
      detailSignals.push(signal);
      if (detailSignals.length === 1) return initialResponse.promise;
      if (detailSignals.length === 2) return batchResponse.promise;
      return Promise.resolve("latest detail");
    },
  });
  const actions = new QueryObserver(client, {
    queryKey: actionsKey,
    queryFn: ({ signal }) => {
      actionSignals.push(signal);
      if (actionSignals.length === 1) return initialResponse.promise;
      if (actionSignals.length === 2) {
        batchesStarted.resolve();
        return batchResponse.promise;
      }
      return Promise.resolve("latest actions");
    },
  });
  const releaseDetail = detail.subscribe(() => {});
  const releaseActions = actions.subscribe(() => {});
  const sync = setupSync(client);

  try {
    const [, emit] = await sync.subscription;
    emit(runEvent("pipeline.run.changed"));
    const batch = fireRefresh(sync.timers);
    await batchesStarted.promise;
    expect(detailSignals.map((signal) => signal.aborted)).toEqual([true, false]);
    expect(actionSignals.map((signal) => signal.aborted)).toEqual([true, false]);

    emit(runEvent("pipeline.node.finished"));
    emit(runEvent("pipeline.run.changed"));
    expect(sync.timers.size).toBe(0);
    batchResponse.resolve("batch snapshot");
    await batch;
    await fireRefresh(sync.timers);
    initialResponse.resolve("stale snapshot");
    await initialResponse.promise;
    expect(detailSignals).toHaveLength(3);
    expect(actionSignals).toHaveLength(3);
    expect(client.getQueryData(detailKey)).toBe("latest detail");
    expect(client.getQueryData(actionsKey)).toBe("latest actions");
    expect(sync.timers.size).toBe(0);
  } finally {
    sync.stop();
    releaseDetail();
    releaseActions();
    client.clear();
  }
});

test("cleanup unsubscribes and ignores late events, connection callbacks, and a queued timer", async () => {
  const client = new QueryClient();
  client.setQueryData(detailKey, 0);
  const sync = setupSync(client);

  try {
    const [, emit, , connection] = await sync.subscription;
    connection!(true);
    const [queuedRefresh] = sync.timers;
    expect(sync.timers.size).toBe(1);
    sync.stop();
    expect(sync.timers.size).toBe(0);
    expect(sync.unsubscribeCount()).toBe(1);

    emit(runEvent("pipeline.node.finished"));
    connection!(true);
    await queuedRefresh();
    expect(sync.connectionChanges).toEqual([true]);
    expect(sync.timers.size).toBe(0);
    expect(client.getQueryState(detailKey)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});

test("stopping during cancellation skips restarting the snapshot queries", async () => {
  const client = new QueryClient();
  client.setQueryData(detailKey, 0);
  const sync = setupSync(client);
  try {
    const [, emit] = await sync.subscription;
    emit(runEvent("pipeline.run.changed"));
    const batch = fireRefresh(sync.timers);
    sync.stop();
    await batch;
    expect(client.getQueryState(detailKey)?.isInvalidated).toBe(false);
    expect(sync.timers.size).toBe(0);
  } finally {
    client.clear();
  }
});

test("offline polling catches up both snapshots and keeps failed runs eligible for retry", () => {
  expect(pipelineRunDetailPollInterval(false)).toBe(10_000);
  expect(pipelineRunPollInterval(false, "running")).toBe(10_000);
  expect(pipelineRunPollInterval(false, "failed")).toBe(10_000);
  for (const status of ["completed", "cancelled"] as const) {
    expect(pipelineRunPollInterval(false, status)).toBe(false);
  }
});

test("online polling covers only the active TypeScript node's detail", () => {
  const at = "2026-01-01T00:00:00Z";
  const detail: PipelineRunDetail = {
    run: {
      runId,
      projectId,
      pipelineId,
      pipelineVersion: 1,
      title: "Run",
      data: {},
      metadata: {},
      status: "running",
      currentNodeId: "task",
      activeNodeRunId: "node-run",
      workspaceStatus: "none",
      loopCounts: {},
      latestNodeOutputs: {},
      createdBy: "test",
      stateVersion: 1,
      createdAt: at,
      updatedAt: at,
    },
    nodeRuns: [
      {
        nodeRunId: "node-run",
        runId,
        projectId,
        pipelineId,
        nodeId: "task",
        attempt: 1,
        sequence: 1,
        executorType: "ts",
        status: "running",
        inputContext: {},
        stepState: {},
        pollCount: 0,
        reminderSent: false,
        createdAt: at,
        updatedAt: at,
      },
    ],
    revision: null,
    actionCount: 0,
  };

  expect(pipelineRunPollInterval(true, "running")).toBe(false);
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(10_000);
  detail.run.status = "waiting";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(10_000);

  detail.run.activeNodeRunId = "other-node";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);
  detail.run.activeNodeRunId = "node-run";
  detail.nodeRuns[0].executorType = "agent";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);

  detail.nodeRuns[0].executorType = "ts";
  for (const status of ["completed", "cancelled"] as const) {
    detail.run.status = status;
    expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);
    expect(pipelineRunDetailPollInterval(false, detail)).toBe(false);
  }
});
