import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router";
import { api, unwrap } from "@/api/client";
import type { ProjectMetricsRange, ProjectSummary, ReloadKind } from "@/api/types";
import { pollWhenOffline } from "@/live/status";
import { keys } from "./keys";

export const projectQueries = {
  list: () =>
    queryOptions({
      queryKey: keys.projects(),
      queryFn: async () => (await unwrap(api.GET("/api/v1/projects"))).projects,
      staleTime: 60_000,
      meta: { errorTitle: "query.projectsLoadFailed" },
    }),
  overview: (projectId: string) =>
    queryOptions({
      queryKey: keys.overview(projectId),
      queryFn: () =>
        unwrap(
          api.GET("/api/v1/projects/{projectId}/overview", { params: { path: { projectId } } }),
        ),
      refetchInterval: pollWhenOffline(15_000),
      meta: { errorTitle: "query.overviewLoadFailed" },
    }),
  metrics: (projectId: string, range: ProjectMetricsRange, tz: string) =>
    queryOptions({
      queryKey: keys.metrics(projectId, range, tz),
      queryFn: () =>
        unwrap(
          api.GET("/api/v1/projects/{projectId}/metrics", {
            params: { path: { projectId }, query: { range, tz } },
          }),
        ),
      staleTime: 60_000,
      meta: { errorTitle: "query.metricsLoadFailed" },
    }),
  skills: (projectId: string) =>
    queryOptions({
      queryKey: keys.projectConfig(projectId, "skills"),
      queryFn: async () =>
        (
          await unwrap(
            api.GET("/api/v1/projects/{projectId}/skills", { params: { path: { projectId } } }),
          )
        ).skills,
      staleTime: 60_000,
    }),
  tools: (projectId: string) =>
    queryOptions({
      queryKey: keys.projectConfig(projectId, "tools"),
      queryFn: async () =>
        (
          await unwrap(
            api.GET("/api/v1/projects/{projectId}/tools", { params: { path: { projectId } } }),
          )
        ).tools,
      staleTime: 60_000,
    }),
  hooks: (projectId: string) =>
    queryOptions({
      queryKey: keys.projectConfig(projectId, "hooks"),
      queryFn: async () =>
        (
          await unwrap(
            api.GET("/api/v1/projects/{projectId}/hooks", { params: { path: { projectId } } }),
          )
        ).hooks,
      staleTime: 60_000,
    }),
  listeners: (projectId: string) =>
    queryOptions({
      queryKey: keys.projectConfig(projectId, "listeners"),
      queryFn: async () =>
        (
          await unwrap(
            api.GET("/api/v1/projects/{projectId}/listeners", { params: { path: { projectId } } }),
          )
        ).listeners,
      staleTime: 15_000,
    }),
  runtimes: () =>
    queryOptions({
      queryKey: keys.runtimes(),
      queryFn: async () => (await unwrap(api.GET("/api/v1/runtimes"))).runtimes,
      staleTime: 5 * 60_000,
      meta: { errorTitle: "query.runtimesLoadFailed" },
    }),
};

export function useProjects() {
  return useQuery(projectQueries.list());
}

/** The project of the current `/:projectId/...` route; layouts render only once it is loaded. */
export function useCurrentProject(): ProjectSummary {
  const { projectId } = useParams<{ projectId: string }>();
  const { data } = useProjects();
  const project = data?.find((p) => p.projectId === projectId);
  if (!project) throw new Error(`useCurrentProject outside a loaded project route: ${projectId}`);
  return project;
}

export function useReloadProject(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (kind: ReloadKind) =>
      unwrap(
        api.POST("/api/v1/projects/{projectId}/reload/{kind}", {
          params: { path: { projectId, kind } },
        }),
      ),
    meta: { errorTitle: "query.reloadFailed" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.project(projectId) }),
  });
}
