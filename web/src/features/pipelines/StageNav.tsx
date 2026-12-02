import { FileText } from "lucide-react";
import type { PipelineNodeRunRecord, PipelineRunDetail } from "@/api/types";
import { cn } from "@/lib/cn";
import { StatusDot } from "@/ui/Badge";
import { EXECUTOR_LABEL, runStatus } from "@/ui/status";
import { LiveDuration } from "@/ui/Time";
import { attemptsByNode, nodeRunning, type RunView, runNodes } from "./runModel";

interface StageNavProps {
  detail: PipelineRunDetail;
  view: RunView;
  onSelect: (target: string) => void;
}

function isSelected(view: RunView, nodeRun: PipelineNodeRunRecord): boolean {
  return view.kind === "node" && view.nodeRun.nodeRunId === nodeRun.nodeRunId;
}

/** Desktop: the run's stages top to bottom, each with its attempts. */
export function StageList({ detail, view, onSelect }: StageNavProps) {
  const attempts = attemptsByNode(detail.nodeRuns);
  const item =
    "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-focus";
  return (
    <nav aria-label="Stages" className="flex flex-col gap-1 p-2">
      <button
        type="button"
        onClick={() => onSelect("overview")}
        aria-current={view.kind === "overview" || undefined}
        className={cn(item, view.kind === "overview" && "bg-accent-soft hover:bg-accent-soft")}
      >
        <FileText className="size-4 text-fg-muted" />
        <span className="text-body font-medium">Overview</span>
      </button>
      <div className="my-1 h-px bg-border-subtle" />
      {runNodes(detail).map((node, index) => {
        const runs = attempts.get(node.id) ?? [];
        const latest = runs.at(-1);
        return (
          <div key={node.id} className="flex flex-col">
            <div className="flex items-center gap-2 px-2.5 pt-2 pb-1 text-caption text-fg-muted">
              <span className="tabular-nums">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate font-semibold tracking-wide uppercase">
                {node.name}
              </span>
              <span>{EXECUTOR_LABEL[node.executor]}</span>
            </div>
            {latest ? (
              runs.toReversed().map((nr) => (
                <button
                  key={nr.nodeRunId}
                  type="button"
                  onClick={() => onSelect(nr.nodeRunId)}
                  aria-current={isSelected(view, nr) || undefined}
                  className={cn(
                    item,
                    isSelected(view, nr) && "bg-accent-soft hover:bg-accent-soft",
                  )}
                >
                  <StatusDot look={runStatus(nr.status, nr.humanWait)} />
                  <span className="min-w-0 flex-1 truncate text-body">
                    {runs.length > 1
                      ? `Attempt ${nr.attempt}`
                      : runStatus(nr.status, nr.humanWait).label}
                  </span>
                  <LiveDuration
                    className="text-caption text-fg-faint"
                    startedAt={nr.startedAt}
                    finishedAt={nr.finishedAt}
                    durationMs={nr.durationMs}
                    running={nodeRunning(nr) && nr.nodeRunId === detail.run.activeNodeRunId}
                  />
                </button>
              ))
            ) : (
              <div className="px-2.5 py-2 text-small text-fg-faint">Not reached</div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

/** Phones: the same choices as a row of chips that scrolls sideways. */
export function StageChips({ detail, view, onSelect }: StageNavProps) {
  const attempts = attemptsByNode(detail.nodeRuns);
  const chip =
    "flex h-control-sm shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-small font-medium whitespace-nowrap outline-none";
  return (
    <nav
      aria-label="Stages"
      className="flex shrink-0 [scrollbar-width:none] gap-2 overflow-x-auto border-b border-border-subtle px-4 py-2"
    >
      <button
        type="button"
        onClick={() => onSelect("overview")}
        className={cn(
          chip,
          view.kind === "overview"
            ? "border-accent bg-accent-soft text-accent-text"
            : "border-border bg-surface text-fg-muted",
        )}
      >
        Overview
      </button>
      {runNodes(detail).flatMap((node) => {
        const runs = attempts.get(node.id) ?? [];
        if (runs.length === 0) {
          return [
            <span
              key={node.id}
              className={cn(chip, "cursor-default border-dashed border-border text-fg-faint")}
            >
              {node.name}
            </span>,
          ];
        }
        return runs.map((nr) => (
          <button
            key={nr.nodeRunId}
            type="button"
            onClick={() => onSelect(nr.nodeRunId)}
            className={cn(
              chip,
              isSelected(view, nr)
                ? "border-accent bg-accent-soft text-accent-text"
                : "border-border bg-surface text-fg",
            )}
          >
            <StatusDot look={runStatus(nr.status, nr.humanWait)} className="size-1.5" />
            {node.name}
            {runs.length > 1 && <span className="text-fg-faint">#{nr.attempt}</span>}
          </button>
        ));
      })}
    </nav>
  );
}
