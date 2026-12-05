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
import type { MessageKey } from "@/lib/i18n";

export type Tone = "accent" | "warning" | "success" | "danger" | "purple" | "neutral";

export interface StatusLook {
  labelKey: MessageKey;
  tone: Tone;
  /** In progress: its dot pulses. */
  live?: boolean;
}

const RUN: Record<PipelineRunStatus | PipelineNodeRunStatus, StatusLook> = {
  queued: { labelKey: "status.queued", tone: "neutral" },
  running: { labelKey: "status.running", tone: "accent", live: true },
  waiting: { labelKey: "status.waiting", tone: "accent", live: true },
  waiting_human: { labelKey: "status.waitingHuman", tone: "warning" },
  settling: { labelKey: "status.settling", tone: "accent", live: true },
  completed: { labelKey: "status.completed", tone: "success" },
  failed: { labelKey: "status.failed", tone: "danger" },
  cancelled: { labelKey: "status.cancelled", tone: "neutral" },
};

/** A pipeline run's or node's status; a human wait names what the person is asked for. */
export function runStatus(
  status: PipelineRunStatus | PipelineNodeRunStatus,
  humanWait?: PipelineHumanWait,
): StatusLook {
  if (status === "waiting_human" && humanWait) {
    if (humanWait.kind === "input") return { labelKey: "status.needsInput", tone: "warning" };
    if (humanWait.proposal.action === "prev")
      return { labelKey: "status.loopLimit", tone: "warning" };
    return { labelKey: "status.needsApproval", tone: "warning" };
  }
  return RUN[status];
}

const SESSION: Record<SessionStatus, StatusLook> = {
  active: { labelKey: "status.active", tone: "accent" },
  idle: { labelKey: "status.idle", tone: "neutral" },
  suspended: { labelKey: "status.suspended", tone: "warning" },
  closing: { labelKey: "status.closing", tone: "neutral", live: true },
  closed: { labelKey: "status.closed", tone: "neutral" },
  archived: { labelKey: "status.archived", tone: "neutral" },
  failed: { labelKey: "status.failed", tone: "danger" },
};

export function sessionStatus(status: SessionStatus, running = false): StatusLook {
  if (running) return { labelKey: "status.working", tone: "accent", live: true };
  return SESSION[status];
}

const EXECUTION: Record<TaskExecutionStatus, StatusLook> = {
  success: { labelKey: "status.succeeded", tone: "success" },
  failed: { labelKey: "status.failed", tone: "danger" },
  timeout: { labelKey: "status.timedOut", tone: "danger" },
  skipped_overlapping: { labelKey: "status.skipped", tone: "neutral" },
};

export function executionStatus(status: TaskExecutionStatus): StatusLook {
  return EXECUTION[status];
}

const JOB: Record<number, StatusLook> = {
  0: { labelKey: "status.completed", tone: "success" },
  1: { labelKey: "status.pending", tone: "warning" },
  2: { labelKey: "status.running", tone: "accent", live: true },
  3: { labelKey: "status.cancelled", tone: "neutral" },
  4: { labelKey: "status.abandoned", tone: "danger" },
};

export function jobStatus(status: number): StatusLook {
  return JOB[status] ?? { labelKey: "status.unknown", tone: "neutral" };
}

const ACTION: Record<PipelineActionName, StatusLook> = {
  pipeline_next: { labelKey: "status.advanced", tone: "success" },
  pipeline_prev: { labelKey: "status.sentBack", tone: "warning" },
  pipeline_request_input: { labelKey: "status.askedForInput", tone: "warning" },
  pipeline_fail: { labelKey: "status.failed", tone: "danger" },
  pipeline_finish: { labelKey: "status.finished", tone: "success" },
  human_approve: { labelKey: "status.approved", tone: "success" },
  human_respond: { labelKey: "status.answered", tone: "accent" },
  human_revise: { labelKey: "status.revisionAsked", tone: "warning" },
  human_reject: { labelKey: "status.rejected", tone: "warning" },
  human_retry: { labelKey: "status.retried", tone: "accent" },
  human_finish: { labelKey: "status.finished", tone: "success" },
  human_cancel: { labelKey: "status.cancelled", tone: "neutral" },
  system_fallback: { labelKey: "status.fallback", tone: "danger" },
  system_loop_breaker: { labelKey: "status.loopLimit", tone: "warning" },
  system_settled: { labelKey: "status.settled", tone: "neutral" },
};

export function actionStatus(action: PipelineActionName): StatusLook {
  return ACTION[action];
}

export const EXECUTOR_LABEL_KEY = {
  agent: "executor.agent",
  ts: "executor.ts",
  human: "executor.human",
} as const satisfies Record<"agent" | "ts" | "human", MessageKey>;

export const EXECUTOR_TONE: Record<keyof typeof EXECUTOR_LABEL_KEY, Tone> = {
  agent: "accent",
  ts: "neutral",
  human: "purple",
};

const MEMORY_STATUS: Record<MemoryStatus, StatusLook> = {
  active: { labelKey: "status.active", tone: "success" },
  archived: { labelKey: "status.archived", tone: "neutral" },
};

export function memoryStatus(status: MemoryStatus): StatusLook {
  return MEMORY_STATUS[status];
}

const MEMORY_REVISION_OP: Record<MemoryRevisionOp, StatusLook> = {
  create: { labelKey: "status.created", tone: "success" },
  update: { labelKey: "status.updated", tone: "accent" },
  archive: { labelKey: "status.archived", tone: "warning" },
  restore: { labelKey: "status.restored", tone: "success" },
  delete: { labelKey: "status.deleted", tone: "danger" },
};

export function memoryRevisionOp(op: MemoryRevisionOp): StatusLook {
  return MEMORY_REVISION_OP[op];
}
