import type { ScheduledJobRecord } from "@/api/types";
import { JOB_STATUS } from "@/queries/jobs";

export type JobFilter = "all" | "active" | "completed" | "cancelled";

/** Maps a numeric backend status code into its filter group (`running` stays with `active`). */
export function jobFilterGroup(status: number): Exclude<JobFilter, "all"> {
  if (status === JOB_STATUS.pending || status === JOB_STATUS.running) return "active";
  if (status === JOB_STATUS.completed) return "completed";
  return "cancelled";
}

/** Whether a scheduled job matches a lowercase search query. */
export function matchesJob(job: ScheduledJobRecord, query: string, sessionName?: string): boolean {
  if (!query) return true;
  return [job.name, job.prompt, job.resultSummary, job.jobId, job.sessionId, sessionName]
    .filter(Boolean)
    .some((value) => value!.toLowerCase().includes(query));
}

function statusRank(status: number): number {
  if (status === JOB_STATUS.running) return 0;
  if (status === JOB_STATUS.pending) return 1;
  return 2;
}

/**
 * Sorts jobs for operational clarity:
 * - Running jobs first, then pending jobs ordered by soonest `triggerAt` ascending.
 * - Finished / cancelled / abandoned jobs newest-first.
 */
export function sortJobs(jobs: readonly ScheduledJobRecord[]): ScheduledJobRecord[] {
  return [...jobs].sort((a, b) => {
    const rankDiff = statusRank(a.status) - statusRank(b.status);
    if (rankDiff !== 0) return rankDiff;
    if (a.status === JOB_STATUS.pending) {
      return Date.parse(a.triggerAt) - Date.parse(b.triggerAt);
    }
    const aTime = Date.parse(a.finishedAt ?? a.triggerAt);
    const bTime = Date.parse(b.finishedAt ?? b.triggerAt);
    return bTime - aTime;
  });
}
