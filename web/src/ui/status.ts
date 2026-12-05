import type {
  MemoryRevisionOp,
  MemoryStatus,
  PipelineActionName,
  PipelineHumanWait,
  PipelineNodeRunStatus,
  PipelineRunStatus,
  SessionStatus,
  TaskExecutionStatus,
} from "@/api/types";

export type Tone = "accent" | "warning" | "success" | "danger" | "purple" | "neutral";

export interface StatusLook {
  label: string;
  tone: Tone;
  /** In progress: its dot pulses. */
  live?: boolean;
}

const RUN: Record<PipelineRunStatus | PipelineNodeRunStatus, StatusLook> = {
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Running", tone: "accent", live: true },
  waiting: { label: "Waiting", tone: "accent", live: true },
  waiting_human: { label: "Needs you", tone: "warning" },
  settling: { label: "Cleaning up", tone: "accent", live: true },
  completed: { label: "Completed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

/** A pipeline run's or node's status; a human wait names what the person is asked for. */
export function runStatus(
  status: PipelineRunStatus | PipelineNodeRunStatus,
  humanWait?: PipelineHumanWait,
): StatusLook {
  if (status === "waiting_human" && humanWait) {
    if (humanWait.kind === "input") return { label: "Needs input", tone: "warning" };
    if (humanWait.proposal.action === "prev") return { label: "Loop limit", tone: "warning" };
    return { label: "Needs approval", tone: "warning" };
  }
  return RUN[status];
}

const SESSION: Record<SessionStatus, StatusLook> = {
  active: { label: "Active", tone: "accent" },
  idle: { label: "Idle", tone: "neutral" },
  suspended: { label: "Suspended", tone: "warning" },
  closing: { label: "Closing", tone: "neutral", live: true },
  closed: { label: "Closed", tone: "neutral" },
  archived: { label: "Archived", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
};

export function sessionStatus(status: SessionStatus, running = false): StatusLook {
  if (running) return { label: "Working", tone: "accent", live: true };
  return SESSION[status];
}

const EXECUTION: Record<TaskExecutionStatus, StatusLook> = {
  success: { label: "Succeeded", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  timeout: { label: "Timed out", tone: "danger" },
  skipped_overlapping: { label: "Skipped", tone: "neutral" },
};

export function executionStatus(status: TaskExecutionStatus): StatusLook {
  return EXECUTION[status];
}

const JOB: Record<number, StatusLook> = {
  0: { label: "Completed", tone: "success" },
  1: { label: "Pending", tone: "warning" },
  2: { label: "Running", tone: "accent", live: true },
  3: { label: "Cancelled", tone: "neutral" },
  4: { label: "Abandoned", tone: "danger" },
};

export function jobStatus(status: number): StatusLook {
  return JOB[status] ?? { label: "Unknown", tone: "neutral" };
}

const ACTION: Record<PipelineActionName, StatusLook> = {
  pipeline_next: { label: "Advanced", tone: "success" },
  pipeline_prev: { label: "Sent back", tone: "warning" },
  pipeline_request_input: { label: "Asked for input", tone: "warning" },
  pipeline_fail: { label: "Failed", tone: "danger" },
  pipeline_finish: { label: "Finished", tone: "success" },
  human_approve: { label: "Approved", tone: "success" },
  human_respond: { label: "Answered", tone: "accent" },
  human_revise: { label: "Revision asked", tone: "warning" },
  human_reject: { label: "Rejected", tone: "warning" },
  human_retry: { label: "Retried", tone: "accent" },
  human_finish: { label: "Finished", tone: "success" },
  human_cancel: { label: "Cancelled", tone: "neutral" },
  system_fallback: { label: "Fallback", tone: "danger" },
  system_loop_breaker: { label: "Loop limit", tone: "warning" },
  system_settled: { label: "Settled", tone: "neutral" },
};

export function actionStatus(action: PipelineActionName): StatusLook {
  return ACTION[action];
}

export const EXECUTOR_LABEL = { agent: "Agent", ts: "TS", human: "Human" } as const;
export const EXECUTOR_TONE: Record<keyof typeof EXECUTOR_LABEL, Tone> = {
  agent: "accent",
  ts: "neutral",
  human: "purple",
};

const MEMORY_STATUS: Record<MemoryStatus, StatusLook> = {
  active: { label: "Active", tone: "success" },
  archived: { label: "Archived", tone: "neutral" },
};

export function memoryStatus(status: MemoryStatus): StatusLook {
  return MEMORY_STATUS[status];
}

const MEMORY_REVISION_OP: Record<MemoryRevisionOp, StatusLook> = {
  create: { label: "Created", tone: "success" },
  update: { label: "Updated", tone: "accent" },
  archive: { label: "Archived", tone: "warning" },
  restore: { label: "Restored", tone: "success" },
  delete: { label: "Deleted", tone: "danger" },
};

export function memoryRevisionOp(op: MemoryRevisionOp): StatusLook {
  return MEMORY_REVISION_OP[op];
}
