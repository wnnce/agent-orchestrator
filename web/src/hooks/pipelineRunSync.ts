import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { pipelinesApi } from "../api/pipelines";
import { isFinalRunStatus } from "../components/pipeline/pipelineStatus";
import { queryKeys } from "../queries/keys";
import type { PipelineRunDetail } from "../types";

const EVENT_BATCH_MS = 250;
const POLL_INTERVAL_MS = 10_000;
const AGENT_SESSION_POLL_INTERVAL_MS = 1_000;
const ACTIONS_LIMIT = 500;

export function pipelineRunDetailPollInterval(
  connected: boolean,
  detail?: PipelineRunDetail,
): number | false {
  if (!connected) {
    return detail && isFinalRunStatus(detail.run.status) ? false : POLL_INTERVAL_MS;
  }
  // Settling has no event for a cleanup retry being scheduled or a cleanup finishing.
  if (detail?.run.status === "settling") return POLL_INTERVAL_MS;
  if (detail?.run.status !== "running" && detail?.run.status !== "waiting") return false;

  const activeNodeRun = detail.nodeRuns.find(
    (node) => node.nodeRunId === detail.run.activeNodeRunId,
  );
  // The claim event can arrive before the engine stores the session ID.
  if (
    detail.run.status === "running" &&
    activeNodeRun?.executorType === "agent" &&
    activeNodeRun.status === "running" &&
    !activeNodeRun.sessionId
  ) {
    return AGENT_SESSION_POLL_INTERVAL_MS;
  }
  return activeNodeRun?.executorType === "ts" ? POLL_INTERVAL_MS : false;
}

export function pipelineRunActionsQueryOptions(
  runId: string,
  connected: boolean,
  detail?: PipelineRunDetail,
) {
  return queryOptions({
    queryKey: queryKeys.pipelineRunActions(runId),
    queryFn: ({ signal }) => pipelinesApi.listRunActions(runId, { limit: ACTIONS_LIMIT }, signal),
    enabled: Boolean(runId),
    refetchInterval: ({ state }) => {
      if (connected) return false;
      if (detail && isFinalRunStatus(detail.run.status)) {
        // A concurrent actions request can have read before the terminal transition.
        const expectedSequence = Math.min(detail.actionCount, ACTIONS_LIMIT);
        const loadedSequence = state.data?.at(-1)?.sequence ?? 0;
        if (loadedSequence >= expectedSequence) return false;
      }
      return POLL_INTERVAL_MS;
    },
  });
}

export async function refreshPipelineRun(
  queryClient: QueryClient,
  runId: string,
  signal?: AbortSignal,
): Promise<void> {
  const filters = [queryKeys.pipelineRun(runId), queryKeys.pipelineRunActions(runId)].map(
    (queryKey) => ({ queryKey, exact: true }),
  );
  // An initial fetch without cached data would otherwise be reused by invalidateQueries.
  await Promise.all(filters.map((filter) => queryClient.cancelQueries(filter)));
  if (signal?.aborted) return;
  await Promise.all(filters.map((filter) => queryClient.invalidateQueries(filter)));
}

type ScheduleRefresh = (refresh: () => Promise<void>, delayMs: number) => () => void;

const scheduleRefresh: ScheduleRefresh = (refresh, delayMs) => {
  const timer = setTimeout(() => {
    void refresh().catch((error: unknown) =>
      console.error("Failed to refresh pipeline run", error),
    );
  }, delayMs);
  return () => clearTimeout(timer);
};

interface PipelineRunSyncOptions {
  projectId: string;
  runId: string;
  queryClient: QueryClient;
  onConnectionChange: (connected: boolean) => void;
  subscribe?: typeof pipelinesApi.subscribeEvents;
  schedule?: ScheduleRefresh;
}

export function startPipelineRunSync({
  projectId,
  runId,
  queryClient,
  onConnectionChange,
  subscribe = pipelinesApi.subscribeEvents,
  schedule = scheduleRefresh,
}: PipelineRunSyncOptions): () => void {
  const controller = new AbortController();
  let cancelRefresh: (() => void) | undefined;
  let refreshing = false;
  let pending = false;

  function queueRefresh() {
    pending = true;
    if (cancelRefresh || refreshing) return;
    cancelRefresh = schedule(async () => {
      cancelRefresh = undefined;
      if (controller.signal.aborted) return;
      pending = false;
      refreshing = true;
      try {
        await refreshPipelineRun(queryClient, runId, controller.signal);
      } finally {
        refreshing = false;
        if (!controller.signal.aborted && pending) queueRefresh();
      }
    }, EVENT_BATCH_MS);
  }

  const unsubscribe = subscribe(
    projectId,
    (event) => {
      if (controller.signal.aborted) return;
      queueRefresh();
      // The event carries the board scope, so changing route labels cannot restart the stream.
      void queryClient.invalidateQueries({
        queryKey: queryKeys.pipelineRunsScope(projectId, event.data.run.pipelineId),
        refetchType: "none",
      });
    },
    { runId },
    (connected) => {
      if (controller.signal.aborted) return;
      onConnectionChange(connected);
      if (connected) queueRefresh();
    },
  );

  return () => {
    controller.abort();
    cancelRefresh?.();
    unsubscribe();
  };
}
