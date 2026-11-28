import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RotateCw, ArrowRight } from "lucide-react";
import { generatePath, useNavigate } from "react-router";
import { jobsApi } from "../../api";
import { useConfirm } from "../../context/ConfirmContext";
import { useCurrentProject } from "../../layouts/ProjectLayout";
import { queryKeys } from "../../queries";
import { ROUTES } from "../../routes";
import { formatDateTime, formatJobStatus } from "../../utils/formatters";

export function ScheduledJobsView() {
  const activeProject = useCurrentProject();
  const activeProjectId = activeProject.projectId;
  const navigate = useNavigate();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<number | "all">("all");
  const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);

  const jobsQuery = useQuery({
    queryKey: queryKeys.scheduledJobs(activeProjectId, statusFilter),
    queryFn: () =>
      jobsApi.list({
        projectId: activeProjectId || undefined,
        status: statusFilter === "all" ? undefined : statusFilter,
        limit: 50,
      }),
    refetchInterval: 15_000,
  });

  const jobs = jobsQuery.data ?? [];
  const loading = jobsQuery.isFetching;

  const cancelJobMutation = useMutation({
    mutationFn: (jobId: string) => jobsApi.cancel(jobId),
    onSuccess: async () => {
      toast.success("Scheduled job cancelled");
      await qc.invalidateQueries({ queryKey: queryKeys.scheduledJobsAll(activeProjectId) });
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Cancel job failed: ${msg}`);
    },
  });

  const handleCancel = async (jobId: string) => {
    const ok = await confirm({
      title: "Cancel Scheduled Job",
      description: `Are you sure you want to cancel scheduled job ${jobId}?`,
      confirmText: "Cancel Job",
      variant: "destructive",
    });
    if (!ok) return;

    setCancellingJobId(jobId);
    try {
      await cancelJobMutation.mutateAsync(jobId);
    } catch {
      /* toast handled by onError */
    } finally {
      setCancellingJobId(null);
    }
  };

  const handleRefresh = () => {
    void jobsQuery.refetch();
  };

  const handleJumpToSession = (sessionId: string) => {
    navigate(generatePath(ROUTES.session, { projectId: activeProjectId, sessionId }));
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-y-auto bg-[var(--bg-canvas)] select-text">
      {/* Vercel Header */}
      <div className="px-6 py-6 border-b border-[var(--border-default)] bg-[var(--bg-header)]">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="space-y-1">
            <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
              Scheduled Jobs Queue
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              Delayed execution jobs and pending triggers scheduled via schedule tool.
            </p>
          </div>
          <button
            onClick={handleRefresh}
            disabled={loading}
            className="px-3 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] hover:bg-[var(--bg-surface-hover)] text-xs font-mono text-[var(--text-primary)] transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <RotateCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="max-w-5xl mx-auto w-full px-6 py-6 space-y-6">
        {/* Status Filter Tabs (Vercel Flat Tabs) */}
        <div className="flex items-center gap-2 border-b border-[var(--border-default)] text-xs font-mono">
          {[
            { id: "all", label: "All" },
            { id: 0, label: "Pending" },
            { id: 1, label: "Executed" },
            { id: 2, label: "Failed" },
            { id: 3, label: "Cancelled" },
          ].map((tab) => {
            const isSelected = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id as any)}
                className={`pb-2 px-2 transition-colors cursor-pointer relative ${
                  isSelected
                    ? "text-[var(--text-primary)] font-semibold border-b-2 border-[var(--border-focus)] -mb-[1px]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Jobs Data Table */}
        <div className="border border-[var(--border-default)] rounded-[var(--radius-sm)] overflow-hidden">
          {jobs.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--text-muted)] font-mono">
              No scheduled jobs matching the filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-[var(--bg-table-header)] text-[var(--text-muted)] text-[11px] border-b border-[var(--border-default)]">
                  <tr>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Job ID</th>
                    <th className="py-2 px-3">Trigger Time</th>
                    <th className="py-2 px-3">Session</th>
                    <th className="py-2 px-3">Prompt Preview</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {jobs.map((job) => {
                    const statusInfo = formatJobStatus(job.status);
                    const isPending = job.status === 0;

                    return (
                      <tr
                        key={job.jobId}
                        className="hover:bg-[var(--bg-table-row-hover)] transition-colors"
                      >
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex px-1.5 py-0.2 rounded-[var(--radius-xs)] text-[10px] border ${
                              isPending
                                ? "text-amber-400 bg-amber-500/10 border-amber-500/20"
                                : job.status === 1
                                  ? "text-emerald-400 bg-emerald-500/10 border-emerald-500/20"
                                  : "text-[var(--text-muted)] bg-[var(--bg-surface-elevated)] border-[var(--border-default)]"
                            }`}
                          >
                            {statusInfo.label.toUpperCase()}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-[var(--text-primary)]">
                          {job.name || job.jobId.slice(0, 16)}
                        </td>
                        <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                          {formatDateTime(job.triggerAt)}
                        </td>
                        <td className="py-2.5 px-3">
                          <button
                            onClick={() => handleJumpToSession(job.sessionId)}
                            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:underline cursor-pointer flex items-center gap-1"
                          >
                            <span>{job.sessionId.slice(0, 12)}...</span>
                            <ArrowRight className="w-2.5 h-2.5" />
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-[var(--text-secondary)] max-w-xs truncate font-sans">
                          {job.prompt}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {isPending && (
                            <button
                              onClick={() => handleCancel(job.jobId)}
                              disabled={cancellingJobId === job.jobId}
                              className="px-2 py-0.5 rounded-[var(--radius-xs)] border border-red-500/30 text-red-400 hover:bg-red-500/10 transition-colors text-[11px] cursor-pointer"
                            >
                              {cancellingJobId === job.jobId ? "Cancelling..." : "Cancel"}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
