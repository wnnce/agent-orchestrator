import { ArrowDownUp, ExternalLink, GitBranch } from "lucide-react";
import { useState } from "react";
import type { PipelineActionRecord, PipelineRunDetail } from "@/api/types";
import { formatDateTime } from "@/lib/formatters";
import { useI18n } from "@/lib/i18n";
import { readStored, writeStored } from "@/lib/storage";
import { AnimatedList } from "@/ui/AnimatedList";
import { Badge, StatusBadge, StatusDot } from "@/ui/Badge";
import { SectionLabel } from "@/ui/Card";
import { Collapsible } from "@/ui/Collapsible";
import { CopyButton } from "@/ui/CopyButton";
import { EmptyState } from "@/ui/EmptyState";
import { Markdown } from "@/ui/Markdown";
import { actionStatus, runStatus } from "@/ui/status";
import { LiveDuration } from "@/ui/Time";
import { CleanupsSection } from "./CleanupsSection";
import { activeNodeRun, humanWaitOf, runLinks, runNodes, runTiming } from "./runModel";

const HISTORY_ORDER_KEY = "runHistoryOrder";
type HistoryOrder = "desc" | "asc";

function TimelineItem({
  record,
  nodeName,
  onOpen,
}: {
  record: PipelineActionRecord;
  nodeName: (id: string) => string;
  onOpen?: (() => void) | undefined;
}) {
  const { t } = useI18n();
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
    <div className="relative flex gap-3">
      <StatusDot
        look={{ ...look, live: false }}
        className="relative z-10 mt-1.5 size-2.5 ring-2 ring-canvas"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge tone={look.tone}>{t(look.labelKey)}</Badge>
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
          <Collapsible
            title={<span className="font-mono text-micro">{t("pipelines.payload")}</span>}
            className="mt-1.5"
            headerClassName="min-h-7 py-1"
          >
            <pre className="max-h-60 overflow-auto font-mono text-caption text-fg-muted">
              {JSON.stringify(extra, null, 2)}
            </pre>
          </Collapsible>
        )}
      </div>
    </div>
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
  const { t } = useI18n();
  const [order, setOrder] = useState<HistoryOrder>(() =>
    readStored<HistoryOrder>(HISTORY_ORDER_KEY, "asc"),
  );
  const { run } = detail;
  const nodes = runNodes(detail);
  const nodeName = (id: string) => nodes.find((n) => n.id === id)?.name ?? id;
  const { links, branch } = runLinks(run, actions);
  const reworks = Object.values(run.loopCounts).reduce((sum, n) => sum + n, 0);
  const latest = actions.toReversed().find((a) => a.context.summary || a.context.reason);
  const runIds = new Set(detail.nodeRuns.map((nr) => nr.nodeRunId));
  const ordered = order === "desc" ? actions.toReversed() : actions;

  const toggleOrder = () => {
    const next: HistoryOrder = order === "desc" ? "asc" : "desc";
    writeStored(HISTORY_ORDER_KEY, next);
    setOrder(next);
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2.5 border-b border-border-subtle pb-5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge look={runStatus(run.status, humanWaitOf(detail))} />
          {run.outcome?.kind === "finished" && (
            <Badge tone="neutral">{t("pipelines.finishedEarly")}</Badge>
          )}
          <span className="font-mono text-caption text-fg-muted">
            <LiveDuration {...runTiming(run, activeNodeRun(detail))} />
            {reworks > 0 &&
              (reworks === 1
                ? t("pipelines.reworkCountOne", { count: reworks })
                : t("pipelines.reworkCountMany", { count: reworks }))}
          </span>
        </div>
        {run.outcome ? (
          <p className="text-body leading-relaxed break-words whitespace-pre-wrap text-fg">
            <span className="text-fg-muted">{run.outcome.actorId ?? run.outcome.actorType}: </span>
            {run.outcome.summary}
            {run.outcome.reason && run.outcome.reason !== run.outcome.summary && (
              <span className="mt-1 block text-small break-words whitespace-pre-wrap text-fg-muted">
                {run.outcome.reason}
              </span>
            )}
          </p>
        ) : (
          (run.statusSummary || latest) && (
            <p className="text-body leading-relaxed break-words whitespace-pre-wrap text-fg">
              {run.statusSummary || latest?.context.summary || latest?.context.reason}
            </p>
          )
        )}
      </header>

      {run.description && (
        <section className="flex flex-col gap-2.5 border-b border-border-subtle pb-5">
          <SectionLabel className="px-0">{t("memory.descriptionLabel")}</SectionLabel>
          <div className="max-h-96 overflow-y-auto pr-2">
            <Markdown content={run.description} className="leading-relaxed" />
          </div>
        </section>
      )}

      {(links.length > 0 || branch) && (
        <section className="flex flex-col gap-2.5 border-b border-border-subtle pb-5">
          <SectionLabel className="px-0">{t("pipelines.deliverables")}</SectionLabel>
          <div className="flex flex-wrap gap-2">
            {links.map((link) => (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                title={link.url}
                className="flex h-control-sm items-center gap-1.5 rounded-sm border border-border-subtle bg-surface px-2.5 text-small font-medium text-accent-text transition-colors hover:bg-surface-hover"
              >
                <ExternalLink className="size-3.5" />
                {link.label}
              </a>
            ))}
            {branch && (
              <span className="flex h-control-sm max-w-full min-w-0 items-center gap-1.5 rounded-sm border border-border-subtle bg-surface pr-1 pl-2.5 font-mono text-caption text-fg-muted">
                <GitBranch className="size-3.5 shrink-0 text-fg-faint" />
                <span className="min-w-0 truncate text-fg">{branch}</span>
                <CopyButton text={branch} label={t("pipelines.copyBranch")} />
              </span>
            )}
          </div>
        </section>
      )}

      <CleanupsSection runId={run.runId} cleanups={detail.cleanups} />

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <SectionLabel className="px-0">{t("pipelines.history")}</SectionLabel>
          {actions.length > 1 && (
            <button
              type="button"
              onClick={toggleOrder}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-caption text-fg-muted transition-colors outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
            >
              <ArrowDownUp className="size-3.5" />
              <span>
                {order === "desc" ? t("pipelines.newestFirst") : t("pipelines.oldestFirst")}
              </span>
            </button>
          )}
        </div>
        {ordered.length === 0 ? (
          <EmptyState title={t("pipelines.nothingHappenedYet")} />
        ) : (
          <div className="relative">
            {ordered.length > 1 && (
              <span
                aria-hidden
                className="pointer-events-none absolute top-2.5 bottom-2 left-1 w-px bg-border-subtle"
              />
            )}
            <AnimatedList
              as="ol"
              items={ordered}
              getKey={(record) => record.recordId}
              className="flex flex-col gap-5"
              renderItem={(record) => (
                <TimelineItem
                  record={record}
                  nodeName={nodeName}
                  onOpen={
                    record.nodeRunId && runIds.has(record.nodeRunId)
                      ? () => onOpenNodeRun(record.nodeRunId!)
                      : undefined
                  }
                />
              )}
            />
          </div>
        )}
      </section>
    </div>
  );
}
