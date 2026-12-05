import { ChevronDown, ChevronRight, FileText, ShieldAlert } from "lucide-react";
import { AnimatePresence, LayoutGroup, m } from "motion/react";
import { useId, useState } from "react";
import type { PipelineNodeRunRecord, PipelineRunDetail } from "@/api/types";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { transition } from "@/lib/motion";
import { ActiveBar } from "@/ui/ActiveBar";
import { Badge, StatusDot } from "@/ui/Badge";
import { Drawer } from "@/ui/Drawer";
import { actionStatus, EXECUTOR_LABEL_KEY, EXECUTOR_TONE, runStatus, type Tone } from "@/ui/status";
import { LiveDuration } from "@/ui/Time";
import { attemptsByNode, nodeRunning, type RunView, runNodes } from "./runModel";

const TONE_TEXT: Record<Tone, string> = {
  accent: "text-accent-text",
  warning: "text-warning-text",
  success: "text-success-text",
  danger: "text-danger-text",
  purple: "text-purple-text",
  neutral: "text-fg-faint",
};

interface StageNavProps {
  detail: PipelineRunDetail;
  view: RunView;
  onSelect: (target: string) => void;
}

function isSelected(view: RunView, nodeRun: PipelineNodeRunRecord): boolean {
  return view.kind === "node" && view.nodeRun.nodeRunId === nodeRun.nodeRunId;
}

/**
 * Unified collapsible stages tree: borderless single-focus selection with a gliding 2px indicator
 * bar. Expanded stages keep Level-1 calm so focus lands squarely on the selected attempt row.
 */
export function StageList({ detail, view, onSelect }: StageNavProps) {
  const { t } = useI18n();
  const groupId = useId();
  const attempts = attemptsByNode(detail.nodeRuns);
  const nodes = runNodes(detail);
  const [expandedByNode, setExpandedByNode] = useState<Record<string, boolean>>({});

  const completedStages = nodes.filter((n) =>
    (attempts.get(n.id) ?? []).some((nr) => nr.status === "completed"),
  ).length;

  const isExpanded = (nodeId: string, runs: PipelineNodeRunRecord[]): boolean => {
    if (runs.length === 0) return false;
    if (expandedByNode[nodeId] !== undefined) return expandedByNode[nodeId];
    return runs.length > 1;
  };

  const toggle = (nodeId: string, current: boolean) => {
    setExpandedByNode((prev) => ({ ...prev, [nodeId]: !current }));
  };

  return (
    <LayoutGroup id={groupId}>
      <nav aria-label={t("pipelines.stages")} className="flex flex-col gap-1 p-2 select-none">
        <button
          type="button"
          onClick={() => onSelect("overview")}
          aria-current={view.kind === "overview" || undefined}
          className={cn(
            "relative flex w-full cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus",
            view.kind === "overview"
              ? "bg-surface-elevated font-medium text-fg"
              : "text-fg-muted hover:bg-surface-hover hover:text-fg",
          )}
        >
          {view.kind === "overview" && <ActiveBar layoutId="stage-active" />}
          <FileText className="size-3.5 shrink-0" />
          <span className="flex-1 text-small">{t("nav.overview")}</span>
        </button>

        <div className="mt-2 flex items-center justify-between px-2 pb-1">
          <span className="font-mono text-micro font-semibold tracking-wider text-fg-faint uppercase">
            {t("pipelines.stages")}
          </span>
          <span className="font-mono text-micro text-fg-faint tabular-nums">
            {completedStages}/{nodes.length}
          </span>
        </div>

        <ul className="flex flex-col gap-0.5">
          {nodes.map((node, index) => {
            const runs = attempts.get(node.id) ?? [];
            const latest = runs.at(-1);
            const expanded = isExpanded(node.id, runs);
            const stageSelected = runs.some((nr) => isSelected(view, nr));
            const stageActive = stageSelected && !expanded;
            const isCurrent = detail.run.currentNodeId === node.id;

            return (
              <li key={node.id} className="flex flex-col">
                <div className="flex items-center gap-0.5">
                  {runs.length > 0 ? (
                    <button
                      type="button"
                      aria-label={
                        expanded
                          ? t("pipelines.collapseAttempts", { name: node.name })
                          : t("pipelines.expandAttempts", { name: node.name })
                      }
                      aria-expanded={expanded}
                      onClick={() => toggle(node.id, expanded)}
                      className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-xs text-fg-faint transition-colors outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
                    >
                      <ChevronRight
                        className={cn(
                          "size-3 transition-transform duration-150",
                          expanded && "rotate-90 text-fg-muted",
                        )}
                      />
                    </button>
                  ) : (
                    <span className="size-5 shrink-0" aria-hidden />
                  )}

                  <button
                    type="button"
                    disabled={!latest}
                    onClick={() => latest && onSelect(latest.nodeRunId)}
                    aria-current={stageActive ? "page" : undefined}
                    className={cn(
                      "relative flex min-w-0 flex-1 items-center gap-1.5 rounded-sm px-2 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus",
                      !latest
                        ? "cursor-default opacity-45"
                        : stageActive
                          ? "cursor-pointer bg-surface-elevated text-fg"
                          : stageSelected || isCurrent
                            ? "cursor-pointer text-fg hover:bg-surface-hover"
                            : "cursor-pointer text-fg-muted hover:bg-surface-hover hover:text-fg",
                    )}
                  >
                    {stageActive && <ActiveBar layoutId="stage-active" />}
                    {latest ? (
                      <StatusDot
                        look={runStatus(latest.status, latest.humanWait)}
                        className="size-2"
                      />
                    ) : (
                      <span className="size-2 shrink-0 rounded-full border border-border-strong" />
                    )}
                    <span className="shrink-0 font-mono text-micro text-fg-faint tabular-nums">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-small",
                        stageSelected || isCurrent ? "font-semibold text-fg" : "font-medium",
                      )}
                      title={`${node.name} (${node.id})`}
                    >
                      {node.name}
                    </span>

                    <div className="flex shrink-0 items-center gap-1">
                      {node.gate === "manual" && (
                        <ShieldAlert
                          className="size-3 text-purple-text"
                          aria-label={t("pipelines.manualGate")}
                        />
                      )}
                      {runs.length > 1 ? (
                        <Badge tone="warning" className="px-1 py-0 font-mono">
                          ×{runs.length}
                        </Badge>
                      ) : (
                        <Badge tone={EXECUTOR_TONE[node.executor]} className="px-1 py-0 font-mono">
                          {t(EXECUTOR_LABEL_KEY[node.executor])}
                        </Badge>
                      )}
                    </div>
                  </button>
                </div>

                <AnimatePresence initial={false}>
                  {expanded && runs.length > 0 && (
                    <m.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={transition.collapse}
                      className="overflow-hidden"
                    >
                      <ul className="ml-2.5 flex flex-col gap-0.5 border-l border-border-subtle py-0.5 pl-2.5">
                        {runs.map((nr) => {
                          const selected = isSelected(view, nr);
                          const look = nr.finalAction
                            ? actionStatus(nr.finalAction)
                            : runStatus(nr.status, nr.humanWait);
                          return (
                            <li key={nr.nodeRunId}>
                              <button
                                type="button"
                                onClick={() => onSelect(nr.nodeRunId)}
                                aria-current={selected || undefined}
                                className={cn(
                                  "relative flex w-full cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1 text-left font-mono text-micro transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus",
                                  selected
                                    ? "bg-surface-elevated font-semibold text-fg"
                                    : "text-fg-muted hover:bg-surface-hover hover:text-fg",
                                )}
                              >
                                {selected && <ActiveBar layoutId="stage-active" />}
                                <span className="shrink-0 tabular-nums">{nr.attempt}</span>
                                <span
                                  className={cn("min-w-0 flex-1 truncate", TONE_TEXT[look.tone])}
                                >
                                  {t(look.labelKey)}
                                </span>
                                <LiveDuration
                                  className="shrink-0 text-fg-faint tabular-nums"
                                  startedAt={nr.startedAt}
                                  finishedAt={nr.finishedAt}
                                  durationMs={nr.durationMs}
                                  running={
                                    nodeRunning(nr) && nr.nodeRunId === detail.run.activeNodeRunId
                                  }
                                />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </m.div>
                  )}
                </AnimatePresence>
              </li>
            );
          })}
        </ul>
      </nav>
    </LayoutGroup>
  );
}

/**
 * Phones: a compact current-stage selector bar that opens the full collapsible stages tree in a
 * bottom drawer instead of squeezing stages into overflowing chips.
 */
export function StageDrawerBar({ detail, view, onSelect }: StageNavProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const nodes = runNodes(detail);
  const attempts = attemptsByNode(detail.nodeRuns);
  const reachedCount = nodes.filter((n) => (attempts.get(n.id)?.length ?? 0) > 0).length;

  const currentLabel =
    view.kind === "overview"
      ? t("nav.overview")
      : `${nodes.find((n) => n.id === view.nodeRun.nodeId)?.name ?? view.nodeRun.nodeId}${
          (attempts.get(view.nodeRun.nodeId)?.length ?? 0) > 1 ? ` · ${view.nodeRun.attempt}` : ""
        }`;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-10 shrink-0 cursor-pointer items-center justify-between gap-2 border-b border-border-subtle bg-surface px-3.5 text-left transition-colors outline-none hover:bg-surface-hover"
      >
        <span className="flex min-w-0 items-center gap-2">
          {view.kind === "overview" ? (
            <FileText className="size-3.5 shrink-0 text-fg-muted" />
          ) : (
            <StatusDot
              look={runStatus(view.nodeRun.status, view.nodeRun.humanWait)}
              className="size-2"
            />
          )}
          <span className="truncate text-small font-medium text-fg">{currentLabel}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 font-mono text-micro text-fg-faint tabular-nums">
          <span>
            {t("pipelines.stagesProgress", { reached: reachedCount, total: nodes.length })}
          </span>
          <ChevronDown className="size-3.5" />
        </span>
      </button>

      <Drawer
        open={open}
        onOpenChange={setOpen}
        title={t("pipelines.stagesTitle")}
        className="h-[75dvh]"
      >
        <div className="min-h-0 flex-1 overflow-y-auto pb-4">
          <StageList
            detail={detail}
            view={view}
            onSelect={(target) => {
              onSelect(target);
              setOpen(false);
            }}
          />
        </div>
      </Drawer>
    </>
  );
}
