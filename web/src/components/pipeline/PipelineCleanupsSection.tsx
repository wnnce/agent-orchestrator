import React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { ApiError, pipelinesApi } from "../../api";
import { refreshPipelineRun } from "../../hooks/pipelineRunSync";
import type { PipelineCleanupRecord, PipelineCleanupStatus, PipelineRunRecord } from "../../types";
import { formatDateTime } from "../../utils/formatters";
import { LiveCountdown } from "../common/LiveTime";

const CLEANUP_STATUS_STYLES: Record<PipelineCleanupStatus, { label: string; className: string }> = {
  pending: {
    label: "Pending",
    className:
      "bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] border-[var(--border-default)]",
  },
  done: {
    label: "Done",
    className: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25",
  },
  failed: {
    label: "Failed",
    className: "bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/25",
  },
};

interface PipelineCleanupsSectionProps {
  run: PipelineRunRecord;
  cleanups: PipelineCleanupRecord[];
}

/**
 * The cleanups code nodes registered on the run. They run, last registered first, once the
 * flow has ended; failed ones can be run again.
 */
export function PipelineCleanupsSection({ run, cleanups }: PipelineCleanupsSectionProps) {
  const qc = useQueryClient();
  const retry = useMutation({
    mutationFn: () => pipelinesApi.retryCleanups(run.runId),
    onSuccess: async ({ retried }) => {
      toast.success(`Retried ${retried} cleanup${retried === 1 ? "" : "s"}`);
      await refreshPipelineRun(qc, run.runId);
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiError || err instanceof Error ? err.message : "Retry failed");
    },
  });

  if (cleanups.length === 0) return null;
  const canRetry = Boolean(run.outcome) && cleanups.some((c) => c.status === "failed");
  const ordered = [...cleanups].sort((a, b) => b.sequence - a.sequence);

  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          收尾清理
        </h2>
        {canRetry && (
          <button
            type="button"
            onClick={() => retry.mutate()}
            disabled={retry.isPending}
            className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-[var(--radius-sm)] text-xs font-medium border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-50 transition-colors cursor-pointer"
          >
            {retry.isPending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5" />
            )}
            <span>Retry failed</span>
          </button>
        )}
      </div>
      <p className="text-[11px] text-[var(--text-muted)]">
        {run.outcome
          ? "流程结束后按登记的倒序执行。"
          : "流程结束（完成、提前结束或取消）后，按登记的倒序执行。"}
      </p>
      <ul className="rounded-[var(--radius-md)] bg-[var(--bg-surface)] border border-[var(--border-default)] divide-y divide-[var(--border-subtle)]">
        {ordered.map((cleanup) => {
          const style = CLEANUP_STATUS_STYLES[cleanup.status];
          return (
            <li key={cleanup.key} className="px-4 py-3 space-y-1">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium border shrink-0 ${style.className}`}
                >
                  {style.label}
                </span>
                <span className="font-mono text-xs text-[var(--text-primary)] truncate">
                  {cleanup.key}
                </span>
                {cleanup.key !== cleanup.cleanupName && (
                  <span className="font-mono text-[10.5px] text-[var(--text-muted)] truncate">
                    {cleanup.cleanupName}
                  </span>
                )}
                <span className="ml-auto font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums shrink-0">
                  {cleanup.attempts > 0 ? `${cleanup.attempts} attempt(s)` : "not run"}
                </span>
              </div>
              {cleanup.lastError && (
                <p className="text-[11px] text-red-700 dark:text-red-400 break-words">
                  {cleanup.lastError}
                </p>
              )}
              {cleanup.status === "pending" && cleanup.nextAttemptAt && (
                <p className="text-[11px] text-[var(--text-muted)]">
                  Retry{" "}
                  <LiveCountdown
                    targetAt={cleanup.nextAttemptAt}
                    title={formatDateTime(cleanup.nextAttemptAt)}
                  />
                </p>
              )}
              {cleanup.finishedAt && (
                <p className="text-[10.5px] font-mono text-[var(--text-muted)]">
                  {formatDateTime(cleanup.finishedAt)}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
