import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { apiUrl } from "@/api/client";
import { DOMAIN_EVENT_TYPES, type DomainEvent } from "@/api/events";
import type { PipelineRunRecord, SessionStatus } from "@/api/types";
import { openEventStream } from "@/api/sse";
import { keys } from "@/queries/keys";
import { patchCachedSession } from "@/queries/sessions";
import { setLiveConnected } from "./status";

const BATCH_MS = 250;
const HIDDEN_DISCONNECT_MS = 30_000;
const STATE_EVENTS = new Set(["session.changed", "pipeline.run.changed"]);

/** Keeps only the newest state event of each subject; other events all stay, in order. */
export function coalesce(events: readonly DomainEvent[]): DomainEvent[] {
  const latest = new Map<string, number>();
  events.forEach((event, index) => {
    if (STATE_EVENTS.has(event.type)) latest.set(`${event.type}:${event.subject.id}`, index);
  });
  return events.filter(
    (event, index) =>
      !STATE_EVENTS.has(event.type) || latest.get(`${event.type}:${event.subject.id}`) === index,
  );
}

function patchRunInLists(
  queryClient: QueryClient,
  projectId: string,
  runId: string,
  patch: Partial<PipelineRunRecord>,
): boolean {
  let found = false;
  queryClient.setQueriesData<InfiniteData<PipelineRunRecord[]>>(
    { queryKey: keys.pipelineRuns(projectId) },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) =>
          page.map((run) => {
            if (run.runId !== runId) return run;
            found = true;
            return { ...run, ...patch };
          }),
        ),
      },
  );
  return found;
}

/** Applies a batch of a project's domain events to the query cache. */
export function applyProjectEvents(
  queryClient: QueryClient,
  projectId: string,
  events: readonly DomainEvent[],
): void {
  const stale = new Map<string, readonly unknown[]>();
  const invalidate = (key: readonly unknown[]) => stale.set(JSON.stringify(key), key);

  for (const event of coalesce(events)) {
    switch (event.type) {
      case "session.created":
        invalidate(keys.sessions(projectId));
        invalidate(keys.overview(projectId));
        break;
      case "session.changed": {
        const { sessionId, status, title } = event.data.session;
        patchCachedSession(queryClient, projectId, sessionId, {
          status,
          ...(title ? { title } : {}),
        });
        invalidate(keys.overview(projectId));
        break;
      }
      case "session.ended": {
        const status: SessionStatus = event.data.reason === "closed" ? "closed" : "archived";
        patchCachedSession(queryClient, projectId, event.data.session.sessionId, { status });
        invalidate(keys.overview(projectId));
        break;
      }
      case "turn.finished": {
        const { sessionId } = event.data.session;
        invalidate(keys.session(sessionId));
        invalidate(keys.sessionArtifacts(sessionId));
        invalidate(keys.sessionJobs(sessionId));
        invalidate(keys.sessions(projectId));
        invalidate(keys.overview(projectId));
        break;
      }
      case "pipeline.run.changed": {
        const { run } = event.data;
        const found = patchRunInLists(queryClient, projectId, run.runId, {
          status: run.status,
          currentNodeId: run.currentNodeId,
          title: run.title,
          ...(run.statusSummary === undefined ? {} : { statusSummary: run.statusSummary }),
        });
        if (!found) invalidate(keys.pipelineRuns(projectId, run.pipelineId));
        invalidate(keys.run(run.runId));
        invalidate(keys.pipelines(projectId));
        invalidate(keys.overview(projectId));
        break;
      }
      case "pipeline.node.finished":
        invalidate(keys.run(event.data.run.runId));
        invalidate(keys.runActions(event.data.run.runId));
        if (event.data.nodeRunId) invalidate(keys.nodeLogs(event.data.nodeRunId));
        break;
      case "pipeline.cleanup.failed":
        invalidate(keys.run(event.data.run.runId));
        break;
      case "task.execution.finished":
        invalidate(keys.taskExecutions(projectId));
        invalidate(keys.overview(projectId));
        break;
    }
  }

  for (const key of stale.values()) void queryClient.invalidateQueries({ queryKey: key });
}

export interface ProjectEventsOptions {
  projectId: string;
  queryClient: QueryClient;
  open?: typeof openEventStream;
  visibility?: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
}

/**
 * Follows a project's event stream into the query cache: batches events, reconnects, refreshes
 * what is on screen after a gap, and lets go of the connection while the page is hidden.
 */
export function startProjectEvents({
  projectId,
  queryClient,
  open = openEventStream,
  visibility = document,
}: ProjectEventsOptions): () => void {
  let pending: DomainEvent[] = [];
  let batchTimer: ReturnType<typeof setTimeout> | undefined;
  let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
  let close: (() => void) | undefined;
  let everConnected = false;

  const flush = () => {
    batchTimer = undefined;
    const events = pending;
    pending = [];
    applyProjectEvents(queryClient, projectId, events);
  };

  const refreshVisible = () => queryClient.invalidateQueries({ type: "active" });

  const connect = () => {
    close = open({
      url: () => apiUrl(`/projects/${encodeURIComponent(projectId)}/events`),
      events: DOMAIN_EVENT_TYPES,
      onOpen: () => {
        setLiveConnected(true);
        // The first connection follows fresh loads; later ones close a gap.
        if (everConnected) void refreshVisible();
        everConnected = true;
      },
      onClose: () => {
        setLiveConnected(false);
        // Re-evaluates each query's polling interval now that the stream is down.
        void refreshVisible();
      },
      onMessage: (data, name) => {
        if (name === "connected" || typeof data !== "object" || data === null) return;
        pending.push(data as DomainEvent);
        batchTimer ??= setTimeout(flush, BATCH_MS);
      },
    });
  };

  const disconnect = () => {
    close?.();
    close = undefined;
    setLiveConnected(false);
  };

  const onVisibility = () => {
    if (visibility.visibilityState === "hidden") {
      hiddenTimer ??= setTimeout(() => {
        hiddenTimer = undefined;
        disconnect();
      }, HIDDEN_DISCONNECT_MS);
      return;
    }
    clearTimeout(hiddenTimer);
    hiddenTimer = undefined;
    if (!close) connect();
  };

  visibility.addEventListener("visibilitychange", onVisibility);
  connect();

  return () => {
    visibility.removeEventListener("visibilitychange", onVisibility);
    clearTimeout(batchTimer);
    clearTimeout(hiddenTimer);
    disconnect();
  };
}

/** Mounted once per project layout. */
export function useProjectEvents(projectId: string): void {
  const queryClient = useQueryClient();
  useEffect(() => startProjectEvents({ projectId, queryClient }), [projectId, queryClient]);
}
