import type { QueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, use, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { api, apiUrl, unwrap } from "@/api/client";
import type { RuntimeEvent } from "@/api/events";
import { openEventStream } from "@/api/sse";
import { t } from "@/lib/i18n";
import { keys } from "@/queries/keys";
import type { SessionStreamState } from "./reducer";
import { SessionStreams } from "./store";

export type { ApprovalRequest, AssistantMessage, ChatMessage, MessagePart } from "./reducer";

export function createSessionStreams(queryClient: QueryClient): SessionStreams {
  return new SessionStreams({
    loadHistory: async (sessionId) => {
      // Without `Accept: text/event-stream` the route answers with the JSON history.
      const body = await unwrap(
        api.GET("/api/v1/sessions/{sessionId}/events", { params: { path: { sessionId } } }),
      );
      return (body as { events: RuntimeEvent[] }).events;
    },
    open: openEventStream,
    streamUrl: (sessionId, after) =>
      apiUrl(`/sessions/${encodeURIComponent(sessionId)}/events`, after > 0 ? { after } : {}),
    onEvents: (sessionId, events) => {
      for (const event of events) {
        if (event.type === "artifact.created") {
          void queryClient.invalidateQueries({ queryKey: keys.sessionArtifacts(sessionId) });
        } else if (event.type === "session.runtime_reset") {
          toast.warning(t("sessions.runtimeResetTitle"), {
            description: t("sessions.runtimeResetDescription"),
          });
        }
      }
    },
    visibility: document,
  });
}

const SessionStreamsContext = createContext<SessionStreams | null>(null);

export function SessionStreamsProvider({
  streams,
  children,
}: {
  streams: SessionStreams;
  children: ReactNode;
}) {
  return <SessionStreamsContext value={streams}>{children}</SessionStreamsContext>;
}

function useStreamState<T>(sessionId: string, select: (state: SessionStreamState) => T): T {
  const streams = use(SessionStreamsContext);
  if (!streams) throw new Error("Session stream hooks need SessionStreamsProvider");
  return useSyncExternalStore(
    (listener) => streams.subscribe(sessionId, listener),
    () => select(streams.getState(sessionId)),
  );
}

export const useSessionPhase = (sessionId: string) => useStreamState(sessionId, (s) => s.phase);
export const useSessionMessages = (sessionId: string) =>
  useStreamState(sessionId, (s) => s.messages);
export const useSessionEvents = (sessionId: string) => useStreamState(sessionId, (s) => s.events);
export const useSessionRunning = (sessionId: string) => useStreamState(sessionId, (s) => s.running);
export const useSessionApprovals = (sessionId: string) =>
  useStreamState(sessionId, (s) => s.pendingApprovals);
