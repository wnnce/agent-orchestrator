import { expect, spyOn, test } from "bun:test";
import {
  environmentManager,
  QueryClient,
  QueryObserver,
  timeoutManager,
} from "@tanstack/react-query";
import type { pipelinesApi } from "../api/pipelines";
import { queryKeys } from "../queries/keys";
import type { PipelineActionRecord, PipelineRunDetail, PipelineStreamEventType } from "../types";
import {
  pipelineRunActionsQueryOptions,
  pipelineRunDetailPollInterval,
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

test("live detail polling follows a settling run, whose cleanup retries publish no events", () => {
  const detail = runningDetail();
  detail.run.status = "settling";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(10_000);
  detail.run.status = "completed";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);
});

test("offline detail polling keeps failed runs eligible for retry", () => {
  const detail = runningDetail();
  expect(pipelineRunDetailPollInterval(false)).toBe(10_000);
  expect(pipelineRunDetailPollInterval(false, detail)).toBe(10_000);
  detail.run.status = "failed";
  expect(pipelineRunDetailPollInterval(false, detail)).toBe(10_000);
  for (const status of ["completed", "cancelled"] as const) {
    detail.run.status = status;
    expect(pipelineRunDetailPollInterval(false, detail)).toBe(false);
  }
});

function runningDetail(): PipelineRunDetail {
  const at = "2026-01-01T00:00:00Z";
  return {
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
    cleanups: [],
    actionCount: 0,
  };
}

function controlPollTimers() {
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const timers = new Map<number, () => void>();
  let nextTimerId = 0;
  const setInterval = spyOn(timeoutManager, "setInterval").mockImplementation((callback) => {
    const id = ++nextTimerId;
    timers.set(id, callback);
    return id;
  });
  const clearInterval = spyOn(timeoutManager, "clearInterval").mockImplementation((id) => {
    timers.delete(Number(id));
  });

  return {
    timers,
    restore() {
      setInterval.mockRestore();
      clearInterval.mockRestore();
      environmentManager.setIsServer(() => wasServer);
    },
  };
}

test("polling discovers the next agent session after the claim refresh", async () => {
  const { timers, restore } = controlPollTimers();
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity, retry: false } },
  });
  const first = runningDetail();
  const firstNode = first.nodeRuns[0];
  firstNode.executorType = "agent";
  firstNode.sessionId = "first-session";
  const secondNode = {
    ...firstNode,
    nodeRunId: "next-node-run",
    nodeId: "next-task",
    sequence: 2,
    sessionId: undefined,
  };
  let snapshot = first;
  let actionReads = 0;
  const secondSessionSeen = Promise.withResolvers<void>();
  client.setQueryData(detailKey, first);
  client.setQueryData(actionsKey, []);
  const detail = new QueryObserver(client, {
    queryKey: detailKey,
    queryFn: async () => snapshot,
    refetchInterval: ({ state }) => pipelineRunDetailPollInterval(true, state.data),
  });
  const actions = new QueryObserver(client, {
    ...pipelineRunActionsQueryOptions(runId, true, first),
    queryFn: async () => {
      actionReads++;
      return [];
    },
  });
  const releaseDetail = detail.subscribe(({ data }) => {
    if (data?.nodeRuns[1]?.sessionId === "second-session") secondSessionSeen.resolve();
  });
  const releaseActions = actions.subscribe(() => {});
  const sync = setupSync(client);

  try {
    const [, emit, , connection] = await sync.subscription;
    connection!(true);
    await fireRefresh(sync.timers);
    expect(timers.size).toBe(0);

    snapshot = {
      ...first,
      run: {
        ...first.run,
        activeNodeRunId: secondNode.nodeRunId,
        currentNodeId: secondNode.nodeId,
      },
      nodeRuns: [{ ...firstNode, status: "completed" }, secondNode],
    };
    emit(runEvent("pipeline.run.changed"));
    await fireRefresh(sync.timers);
    expect(detail.getCurrentResult().data?.run.activeNodeRunId).toBe(secondNode.nodeRunId);
    expect(detail.getCurrentResult().data?.nodeRuns[1]?.sessionId).toBeUndefined();
    expect(actionReads).toBe(2);
    expect(timers.size).toBe(1);

    snapshot = {
      ...snapshot,
      nodeRuns: [snapshot.nodeRuns[0], { ...secondNode, sessionId: "second-session" }],
    };
    const [pollDetail] = timers.values();
    pollDetail();
    await secondSessionSeen.promise;
    expect(client.getQueryData<PipelineRunDetail>(detailKey)?.nodeRuns[1]?.sessionId).toBe(
      "second-session",
    );
    expect(timers.size).toBe(0);
    expect(actionReads).toBe(2);
    expect(sync.timers.size).toBe(0);
  } finally {
    sync.stop();
    releaseDetail();
    releaseActions();
    client.clear();
    restore();
  }
});

test.each(["completed", "cancelled"] as const)(
  "offline polling fetches the last action after detail becomes %s",
  async (status) => {
    const { timers, restore } = controlPollTimers();
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity, retry: false } },
    });
    const running = runningDetail();
    const terminal: PipelineRunDetail = {
      ...running,
      run: { ...running.run, status },
      actionCount: 1,
    };
    const lastAction: PipelineActionRecord = {
      recordId: "last-action",
      runId,
      projectId,
      sequence: 1,
      nodeId: "task",
      attempt: 1,
      action: status === "completed" ? "pipeline_next" : "human_cancel",
      actorType: "human",
      fromNodeId: "task",
      fromStatus: "running",
      toStatus: status,
      context: {},
      result: {},
      createdAt: terminal.run.updatedAt,
    };
    const outdatedActions = Promise.withResolvers<PipelineActionRecord[]>();
    const terminalSeen = Promise.withResolvers<void>();
    const outdatedActionsSeen = Promise.withResolvers<void>();
    const finalActionsSeen = Promise.withResolvers<PipelineActionRecord[]>();
    let actionReads = 0;

    client.setQueryData(detailKey, running);
    client.setQueryData(actionsKey, []);
    const queryActions = () => {
      actionReads++;
      if (actionReads === 1) return outdatedActions.promise;
      expect(client.getQueryData<PipelineRunDetail>(detailKey)?.run.status).toBe(status);
      return Promise.resolve([lastAction]);
    };
    const actions = new QueryObserver(client, {
      ...pipelineRunActionsQueryOptions(runId, false, running),
      queryFn: queryActions,
    });
    const detail = new QueryObserver(client, {
      queryKey: detailKey,
      queryFn: async () => terminal,
      refetchInterval: ({ state }) => pipelineRunDetailPollInterval(false, state.data),
    });
    const releaseActions = actions.subscribe((result) => {
      if (result.isSuccess && !result.isFetching) {
        if (actionReads === 1) outdatedActionsSeen.resolve();
        if (actionReads === 2) finalActionsSeen.resolve(result.data);
      }
    });
    const releaseDetail = detail.subscribe(({ data }) => {
      if (data?.run.status !== status) return;
      actions.setOptions({
        ...pipelineRunActionsQueryOptions(runId, false, data),
        queryFn: queryActions,
      });
      terminalSeen.resolve();
    });

    try {
      const [pollActions, pollDetail] = timers.values();
      pollActions();
      expect(actionReads).toBe(1);
      pollDetail();
      await terminalSeen.promise;
      outdatedActions.resolve([]);
      await outdatedActionsSeen.promise;

      expect(actions.getCurrentResult().data).toEqual([]);
      expect(timers.size).toBe(1);
      const [pollFinalActions] = timers.values();
      pollFinalActions();
      expect(await finalActionsSeen.promise).toEqual([lastAction]);
      expect(timers.size).toBe(0);
    } finally {
      releaseDetail();
      releaseActions();
      client.clear();
      restore();
    }
  },
);

test("online polling covers the active TypeScript node's detail", () => {
  const detail = runningDetail();

  expect(pipelineRunDetailPollInterval(true, detail)).toBe(10_000);
  detail.run.status = "waiting";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(10_000);

  detail.run.activeNodeRunId = "other-node";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);
  detail.run.activeNodeRunId = "node-run";
  for (const status of ["completed", "cancelled"] as const) {
    detail.run.status = status;
    expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);
    expect(pipelineRunDetailPollInterval(false, detail)).toBe(false);
  }
});

test("online polling follows the active agent only while its session is starting", () => {
  const detail = runningDetail();
  const node = detail.nodeRuns[0];
  node.executorType = "agent";
  detail.run.status = "queued";
  node.status = "queued";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);

  detail.run.status = "running";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);
  node.status = "running";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(1_000);
  expect(pipelineRunDetailPollInterval(false, detail)).toBe(10_000);

  node.sessionId = "session";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);
  delete node.sessionId;
  node.status = "failed";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);
  node.status = "running";
  detail.run.status = "waiting";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);
  detail.run.status = "completed";
  expect(pipelineRunDetailPollInterval(true, detail)).toBe(false);
});
