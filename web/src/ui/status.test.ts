import { expect, test } from "bun:test";
import type { PipelineHumanWait } from "@/api/types";
import { tFor } from "@/lib/i18n";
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
    expect(tFor("en", runStatus(s).labelKey)).toBeTruthy();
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
    expect(tFor("en", sessionStatus(s).labelKey)).toBeTruthy();
  }
  for (const s of ["success", "failed", "timeout", "skipped_overlapping"] as const) {
    expect(tFor("en", executionStatus(s).labelKey)).toBeTruthy();
  }
  for (const s of [0, 1, 2, 3, 4]) expect(jobStatus(s).labelKey).not.toBe("status.unknown");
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
  expect(tFor("en", runStatus("waiting_human", input).labelKey)).toBe("Needs input");
  expect(tFor("en", runStatus("waiting_human", approval).labelKey)).toBe("Needs approval");
  expect(tFor("en", runStatus("waiting_human", loop).labelKey)).toBe("Loop limit");
  expect(runStatus("waiting_human").tone).toBe("warning");
});

test("a working session reads as live", () => {
  expect(sessionStatus("active", true)).toMatchObject({
    labelKey: "status.working",
    live: true,
  });
});
