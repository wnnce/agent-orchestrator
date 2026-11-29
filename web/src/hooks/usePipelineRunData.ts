import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { pipelinesApi } from "../api/pipelines";
import { queryKeys } from "../queries/keys";
import {
  pipelineRunDetailPollInterval,
  pipelineRunPollInterval,
  startPipelineRunSync,
} from "./pipelineRunSync";

export function usePipelineRunData(projectId: string, runId: string) {
  const queryClient = useQueryClient();
  const [sseConnected, setSseConnected] = useState(false);

  const detailQuery = useQuery({
    queryKey: queryKeys.pipelineRun(runId),
    queryFn: ({ signal }) => pipelinesApi.getRunDetail(runId, signal),
    enabled: Boolean(runId),
    refetchInterval: ({ state }) => pipelineRunDetailPollInterval(sseConnected, state.data),
  });

  const actionsQuery = useQuery({
    queryKey: queryKeys.pipelineRunActions(runId),
    queryFn: ({ signal }) => pipelinesApi.listRunActions(runId, { limit: 500 }, signal),
    enabled: Boolean(runId),
    refetchInterval: () => pipelineRunPollInterval(sseConnected, detailQuery.data?.run.status),
  });

  useEffect(() => {
    setSseConnected(false);
    if (!runId) return;
    return startPipelineRunSync({
      projectId,
      runId,
      queryClient,
      onConnectionChange: setSseConnected,
    });
  }, [projectId, runId, queryClient]);

  return {
    detail: detailQuery.data,
    actions: actionsQuery.data ?? [],
    loading: detailQuery.isPending,
    error: detailQuery.error,
    sseConnected,
  };
}
