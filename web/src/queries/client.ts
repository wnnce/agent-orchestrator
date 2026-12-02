import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { errorMessage } from "@/lib/errorMessage";

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: { errorTitle?: string };
    mutationMeta: { errorTitle?: string; successMessage?: string };
  }
}

/**
 * The one query client. Failed queries and mutations toast here, titled by their `meta`;
 * components do not watch errors themselves.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError(error, query) {
        // A failed background refresh keeps showing the cached data; only first loads toast.
        if (query.state.data !== undefined) return;
        toast.error(query.meta?.errorTitle ?? "Failed to load", {
          description: errorMessage(error),
        });
      },
    }),
    mutationCache: new MutationCache({
      onSuccess(_data, _variables, _context, mutation) {
        const message = mutation.meta?.successMessage;
        if (message) toast.success(message);
      },
      onError(error, _variables, _context, mutation) {
        toast.error(mutation.meta?.errorTitle ?? "Action failed", {
          description: errorMessage(error),
        });
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
        retry(failureCount, error) {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
          return failureCount < 1;
        },
      },
      mutations: { retry: false },
    },
  });
}
