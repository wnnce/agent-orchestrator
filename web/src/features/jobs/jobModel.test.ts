import { describe, expect, test } from "bun:test";
import type { ScheduledJobRecord } from "@/api/types";
import { JOB_STATUS } from "@/queries/jobs";
import { jobFilterGroup, matchesJob, sortJobs } from "./jobModel";

function makeJob(overrides: Partial<ScheduledJobRecord>): ScheduledJobRecord {
  return {
    jobId: "job_1",
    projectId: "demo",
    sessionId: "ses_abc",
    name: "Follow up on PR",
    delayMinutes: 15,
    triggerAt: "2026-12-05T10:00:00.000Z",
    status: JOB_STATUS.pending,
    prompt: "Check CI status",
    metadata: {},
    createdAt: "2026-12-05T09:45:00.000Z",
    updatedAt: "2026-12-05T09:45:00.000Z",
    ...overrides,
  };
}

describe("jobModel", () => {
  test("groups all five backend statuses cleanly", () => {
    expect(jobFilterGroup(JOB_STATUS.pending)).toBe("active");
    expect(jobFilterGroup(JOB_STATUS.running)).toBe("active");
    expect(jobFilterGroup(JOB_STATUS.completed)).toBe("completed");
    expect(jobFilterGroup(JOB_STATUS.cancelled)).toBe("cancelled");
    expect(jobFilterGroup(JOB_STATUS.abandoned)).toBe("cancelled");
  });

  test("matches against job fields and resolved session title", () => {
    const job = makeJob({ name: "Deploy check", prompt: "Verify nginx health" });
    expect(matchesJob(job, "")).toBe(true);
    expect(matchesJob(job, "nginx")).toBe(true);
    expect(matchesJob(job, "release branch", "Release branch prep")).toBe(true);
    expect(matchesJob(job, "unrelated", "Release branch prep")).toBe(false);
  });

  test("sorts running first, pending soonest-first, and ended newest-first", () => {
    const running = makeJob({
      jobId: "running",
      status: JOB_STATUS.running,
      triggerAt: "2026-12-05T10:05:00.000Z",
    });
    const pendingLate = makeJob({
      jobId: "pending-late",
      status: JOB_STATUS.pending,
      triggerAt: "2026-12-05T11:00:00.000Z",
    });
    const pendingSoon = makeJob({
      jobId: "pending-soon",
      status: JOB_STATUS.pending,
      triggerAt: "2026-12-05T10:10:00.000Z",
    });
    const doneOld = makeJob({
      jobId: "done-old",
      status: JOB_STATUS.completed,
      triggerAt: "2026-12-05T08:00:00.000Z",
      finishedAt: "2026-12-05T08:01:00.000Z",
    });
    const doneNew = makeJob({
      jobId: "done-new",
      status: JOB_STATUS.completed,
      triggerAt: "2026-12-05T09:00:00.000Z",
      finishedAt: "2026-12-05T09:02:00.000Z",
    });

    expect(
      sortJobs([doneOld, pendingLate, doneNew, running, pendingSoon]).map((j) => j.jobId),
    ).toEqual(["running", "pending-soon", "pending-late", "done-new", "done-old"]);
  });
});
