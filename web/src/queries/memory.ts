import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";
import type {
  CreateMemoryCategoryBody,
  MemoryStatus,
  UpdateMemoryBody,
  UpdateMemoryNodeBody,
} from "@/api/types";
import { keys } from "./keys";

export interface MemoryListParams {
  readonly query?: string | undefined;
  readonly keyword?: string | undefined;
  readonly status?: MemoryStatus | undefined;
  readonly limit?: number | undefined;
}

export const memoryQueries = {
  tree: (projectId: string) =>
    queryOptions({
      queryKey: keys.memoryTree(projectId),
      queryFn: () =>
        unwrap(
          api.GET("/api/v1/projects/{projectId}/memory/tree", {
            params: { path: { projectId } },
          }),
        ),
      staleTime: 15_000,
      meta: { errorTitle: "query.memoryTreeLoadFailed" },
    }),

  list: (projectId: string, params: MemoryListParams) => {
    const query = params.query?.trim() || undefined;
    const keyword = params.keyword || undefined;
    const status = query ? undefined : params.status;
    const limit = params.limit ?? 50;
    return queryOptions({
      queryKey: keys.memoryList(projectId, { query, keyword, status, limit }),
      queryFn: () =>
        unwrap(
          api.GET("/api/v1/projects/{projectId}/memory/memories", {
            params: {
              path: { projectId },
              query: {
                ...(query ? { query } : {}),
                ...(keyword ? { keyword } : {}),
                ...(status ? { status } : {}),
                limit,
              },
            },
          }),
        ),
      staleTime: 10_000,
      meta: { errorTitle: "query.memoriesLoadFailed" },
    });
  },

  detail: (projectId: string, hash: string) =>
    queryOptions({
      queryKey: keys.memoryDetail(projectId, hash),
      queryFn: () =>
        unwrap(
          api.GET("/api/v1/projects/{projectId}/memory/memories/{hash}", {
            params: { path: { projectId, hash } },
          }),
        ),
      staleTime: 15_000,
      meta: { errorTitle: "query.memoryLoadFailed" },
    }),

  revisions: (projectId: string, hash: string) =>
    queryOptions({
      queryKey: keys.memoryRevisions(projectId, hash),
      queryFn: async () =>
        (
          await unwrap(
            api.GET("/api/v1/projects/{projectId}/memory/memories/{hash}/revisions", {
              params: { path: { projectId, hash } },
            }),
          )
        ).revisions,
      staleTime: 30_000,
      meta: { errorTitle: "query.memoryRevisionsLoadFailed" },
    }),

  metrics: (projectId: string, days: number) =>
    queryOptions({
      queryKey: keys.memoryMetrics(projectId, days),
      queryFn: () =>
        unwrap(
          api.GET("/api/v1/projects/{projectId}/memory/metrics", {
            params: { path: { projectId }, query: { days } },
          }),
        ),
      staleTime: 30_000,
      meta: { errorTitle: "query.memoryMetricsLoadFailed" },
    }),
};

export function useMemoryTree(projectId: string, enabled = true) {
  return useQuery({ ...memoryQueries.tree(projectId), enabled });
}

export function useMemories(projectId: string, params: MemoryListParams, enabled = true) {
  return useQuery({ ...memoryQueries.list(projectId, params), enabled });
}

export function useMemoryDetail(projectId: string, hash: string | undefined, enabled = true) {
  return useQuery({
    ...memoryQueries.detail(projectId, hash ?? ""),
    enabled: enabled && Boolean(hash),
  });
}

export function useMemoryRevisions(projectId: string, hash: string | undefined, enabled = true) {
  return useQuery({
    ...memoryQueries.revisions(projectId, hash ?? ""),
    enabled: enabled && Boolean(hash),
  });
}

export function useMemoryMetrics(projectId: string, days: number, enabled = true) {
  return useQuery({ ...memoryQueries.metrics(projectId, days), enabled });
}

export function useCreateMemoryCategory(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateMemoryCategoryBody) =>
      unwrap(
        api.POST("/api/v1/projects/{projectId}/memory/categories", {
          params: { path: { projectId } },
          body,
        }),
      ),
    meta: {
      errorTitle: "query.memoryCategoryCreateFailed",
      successMessage: "query.memoryCategoryCreated",
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.memory(projectId) }),
  });
}

export function useUpdateMemoryNode(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, body }: { name: string; body: UpdateMemoryNodeBody }) =>
      unwrap(
        api.PATCH("/api/v1/projects/{projectId}/memory/keywords/{name}", {
          params: { path: { projectId, name } },
          body,
        }),
      ),
    meta: { errorTitle: "query.memoryNodeUpdateFailed", successMessage: "query.memoryNodeUpdated" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.memory(projectId) }),
  });
}

export function useMergeMemoryNode(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, into }: { name: string; into: string }) =>
      unwrap(
        api.POST("/api/v1/projects/{projectId}/memory/keywords/{name}/merge", {
          params: { path: { projectId, name } },
          body: { into },
        }),
      ),
    meta: { errorTitle: "query.memoryNodeMergeFailed", successMessage: "query.memoryNodeMerged" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.memory(projectId) }),
  });
}

export function useDeleteMemoryNode(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      unwrap(
        api.DELETE("/api/v1/projects/{projectId}/memory/keywords/{name}", {
          params: { path: { projectId, name } },
        }),
      ),
    meta: { errorTitle: "query.memoryNodeDeleteFailed", successMessage: "query.memoryNodeDeleted" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.memory(projectId) }),
  });
}

export function useUpdateMemory(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ hash, body }: { hash: string; body: UpdateMemoryBody }) =>
      unwrap(
        api.PATCH("/api/v1/projects/{projectId}/memory/memories/{hash}", {
          params: { path: { projectId, hash } },
          body,
        }),
      ),
    meta: { errorTitle: "query.memoryUpdateFailed", successMessage: "query.memoryUpdated" },
    onSuccess: (updated) => {
      queryClient.setQueryData(keys.memoryDetail(projectId, updated.hash), updated);
      return queryClient.invalidateQueries({ queryKey: keys.memory(projectId) });
    },
  });
}

export function useDeleteMemory(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ hash, version }: { hash: string; version: number }) =>
      unwrap(
        api.DELETE("/api/v1/projects/{projectId}/memory/memories/{hash}", {
          params: { path: { projectId, hash }, query: { version } },
        }),
      ),
    meta: { errorTitle: "query.memoryDeleteFailed", successMessage: "query.memoryDeleted" },
    onSuccess: (_data, { hash }) => {
      queryClient.removeQueries({ queryKey: keys.memoryDetail(projectId, hash) });
      return queryClient.invalidateQueries({ queryKey: keys.memory(projectId) });
    },
  });
}

export function useReloadMemory(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      unwrap(
        api.POST("/api/v1/projects/{projectId}/reload/{kind}", {
          params: { path: { projectId, kind: "memory" } },
        }),
      ),
    meta: { errorTitle: "query.memoryReloadFailed", successMessage: "query.memoryReloaded" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.memory(projectId) }),
  });
}
