import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { pipelinesApi } from "../api/pipelines";
import { queryKeys } from "../queries/keys";
import {
  pipelineRunActionsQueryOptions,
  pipelineRunDetailPollInterval,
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

  const actionsQuery = useQuery(
    pipelineRunActionsQueryOptions(runId, sseConnected, detailQuery.data),
  );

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
