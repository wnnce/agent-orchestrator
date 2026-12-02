import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";
import { pollWhenOffline } from "@/live/status";
import { keys } from "./keys";

/** Scheduled job status codes as the API reports them. */
export const JOB_STATUS = {
  completed: 0,
  pending: 1,
  running: 2,
  cancelled: 3,
  abandoned: 4,
} as const;

export const jobQueries = {
  list: (projectId: string, status?: number) =>
    queryOptions({
      queryKey: keys.jobs(projectId, status),
      queryFn: async () =>
        (
          await unwrap(
            api.GET("/api/v1/scheduled-jobs", {
              params: {
                query: { projectId, ...(status === undefined ? {} : { status }), limit: 200 },
              },
            }),
          )
        ).jobs,
      refetchInterval: pollWhenOffline(15_000),
      meta: { errorTitle: "Failed to load scheduled jobs" },
    }),
};

export const useJobs = (projectId: string, status?: number) =>
  useQuery(jobQueries.list(projectId, status));

export function useCancelJob(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) =>
      unwrap(api.POST("/api/v1/scheduled-jobs/{jobId}/cancel", { params: { path: { jobId } } })),
    meta: { errorTitle: "Failed to cancel the job", successMessage: "Job cancelled" },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.jobs(projectId) }),
        queryClient.invalidateQueries({
          queryKey: ["sessions"],
          predicate: (q) => q.queryKey[2] === "jobs",
        }),
      ]),
  });
}
