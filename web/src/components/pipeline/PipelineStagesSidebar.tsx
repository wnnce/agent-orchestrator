import React, { useState } from "react";
import { CheckCircle2, ChevronRight, Clock, FileText, ShieldAlert } from "lucide-react";
import type {
  PipelineNodeRunRecord,
  PipelineNodeSnapshot,
  PipelineRunOutcome,
  PipelineRunStatus,
} from "../../types";
import {
  PipelineNodeDuration,
  PipelineRunDuration,
  pipelineDurationWidthClassName,
  type PipelineRunTiming,
} from "./PipelineDuration";
import { getActionStyle, getExecutorStyle, getPipelineStatusStyle } from "./pipelineStatus";

interface PipelineStagesSidebarProps {
  nodes: PipelineNodeSnapshot[];
  nodeRuns: PipelineNodeRunRecord[];
  runStatus: PipelineRunStatus;
  outcome?: PipelineRunOutcome;
  currentNodeId: string;
  activeNodeRunId?: string;
  isOverviewSelected: boolean;
  selectedNodeRunId?: string | null;
  selectedUnreachedNodeId?: string | null;
  sseConnected: boolean;
  runTiming: PipelineRunTiming;
  onSelectOverview: () => void;
  onSelectNodeRun: (nodeRunId: string) => void;
  onSelectUnreachedNode: (nodeId: string) => void;
}

export function PipelineStagesSidebar({
  nodes,
  nodeRuns,
  runStatus,
  outcome,
  currentNodeId,
  activeNodeRunId,
  isOverviewSelected,
  selectedNodeRunId,
  selectedUnreachedNodeId,
  sseConnected,
  runTiming,
  onSelectOverview,
  onSelectNodeRun,
  onSelectUnreachedNode,
}: PipelineStagesSidebarProps) {
  const [expandedByNode, setExpandedByNode] = useState(() => new Map<string, boolean>());
  const attemptsByNode = new Map<string, PipelineNodeRunRecord[]>();
  for (const nr of nodeRuns.toSorted((a, b) => a.sequence - b.sequence)) {
    const list = attemptsByNode.get(nr.nodeId) ?? [];
    list.push(nr);
    attemptsByNode.set(nr.nodeId, list);
  }

  const executionNodes = nodes;
  const endLabel =
    runStatus === "settling"
      ? "Cleaning up"
      : outcome?.kind === "finished"
        ? "Finished early"
        : runStatus === "completed"
          ? "Done"
          : runStatus === "cancelled"
            ? "Cancelled"
            : "End";

  const completedStagesCount = executionNodes.filter((node) => {
    const attempts = attemptsByNode.get(node.id) ?? [];
    return attempts.some((a) => a.status === "completed");
  }).length;

  return (
    <aside className="w-full border-r border-[var(--border-default)] bg-[var(--bg-sidebar)] flex flex-col h-full overflow-hidden select-none">
      {/* Top Pinned Overview Navigation Item */}
      <div className="p-2.5 border-b border-[var(--border-subtle)] shrink-0">
        <button
          type="button"
          onClick={onSelectOverview}
          aria-current={isOverviewSelected || undefined}
          className={`w-full text-left px-2.5 py-2 rounded-[var(--radius-sm)] border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
            isOverviewSelected
              ? "bg-[var(--bg-surface-elevated)] border-[var(--border-strong)] text-[var(--text-primary)] font-semibold"
              : "bg-transparent border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
          }`}
        >
          <span className="inline-flex items-center gap-2 text-xs">
            <FileText className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            <span>总览</span>
          </span>
          {runStatus === "completed" && (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          )}
        </button>
      </div>

      {/* Stages Section Header */}
      <div className="px-3.5 pt-3 pb-1.5 flex items-center justify-between gap-2 shrink-0">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          执行阶段
        </span>
        <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
          {completedStagesCount}/{executionNodes.length}
        </span>
      </div>

      <ul
        role="list"
        aria-label="执行阶段"
        className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1"
      >
        {executionNodes.map((node, idx) => {
          const attempts = attemptsByNode.get(node.id) ?? [];
          const latestAttempt = attempts[attempts.length - 1];
          const isCurrent = currentNodeId === node.id;
          const isStageSelected =
            !isOverviewSelected &&
            (selectedUnreachedNodeId
              ? selectedUnreachedNodeId === node.id
              : Boolean(latestAttempt && attempts.some((a) => a.nodeRunId === selectedNodeRunId)));

          const stageStatus = latestAttempt?.status;
          const dotClass = stageStatus
            ? getPipelineStatusStyle(stageStatus).dotClass
            : "bg-[var(--border-strong)]";
          const execStyle = getExecutorStyle(node.executor);
          const hasMultipleAttempts = attempts.length > 1;
          const isExpanded =
            attempts.length > 0 && (expandedByNode.get(node.id) ?? hasMultipleAttempts);
          const toggleLabel = `${isExpanded ? "折叠" : "展开"} ${node.name} 的执行记录`;

          const handleStageClick = () => {
            if (latestAttempt) {
              onSelectNodeRun(latestAttempt.nodeRunId);
            } else {
              onSelectUnreachedNode(node.id);
            }
          };

          return (
            <li key={node.id} className="space-y-1">
              <div className="relative">
                {latestAttempt && (
                  <button
                    type="button"
                    aria-label={toggleLabel}
                    aria-expanded={isExpanded}
                    title={toggleLabel}
                    onClick={() =>
                      setExpandedByNode((prev) =>
                        new Map(prev).set(node.id, !(prev.get(node.id) ?? hasMultipleAttempts)),
                      )
                    }
                    className="absolute left-1 top-1/2 -translate-y-1/2 size-6 rounded-[var(--radius-xs)] grid place-items-center text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <ChevronRight
                      aria-hidden="true"
                      className={`size-3.5 ${isExpanded ? "rotate-90" : ""}`}
                    />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleStageClick}
                  aria-current={(isStageSelected && !isExpanded) || undefined}
                  className={`w-full text-left pl-8 pr-2.5 py-2 rounded-[var(--radius-sm)] border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                    isStageSelected && !isExpanded
                      ? "bg-[var(--bg-surface-elevated)] border-[var(--border-strong)] text-[var(--text-primary)]"
                      : isStageSelected
                        ? "bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-primary)]"
                        : isCurrent
                          ? "bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                          : "bg-transparent border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                    <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums shrink-0">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span
                      className={`text-xs truncate ${
                        isStageSelected || isCurrent
                          ? "font-semibold text-[var(--text-primary)]"
                          : attempts.length > 0
                            ? "font-medium text-[var(--text-primary)]"
                            : "text-[var(--text-muted)]"
                      }`}
                      title={`${node.name} (${node.id})`}
                    >
                      {node.name}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {node.gate === "manual" && (
                      <span title="人工确认门禁" className="text-violet-600 dark:text-violet-400">
                        <ShieldAlert className="w-3 h-3" />
                      </span>
                    )}
                    {hasMultipleAttempts ? (
                      <span className="px-1.5 py-0 rounded text-[9.5px] font-mono bg-amber-500/12 text-amber-700 dark:text-amber-400 border border-amber-500/20">
                        ×{attempts.length}
                      </span>
                    ) : (
                      <span
                        className={`px-1.5 py-0 rounded text-[9.5px] font-mono border ${execStyle.badgeClass}`}
                      >
                        {execStyle.label}
                      </span>
                    )}
                  </div>
                </button>
              </div>

              {isExpanded && (
                <ul
                  role="list"
                  className="ml-4 pl-2.5 border-l border-[var(--border-default)] space-y-0.5 py-0.5"
                >
                  {attempts.map((attempt) => {
                    const isAttemptSelected =
                      !isOverviewSelected &&
                      !selectedUnreachedNodeId &&
                      selectedNodeRunId === attempt.nodeRunId;
                    const isAttemptActive = activeNodeRunId === attempt.nodeRunId;
                    const attemptStatus = getPipelineStatusStyle(attempt.status);
                    const finalActionStyle = attempt.finalAction
                      ? getActionStyle(attempt.finalAction)
                      : null;

                    return (
                      <li key={attempt.nodeRunId}>
                        <button
                          type="button"
                          aria-current={isAttemptSelected || undefined}
                          onClick={() => onSelectNodeRun(attempt.nodeRunId)}
                          className={`w-full text-left px-2 py-1.5 rounded-[var(--radius-xs)] border transition-colors cursor-pointer flex items-center justify-between gap-1.5 text-[11px] font-mono ${
                            isAttemptSelected
                              ? "bg-[var(--bg-surface-elevated)] border-[var(--border-strong)] text-[var(--text-primary)] font-semibold"
                              : "bg-transparent border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${attemptStatus.dotClass}`}
                            />
                            <span>#{attempt.attempt}</span>
                            {finalActionStyle ? (
                              <span className="text-[10px] text-[var(--text-muted)] truncate">
                                {finalActionStyle.label}
                              </span>
                            ) : isAttemptActive ? (
                              <span className="text-[10px] text-blue-600 dark:text-blue-400">
                                active
                              </span>
                            ) : null}
                          </div>
                          <PipelineNodeDuration
                            nodeRun={attempt}
                            className={`${pipelineDurationWidthClassName} text-right font-mono text-[10px] text-[var(--text-muted)] shrink-0`}
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}

        {/* End Row (grounds the end of the pipeline and opens Overview) */}
        <li>
          <button
            type="button"
            onClick={onSelectOverview}
            className="w-full text-left pl-8 pr-2.5 py-2 rounded-[var(--radius-sm)] border border-transparent hover:bg-[var(--bg-surface-hover)]/60 transition-colors cursor-pointer flex items-center justify-between gap-2 text-[var(--text-muted)]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  runStatus === "settling"
                    ? "bg-teal-500 animate-pulse"
                    : runStatus === "completed"
                      ? "bg-emerald-500"
                      : runStatus === "cancelled"
                        ? "bg-neutral-400"
                        : "bg-[var(--border-strong)]"
                }`}
              />
              <span className="font-mono text-[10px] tabular-nums shrink-0">
                {String(executionNodes.length + 1).padStart(2, "0")}
              </span>
              <span className="text-xs truncate">End</span>
            </div>
            <span className="text-[9.5px] font-mono">{endLabel}</span>
          </button>
        </li>
      </ul>

      {/* Compact Footer Status */}
      <div className="px-3.5 py-2 border-t border-[var(--border-subtle)] flex items-center justify-between text-[10.5px] font-mono text-[var(--text-muted)] shrink-0">
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              sseConnected ? "bg-emerald-500" : "bg-amber-500 animate-pulse"
            }`}
          />
          <span>{sseConnected ? "Live" : "Syncing"}</span>
        </span>
        <span className="inline-flex items-center gap-1 tabular-nums">
          <Clock className="w-3 h-3" />
          <PipelineRunDuration {...runTiming} />
        </span>
      </div>
    </aside>
  );
}
