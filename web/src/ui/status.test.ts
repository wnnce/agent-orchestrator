import { expect, test } from "bun:test";
import type { PipelineHumanWait } from "@/api/types";
import { actionStatus, executionStatus, jobStatus, runStatus, sessionStatus } from "./status";

test("every status has a look", () => {
  for (const s of [
    "queued",
    "running",
    "waiting",
    "waiting_human",
    "settling",
    "completed",
    "failed",
    "cancelled",
  ] as const) {
    expect(runStatus(s).label).toBeTruthy();
  }
  for (const s of [
    "active",
    "idle",
    "suspended",
    "closing",
    "closed",
    "archived",
    "failed",
  ] as const) {
    expect(sessionStatus(s).label).toBeTruthy();
  }
  for (const s of ["success", "failed", "timeout", "skipped_overlapping"] as const) {
    expect(executionStatus(s).label).toBeTruthy();
  }
  for (const s of [0, 1, 2, 3, 4]) expect(jobStatus(s).label).not.toBe("Unknown");
  expect(actionStatus("system_loop_breaker").tone).toBe("warning");
});

test("a human wait says what the person is asked for", () => {
  const input = { kind: "input", fields: [], question: "q", summary: "s" } as PipelineHumanWait;
  const approval = {
    kind: "approval",
    summary: "s",
    proposal: { action: "next" },
  } as PipelineHumanWait;
  const loop = {
    kind: "approval",
    summary: "s",
    proposal: {
      action: "prev",
      recordId: "r",
      targetNodeId: "n",
      loop: { edge: "e", count: 3, max: 3 },
    },
  } as PipelineHumanWait;
  expect(runStatus("waiting_human", input).label).toBe("Needs input");
  expect(runStatus("waiting_human", approval).label).toBe("Needs approval");
  expect(runStatus("waiting_human", loop).label).toBe("Loop limit");
  expect(runStatus("waiting_human").tone).toBe("warning");
});

test("a working session reads as live", () => {
  expect(sessionStatus("active", true)).toMatchObject({ label: "Working", live: true });
});
