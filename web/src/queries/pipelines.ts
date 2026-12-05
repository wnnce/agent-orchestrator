import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { api, unwrap } from "@/api/client";
import type {
  PipelineRunDetail,
  PipelineRunRecord,
  PipelineRunStatus,
  StartRunBody,
} from "@/api/types";
import { STUDIO_ACTOR_ID } from "@/lib/constants";
import { type MessageKey, t } from "@/lib/i18n";
import { isLiveConnected, pollWhenOffline } from "@/live/status";
import { keys } from "./keys";

const RUNS_PAGE = 60;
const POLL_MS = 10_000;
const AGENT_SESSION_POLL_MS = 1_000;
const ACTIONS_LIMIT = 500;
const LOGS_PAGE = 200;

/** Nothing about the run will change any more. */
export function isFinalRunStatus(status: PipelineRunStatus): boolean {
  return status === "completed" || status === "cancelled";
}

/** The flow has not ended: people may still approve, retry, finish or cancel the run. */
export function isFlowOpen(status: PipelineRunStatus): boolean {
  return status !== "settling" && !isFinalRunStatus(status);
}

/**
 * How often to refetch a run's detail. Offline, every open run polls. Online, the event stream
 * covers most changes; polling remains for what publishes no event: cleanup retries while
 * settling, a TypeScript node's progress, and an agent node until its session ID is stored.
 */
export function runDetailPollInterval(
  connected: boolean,
  detail?: PipelineRunDetail,
): number | false {
  if (!connected) return detail && isFinalRunStatus(detail.run.status) ? false : POLL_MS;
  if (detail?.run.status === "settling") return POLL_MS;
  if (detail?.run.status !== "running" && detail?.run.status !== "waiting") return false;
  const active = detail.nodeRuns.find((n) => n.nodeRunId === detail.run.activeNodeRunId);
  if (
    detail.run.status === "running" &&
    active?.executorType === "agent" &&
    active.status === "running" &&
    !active.sessionId
  ) {
    return AGENT_SESSION_POLL_MS;
  }
  return active?.executorType === "ts" ? POLL_MS : false;
}

export const pipelineQueries = {
  list: (projectId: string) =>
    queryOptions({
      queryKey: keys.pipelines(projectId),
      queryFn: async () =>
        (
          await unwrap(
            api.GET("/api/v1/projects/{projectId}/pipelines", { params: { path: { projectId } } }),
          )
        ).pipelines,
      meta: { errorTitle: "query.pipelinesLoadFailed" },
    }),
  runs: (projectId: string, pipelineId: string, version: number) =>
    infiniteQueryOptions({
      queryKey: keys.pipelineRuns(projectId, pipelineId, version),
      queryFn: async ({ pageParam }) =>
        (
          await unwrap(
            api.GET("/api/v1/projects/{projectId}/pipelines/{pipelineId}/runs", {
              params: {
                path: { projectId, pipelineId },
                query: {
                  version,
                  limit: RUNS_PAGE,
                  ...(pageParam === undefined ? {} : { beforeId: pageParam }),
                },
              },
            }),
          )
        ).runs,
      initialPageParam: undefined as number | undefined,
      getNextPageParam: (page) => {
        if (page.length < RUNS_PAGE) return undefined;
        const ids = page.map((r) => r.id).filter((id): id is number => typeof id === "number");
        return ids.length > 0 ? Math.min(...ids) : undefined;
      },
      refetchInterval: pollWhenOffline(POLL_MS),
      meta: { errorTitle: "query.runsLoadFailed" },
    }),
  run: (runId: string) =>
    queryOptions({
      queryKey: keys.run(runId),
      queryFn: ({ signal }) =>
        unwrap(api.GET("/api/v1/pipeline-runs/{runId}", { params: { path: { runId } }, signal })),
      refetchInterval: ({ state }) => runDetailPollInterval(isLiveConnected(), state.data),
      meta: { errorTitle: "query.runLoadFailed" },
    }),
  runActions: (runId: string) =>
    queryOptions({
      queryKey: keys.runActions(runId),
      queryFn: async ({ signal }) =>
        (
          await unwrap(
            api.GET("/api/v1/pipeline-runs/{runId}/actions", {
              params: { path: { runId }, query: { limit: ACTIONS_LIMIT } },
              signal,
            }),
          )
        ).actions,
      refetchInterval: pollWhenOffline(POLL_MS),
    }),
  nodeLogs: (nodeRunId: string) =>
    infiniteQueryOptions({
      queryKey: keys.nodeLogs(nodeRunId),
      queryFn: async ({ pageParam }) =>
        (
          await unwrap(
            api.GET("/api/v1/pipeline-node-runs/{nodeRunId}/logs", {
              params: {
                path: { nodeRunId },
                query: { limit: LOGS_PAGE, ...(pageParam > 0 ? { afterSeq: pageParam } : {}) },
              },
            }),
          )
        ).logs,
      initialPageParam: 0,
      getNextPageParam: (page) => (page.length < LOGS_PAGE ? undefined : page.at(-1)?.sequence),
      meta: { errorTitle: "query.nodeLogsLoadFailed" },
    }),
};

export const usePipelines = (projectId: string) => useQuery(pipelineQueries.list(projectId));
export const usePipelineRuns = (projectId: string, pipelineId: string, version: number) =>
  useInfiniteQuery(pipelineQueries.runs(projectId, pipelineId, version));
export const usePipelineRun = (runId: string) => useQuery(pipelineQueries.run(runId));
export const useRunActions = (runId: string) => useQuery(pipelineQueries.runActions(runId));
export const useNodeLogs = (nodeRunId: string) =>
  useInfiniteQuery(pipelineQueries.nodeLogs(nodeRunId));

/** Writes an updated run into its detail and refreshes everything that lists it. */
function useRunUpdated() {
  const queryClient = useQueryClient();
  return async (run: PipelineRunRecord) => {
    queryClient.setQueryData<PipelineRunDetail>(keys.run(run.runId), (detail) =>
      detail ? { ...detail, run } : detail,
    );
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.run(run.runId) }),
      queryClient.invalidateQueries({ queryKey: keys.pipelineRuns(run.projectId) }),
      queryClient.invalidateQueries({ queryKey: keys.pipelines(run.projectId) }),
      queryClient.invalidateQueries({ queryKey: keys.overview(run.projectId) }),
    ]);
  };
}

export function useStartRun(projectId: string, pipelineId: string) {
  const runUpdated = useRunUpdated();
  return useMutation({
    mutationFn: (body: StartRunBody) =>
      unwrap(
        api.POST("/api/v1/projects/{projectId}/pipelines/{pipelineId}/runs", {
          params: { path: { projectId, pipelineId } },
          body: { createdBy: STUDIO_ACTOR_ID, ...body },
        }),
      ),
    meta: { errorTitle: "query.runStartFailed" },
    onSuccess: ({ run }) => runUpdated(run),
  });
}

/** A person's decision on a run, as each action endpoint takes it. */
export type RunAction =
  | { kind: "approve"; humanNote?: string; data?: Record<string, unknown> }
  | { kind: "respond"; values: Record<string, unknown> }
  | { kind: "revise"; feedback: string }
  | { kind: "reject"; reason: string; feedback: string; targetNodeId?: string }
  | { kind: "retry"; preserveStepState?: boolean }
  | { kind: "finish"; summary: string; reason?: string }
  | { kind: "cancel"; reason?: string };

const ACTION_DONE: Record<RunAction["kind"], MessageKey> = {
  approve: "query.runApproved",
  respond: "query.runResponded",
  revise: "query.runRevised",
  reject: "query.runRejected",
  retry: "query.runRetried",
  finish: "query.runFinished",
  cancel: "query.runCancelled",
};

async function postRunAction(runId: string, action: RunAction): Promise<PipelineRunRecord> {
  const params = { path: { runId } };
  const actorId = STUDIO_ACTOR_ID;
  switch (action.kind) {
    case "approve": {
      const { kind: _, ...body } = action;
      return (
        await unwrap(
          api.POST("/api/v1/pipeline-runs/{runId}/approve", { params, body: { ...body, actorId } }),
        )
      ).run;
    }
    case "respond":
      return (
        await unwrap(
          api.POST("/api/v1/pipeline-runs/{runId}/respond", {
            params,
            body: { values: action.values, actorId },
          }),
        )
      ).run;
    case "revise":
      return (
        await unwrap(
          api.POST("/api/v1/pipeline-runs/{runId}/revise", {
            params,
            body: { feedback: action.feedback, actorId },
          }),
        )
      ).run;
    case "reject": {
      const { kind: _, ...body } = action;
      return (
        await unwrap(
          api.POST("/api/v1/pipeline-runs/{runId}/reject", { params, body: { ...body, actorId } }),
        )
      ).run;
    }
    case "retry": {
      const { kind: _, ...body } = action;
      return (
        await unwrap(
          api.POST("/api/v1/pipeline-runs/{runId}/retry", { params, body: { ...body, actorId } }),
        )
      ).run;
    }
    case "finish": {
      const { kind: _, ...body } = action;
      return (
        await unwrap(
          api.POST("/api/v1/pipeline-runs/{runId}/finish", { params, body: { ...body, actorId } }),
        )
      ).run;
    }
    case "cancel": {
      const { kind: _, ...body } = action;
      return (
        await unwrap(
          api.POST("/api/v1/pipeline-runs/{runId}/cancel", { params, body: { ...body, actorId } }),
        )
      ).run;
    }
  }
}

/** Every person's decision on a run goes through here. */
export function useRunAction(runId: string) {
  const runUpdated = useRunUpdated();
  return useMutation({
    mutationFn: (action: RunAction) => postRunAction(runId, action),
    meta: { errorTitle: "query.actionFailed" },
    onSuccess: async (run, action) => {
      toast.success(t(ACTION_DONE[action.kind]));
      await runUpdated(run);
    },
  });
}

export function useSignalRun(runId: string) {
  const runUpdated = useRunUpdated();
  return useMutation({
    mutationFn: () =>
      unwrap(api.POST("/api/v1/pipeline-runs/{runId}/signal", { params: { path: { runId } } })),
    meta: { errorTitle: "query.runSignalFailed" },
    onSuccess: ({ run }) => runUpdated(run),
  });
}

export function useRetryCleanups(runId: string) {
  const runUpdated = useRunUpdated();
  return useMutation({
    mutationFn: () =>
      unwrap(
        api.POST("/api/v1/pipeline-runs/{runId}/cleanups/retry", { params: { path: { runId } } }),
      ),
    meta: { errorTitle: "query.cleanupsRetryFailed", successMessage: "query.cleanupsQueued" },
    onSuccess: ({ run }) => runUpdated(run),
  });
}
