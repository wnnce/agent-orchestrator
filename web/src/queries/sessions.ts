import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";
import type { CreateSessionBody, SessionDetail, SessionRoute } from "@/api/types";
import { keys } from "./keys";

export const sessionQueries = {
  list: (projectId: string) =>
    queryOptions({
      queryKey: keys.sessions(projectId),
      queryFn: async () =>
        (await unwrap(api.GET("/api/v1/sessions", { params: { query: { projectId } } }))).sessions,
      meta: { errorTitle: "Failed to load sessions" },
    }),
  detail: (sessionId: string) =>
    queryOptions({
      queryKey: keys.session(sessionId),
      queryFn: () =>
        unwrap(api.GET("/api/v1/sessions/{sessionId}", { params: { path: { sessionId } } })),
      meta: { errorTitle: "Failed to load the session" },
    }),
  artifacts: (sessionId: string) =>
    queryOptions({
      queryKey: keys.sessionArtifacts(sessionId),
      queryFn: async () =>
        (
          await unwrap(
            api.GET("/api/v1/sessions/{sessionId}/artifacts", { params: { path: { sessionId } } }),
          )
        ).artifacts,
    }),
  jobs: (sessionId: string) =>
    queryOptions({
      queryKey: keys.sessionJobs(sessionId),
      queryFn: async () =>
        (await unwrap(api.GET("/api/v1/scheduled-jobs", { params: { query: { sessionId } } })))
          .jobs,
    }),
};

export const useSessions = (projectId: string) => useQuery(sessionQueries.list(projectId));
export const useSession = (sessionId: string) => useQuery(sessionQueries.detail(sessionId));
export const useSessionArtifacts = (sessionId: string) =>
  useQuery(sessionQueries.artifacts(sessionId));
export const useSessionJobs = (sessionId: string) => useQuery(sessionQueries.jobs(sessionId));

/** Applies `patch` to a session wherever it is cached: its project's list and its detail. */
export function patchCachedSession(
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
  sessionId: string,
  patch: Partial<SessionRoute>,
): void {
  queryClient.setQueryData<SessionRoute[]>(keys.sessions(projectId), (list) =>
    list?.map((s) => (s.sessionId === sessionId ? { ...s, ...patch } : s)),
  );
  queryClient.setQueryData<SessionDetail>(keys.session(sessionId), (detail) =>
    detail ? { ...detail, session: { ...detail.session, ...patch } } : detail,
  );
}

export function useCreateSession(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Omit<CreateSessionBody, "projectId">) =>
      unwrap(
        api.POST("/api/v1/projects/{projectId}/sessions", {
          params: { path: { projectId } },
          body,
        }),
      ),
    meta: { errorTitle: "Failed to create the session" },
    onSuccess: ({ session }) => {
      queryClient.setQueryData<SessionRoute[]>(keys.sessions(projectId), (list) =>
        list && !list.some((s) => s.sessionId === session.sessionId) ? [session, ...list] : list,
      );
    },
  });
}

export function useDeleteSession(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      unwrap(api.DELETE("/api/v1/sessions/{sessionId}", { params: { path: { sessionId } } })),
    meta: { errorTitle: "Failed to delete the session", successMessage: "Session deleted" },
    onSuccess: (_result, sessionId) => {
      queryClient.setQueryData<SessionRoute[]>(keys.sessions(projectId), (list) =>
        list?.filter((s) => s.sessionId !== sessionId),
      );
      queryClient.removeQueries({ queryKey: keys.session(sessionId) });
    },
  });
}

export function useRenameSession(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, title }: { sessionId: string; title: string }) =>
      unwrap(
        api.POST("/api/v1/sessions/{sessionId}/rename", {
          params: { path: { sessionId } },
          body: { title },
        }),
      ),
    meta: { errorTitle: "Failed to rename the session" },
    onSuccess: ({ sessionId, title }) =>
      patchCachedSession(queryClient, projectId, sessionId, { title }),
  });
}

export function useSendTurn(sessionId: string) {
  return useMutation({
    mutationFn: (input: string) =>
      unwrap(
        api.POST("/api/v1/sessions/{sessionId}/turns", {
          params: { path: { sessionId } },
          body: { input },
        }),
      ),
    meta: { errorTitle: "Failed to send the message" },
  });
}

export function useInterruptTurn(sessionId: string) {
  return useMutation({
    mutationFn: () =>
      unwrap(
        api.POST("/api/v1/sessions/{sessionId}/interrupt", { params: { path: { sessionId } } }),
      ),
    meta: { errorTitle: "Failed to stop the turn" },
  });
}

export function useResolveApproval(sessionId: string) {
  return useMutation({
    mutationFn: (body: { requestId: string; decision: "approved" | "rejected" }) =>
      unwrap(
        api.POST("/api/v1/sessions/{sessionId}/approvals", {
          params: { path: { sessionId } },
          body,
        }),
      ),
    meta: { errorTitle: "Failed to answer the approval" },
  });
}
