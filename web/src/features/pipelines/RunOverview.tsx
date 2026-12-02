import { ExternalLink, GitBranch } from "lucide-react";
import type { PipelineActionRecord, PipelineRunDetail } from "@/api/types";
import { formatDateTime } from "@/lib/formatters";
import { Badge, StatusBadge, StatusDot } from "@/ui/Badge";
import { Card, SectionLabel } from "@/ui/Card";
import { CopyButton } from "@/ui/CopyButton";
import { EmptyState } from "@/ui/EmptyState";
import { actionStatus, runStatus } from "@/ui/status";
import { LiveDuration } from "@/ui/Time";
import { CleanupsSection } from "./CleanupsSection";
import { activeNodeRun, humanWaitOf, runLinks, runNodes, runTiming } from "./runModel";

const OUTCOME = {
  completed: "Completed",
  finished: "Finished early",
  cancelled: "Cancelled",
} as const;

function TimelineItem({
  record,
  nodeName,
  onOpen,
}: {
  record: PipelineActionRecord;
  nodeName: (id: string) => string;
  onOpen?: (() => void) | undefined;
}) {
  const look = actionStatus(record.action);
  const { context } = record;
  const text =
    context.summary || context.feedback || context.reason || context.question || context.humanNote;
  const extra = {
    ...(context.data ? { data: context.data } : {}),
    ...(context.values ? { values: context.values } : {}),
    ...(context.metadata ? { metadata: context.metadata } : {}),
  };
  return (
    <li className="relative flex gap-3 pb-5 last:pb-0">
      <span className="absolute top-4 bottom-0 left-1 w-px bg-border-subtle" />
      <StatusDot look={{ ...look, live: false }} className="mt-1.5 size-2.5 ring-2 ring-canvas" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge tone={look.tone}>{look.label}</Badge>
          <button
            type="button"
            disabled={!onOpen}
            onClick={onOpen}
            className="text-left text-small font-medium text-fg enabled:cursor-pointer enabled:hover:underline"
          >
            {nodeName(record.nodeId)}
            {record.toNodeId && record.toNodeId !== record.nodeId
              ? ` → ${nodeName(record.toNodeId)}`
              : ""}
          </button>
          <span className="text-caption text-fg-faint">
            {record.actorId ?? record.actorType} · {formatDateTime(record.createdAt)}
          </span>
        </div>
        {text && (
          <p className="mt-1 text-body break-words whitespace-pre-wrap text-fg-muted">{text}</p>
        )}
        {Object.keys(extra).length > 0 && (
          <details className="mt-1">
            <summary className="cursor-pointer text-caption text-fg-faint">Details</summary>
            <pre className="mt-1 max-h-60 overflow-auto rounded-sm bg-muted p-2 font-mono text-caption text-fg-muted">
              {JSON.stringify(extra, null, 2)}
            </pre>
          </details>
        )}
      </div>
    </li>
  );
}

/** The run at a glance: where it stands, what it produced, and everything that happened. */
export function RunOverview({
  detail,
  actions,
  onOpenNodeRun,
}: {
  detail: PipelineRunDetail;
  actions: PipelineActionRecord[];
  onOpenNodeRun: (nodeRunId: string) => void;
}) {
  const { run } = detail;
  const nodes = runNodes(detail);
  const nodeName = (id: string) => nodes.find((n) => n.id === id)?.name ?? id;
  const { links, branch } = runLinks(run, actions);
  const reworks = Object.values(run.loopCounts).reduce((sum, n) => sum + n, 0);
  const latest = actions.toReversed().find((a) => a.context.summary || a.context.reason);
  const runIds = new Set(detail.nodeRuns.map((nr) => nr.nodeRunId));

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge look={runStatus(run.status, humanWaitOf(detail))} />
          {run.outcome?.kind === "finished" && <Badge tone="neutral">{OUTCOME.finished}</Badge>}
          <span className="text-small text-fg-muted">
            <LiveDuration {...runTiming(run, activeNodeRun(detail))} />
            {reworks > 0 && ` · ${reworks} rework${reworks === 1 ? "" : "s"}`}
          </span>
        </div>
        {run.outcome ? (
          <p className="text-body text-fg">
            <span className="text-fg-muted">{run.outcome.actorId ?? run.outcome.actorType}: </span>
            {run.outcome.summary}
            {run.outcome.reason && run.outcome.reason !== run.outcome.summary && (
              <span className="block text-small text-fg-muted">{run.outcome.reason}</span>
            )}
          </p>
        ) : (
          (run.statusSummary || latest) && (
            <p className="text-body text-fg">
              {run.statusSummary || latest?.context.summary || latest?.context.reason}
            </p>
          )
        )}
        {run.description && (
          <p className="text-small whitespace-pre-wrap text-fg-muted">{run.description}</p>
        )}
      </Card>

      {(links.length > 0 || branch) && (
        <section className="flex flex-col gap-2">
          <SectionLabel>Deliverables</SectionLabel>
          <div className="flex flex-wrap gap-2">
            {links.map((link) => (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                title={link.url}
                className="flex h-control-sm items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-small font-medium text-accent-text hover:bg-surface-hover"
              >
                <ExternalLink className="size-3.5" />
                {link.label}
              </a>
            ))}
            {branch && (
              <span className="flex h-control-sm max-w-full min-w-0 items-center gap-1.5 rounded-md border border-border bg-surface pr-1 pl-3 font-mono text-small">
                <GitBranch className="size-3.5 text-fg-muted" />
                <span className="min-w-0 truncate">{branch}</span>
                <CopyButton text={branch} label="Copy branch" />
              </span>
            )}
          </div>
        </section>
      )}

      <CleanupsSection runId={run.runId} cleanups={detail.cleanups} />

      <section className="flex flex-col gap-3">
        <SectionLabel>History</SectionLabel>
        {actions.length === 0 ? (
          <EmptyState title="Nothing has happened yet" />
        ) : (
          <ol className="flex flex-col [&>li:last-child>span:first-child]:hidden">
            {actions.toReversed().map((record) => (
              <TimelineItem
                key={record.recordId}
                record={record}
                nodeName={nodeName}
                onOpen={
                  record.nodeRunId && runIds.has(record.nodeRunId)
                    ? () => onOpenNodeRun(record.nodeRunId!)
                    : undefined
                }
              />
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
