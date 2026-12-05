import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";
import type { LogLevel, TaskExecutionStatus } from "@/api/types";
import { pollWhenOffline } from "@/live/status";
import { keys } from "./keys";

const EXECUTIONS_PAGE = 25;
const LOGS_PAGE = 200;

export type ExecutionFilter = "all" | Extract<TaskExecutionStatus, "success" | "failed">;

export const taskQueries = {
  list: (projectId: string) =>
    queryOptions({
      queryKey: keys.tasks(projectId),
      queryFn: async () =>
        (
          await unwrap(
            api.GET("/api/v1/projects/{projectId}/tasks", { params: { path: { projectId } } }),
          )
        ).tasks,
      meta: { errorTitle: "query.tasksLoadFailed" },
    }),
  executions: (projectId: string, taskKey: string, filter: ExecutionFilter) =>
    infiniteQueryOptions({
      queryKey: keys.taskExecutions(projectId, taskKey, filter),
      queryFn: ({ pageParam }) =>
        unwrap(
          api.GET("/api/v1/tasks/executions", {
            params: {
              query: {
                projectId,
                taskKey,
                limit: EXECUTIONS_PAGE,
                ...(filter === "all" ? {} : { status: filter }),
                ...(pageParam === undefined ? {} : { beforeId: pageParam }),
              },
            },
          }),
        ),
      initialPageParam: undefined as number | undefined,
      getNextPageParam: (page) =>
        page.hasMore && page.nextBeforeId !== null ? page.nextBeforeId : undefined,
      refetchInterval: pollWhenOffline(15_000),
      meta: { errorTitle: "query.executionsLoadFailed" },
    }),
  logs: (executionId: string, level: LogLevel | "all", finished: boolean) =>
    infiniteQueryOptions({
      queryKey: keys.executionLogs(executionId, level),
      queryFn: ({ pageParam }) =>
        unwrap(
          api.GET("/api/v1/tasks/executions/{executionId}/logs", {
            params: {
              path: { executionId },
              query: {
                limit: LOGS_PAGE,
                ...(level === "all" ? {} : { level }),
                ...(pageParam > 0 ? { afterSeq: pageParam } : {}),
              },
            },
          }),
        ),
      initialPageParam: 0,
      getNextPageParam: (page) => (page.hasMore ? page.nextAfterSeq : undefined),
      staleTime: finished ? Number.POSITIVE_INFINITY : 10_000,
      meta: { errorTitle: "query.logsLoadFailed" },
    }),
};

export const useTasks = (projectId: string) => useQuery(taskQueries.list(projectId));
export const useTaskExecutions = (projectId: string, taskKey: string, filter: ExecutionFilter) =>
  useInfiniteQuery(taskQueries.executions(projectId, taskKey, filter));
export const useExecutionLogs = (
  executionId: string,
  level: LogLevel | "all",
  finished: boolean,
  enabled = true,
) => useInfiniteQuery({ ...taskQueries.logs(executionId, level, finished), enabled });

export function useRunTask(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      unwrap(
        api.POST("/api/v1/projects/{projectId}/tasks/{taskId}/run", {
          params: { path: { projectId, taskId } },
        }),
      ),
    meta: { errorTitle: "query.taskRunFailed", successMessage: "query.taskStarted" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.taskExecutions(projectId) }),
  });
}
