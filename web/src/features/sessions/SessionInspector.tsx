import { Download, FileText, Timer, X } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { apiUrl } from "@/api/client";
import type { SessionDetail } from "@/api/types";
import { useSessionEvents } from "@/live/session";
import { cn } from "@/lib/cn";
import { cacheHitRate, formatBytes, formatDateTime, formatTokenCount } from "@/lib/formatters";
import { useCancelJob } from "@/queries/jobs";
import { useSession, useSessionArtifacts, useSessionJobs } from "@/queries/sessions";
import { Badge, StatusBadge } from "@/ui/Badge";
import { buttonVariants } from "@/ui/Button";
import { SectionLabel } from "@/ui/Card";
import { confirm } from "@/ui/confirm";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { KeyValue } from "@/ui/KeyValue";
import { ListGroup, ListRow } from "@/ui/ListRow";
import { jobStatus, sessionStatus } from "@/ui/status";
import { TabPanel, Tabs } from "@/ui/Tabs";
import { LiveCountdown } from "@/ui/Time";

type InspectorTab = "overview" | "events" | "artifacts" | "jobs";

function ContextBar({ used, total }: { used: number; total: number }) {
  const ratio = Math.min(100, Math.round((used / total) * 100));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between text-small">
        <span className="text-fg-muted">Context window</span>
        <span className="text-fg tabular-nums">
          {formatTokenCount(used)} / {formatTokenCount(total)} · {ratio}%
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-300",
            ratio > 85 ? "bg-danger-solid" : ratio > 60 ? "bg-warning-solid" : "bg-accent-solid",
          )}
          style={{ width: `${Math.max(2, ratio)}%` }}
        />
      </div>
    </div>
  );
}

function Overview({ detail }: { detail: SessionDetail }) {
  const { session, usage } = detail;
  const hit = usage ? cacheHitRate(usage) : null;
  return (
    <div className="flex flex-col gap-5 p-4">
      <KeyValue
        items={[
          ["Status", <StatusBadge key="s" look={sessionStatus(session.status)} />],
          [
            "Session",
            <span key="id" className="font-mono text-small break-all">
              {session.sessionId}
            </span>,
          ],
          ["Runtime", session.runtime ?? "-"],
          ["Model", session.model ?? usage?.lastModel ?? "Default"],
          ["Effort", session.reasoningEffort ?? "Default"],
          ["Source", session.externalChannel ?? session.source ?? "api"],
          ["Created", formatDateTime(session.createdAt)],
          ["Last active", formatDateTime(session.lastActiveAt)],
        ]}
      />
      {usage && (
        <section className="flex flex-col gap-3">
          <SectionLabel>Usage · {usage.turnCount} turns</SectionLabel>
          {usage.contextUsedTokens !== undefined && usage.contextWindowTokens ? (
            <ContextBar used={usage.contextUsedTokens} total={usage.contextWindowTokens} />
          ) : null}
          <KeyValue
            items={[
              ["Total", formatTokenCount(usage.totalTokens)],
              ["Input", formatTokenCount(usage.inputTokens)],
              [
                "Cached",
                `${formatTokenCount(usage.cacheReadTokens)}${hit === null ? "" : ` · ${hit}%`}`,
              ],
              ["Output", formatTokenCount(usage.outputTokens)],
              ["Reasoning", formatTokenCount(usage.reasoningTokens)],
            ]}
          />
        </section>
      )}
    </div>
  );
}

/** Compact runtime, model, context window and token usage for an embedded agent node. */
export function SessionRuntimeSummary({ sessionId }: { sessionId: string }) {
  const { data: detail } = useSession(sessionId);
  if (!detail) return <Loading />;
  const { session, usage } = detail;
  const hit = usage ? cacheHitRate(usage) : null;
  return (
    <section className="flex flex-col gap-3">
      <SectionLabel>Agent session</SectionLabel>
      <KeyValue
        items={[
          [
            "Session",
            <span key="id" className="font-mono text-caption break-all">
              {session.sessionId}
            </span>,
          ],
          ["Runtime", session.runtime ?? "-"],
          ["Model", session.model ?? usage?.lastModel ?? "Default"],
          ...(session.reasoningEffort ? ([["Effort", session.reasoningEffort]] as const) : []),
        ]}
      />
      {usage && (
        <div className="flex flex-col gap-2.5">
          {usage.contextUsedTokens !== undefined && usage.contextWindowTokens ? (
            <ContextBar used={usage.contextUsedTokens} total={usage.contextWindowTokens} />
          ) : null}
          <KeyValue
            items={[
              ["Turns", String(usage.turnCount)],
              ["Total", formatTokenCount(usage.totalTokens)],
              ["Input", formatTokenCount(usage.inputTokens)],
              [
                "Cached",
                `${formatTokenCount(usage.cacheReadTokens)}${hit === null ? "" : ` · ${hit}%`}`,
              ],
              ["Output", formatTokenCount(usage.outputTokens)],
              ...(usage.reasoningTokens > 0
                ? ([["Reasoning", formatTokenCount(usage.reasoningTokens)]] as const)
                : []),
            ]}
          />
        </div>
      )}
    </section>
  );
}

export function SessionEventsPanel({ sessionId }: { sessionId: string }) {
  const events = useSessionEvents(sessionId);
  const [filter, setFilter] = useState("");
  const query = useDeferredValue(filter.trim().toLowerCase());
  const shown = (query ? events.filter((e) => e.type.toLowerCase().includes(query)) : events)
    .slice()
    .reverse();
  return (
    <div className="flex min-h-0 flex-col">
      <div className="p-3">
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by type"
          aria-label="Filter events"
          className="h-control-sm"
        />
      </div>
      {shown.length === 0 ? (
        <EmptyState title="No events" />
      ) : (
        <div className="divide-y divide-border-subtle border-t border-border-subtle">
          {shown.map((event) => (
            <details key={event.id} className="group px-4 py-2 offscreen-skip">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-small [&::-webkit-details-marker]:hidden">
                <span className="w-10 shrink-0 text-caption text-fg-faint tabular-nums">
                  #{event.sequence}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-fg">{event.type}</span>
                <span className="shrink-0 text-caption text-fg-faint">
                  {formatDateTime(event.createdAt).slice(6)}
                </span>
              </summary>
              <pre className="mt-2 max-h-72 overflow-auto rounded-sm bg-muted p-2 font-mono text-caption text-fg-muted select-text">
                {JSON.stringify(event.payload, null, 2)}
              </pre>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

export function SessionArtifactsPanel({ sessionId }: { sessionId: string }) {
  const { data, isPending } = useSessionArtifacts(sessionId);
  const artifacts = (data ?? []).filter((a) => a.kind !== "agent-message");
  if (isPending) return <Loading />;
  if (artifacts.length === 0)
    return (
      <EmptyState
        icon={<FileText />}
        title="No artifacts"
        description="Files the agent produces show up here."
      />
    );
  return (
    <div className="p-3">
      <ListGroup>
        {artifacts.map((a) => (
          <ListRow
            key={a.id}
            title={a.path.split("/").at(-1) ?? a.path}
            meta={`${a.kind} · ${formatBytes(a.sizeBytes)} · ${formatDateTime(a.createdAt)}`}
            actions={
              <a
                href={apiUrl(
                  `/sessions/${encodeURIComponent(a.originId)}/artifacts/${encodeURIComponent(a.id)}`,
                )}
                target="_blank"
                rel="noreferrer"
                aria-label="Open artifact"
                className={cn(
                  buttonVariants({ variant: "ghost", size: "sm" }),
                  "size-control-sm px-0",
                )}
              >
                <Download />
              </a>
            }
          />
        ))}
      </ListGroup>
    </div>
  );
}

function Jobs({ sessionId, projectId }: { sessionId: string; projectId: string }) {
  const { data, isPending } = useSessionJobs(sessionId);
  const cancel = useCancelJob(projectId);
  if (isPending) return <Loading />;
  if (!data || data.length === 0)
    return (
      <EmptyState
        icon={<Timer />}
        title="No scheduled jobs"
        description="Wake-ups the agent schedules for itself show up here."
      />
    );
  return (
    <div className="p-3">
      <ListGroup>
        {data.map((job) => {
          const look = jobStatus(job.status);
          return (
            <ListRow
              key={job.jobId}
              title={job.name}
              meta={job.prompt}
              trailing={
                job.status === 1 ? (
                  <LiveCountdown targetAt={job.triggerAt} unit="minutes" />
                ) : (
                  <Badge tone={look.tone}>{look.label}</Badge>
                )
              }
              actions={
                job.status === 1 ? (
                  <IconButton
                    label="Cancel job"
                    icon={<X />}
                    size="sm"
                    onClick={async () => {
                      if (
                        await confirm({
                          title: `Cancel “${job.name}”?`,
                          confirmLabel: "Cancel job",
                          danger: true,
                        })
                      ) {
                        cancel.mutate(job.jobId);
                      }
                    }}
                  />
                ) : undefined
              }
            />
          );
        })}
      </ListGroup>
    </div>
  );
}

/** Everything about a session beside its conversation: status, usage, events, files and jobs. */
export function SessionInspector({ sessionId }: { sessionId: string }) {
  const [tab, setTab] = useState<InspectorTab>("overview");
  const { data: detail } = useSession(sessionId);
  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      className="min-h-0 flex-1"
      items={[
        { value: "overview", label: "Overview" },
        { value: "events", label: "Events" },
        { value: "artifacts", label: "Files" },
        { value: "jobs", label: "Jobs" },
      ]}
    >
      <TabPanel value="overview">{detail ? <Overview detail={detail} /> : <Loading />}</TabPanel>
      <TabPanel value="events">
        <SessionEventsPanel sessionId={sessionId} />
      </TabPanel>
      <TabPanel value="artifacts">
        <SessionArtifactsPanel sessionId={sessionId} />
      </TabPanel>
      <TabPanel value="jobs">
        {detail ? <Jobs sessionId={sessionId} projectId={detail.session.projectId} /> : <Loading />}
      </TabPanel>
    </Tabs>
  );
}
