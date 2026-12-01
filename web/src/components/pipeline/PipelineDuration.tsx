import type { PipelineNodeRunRecord, PipelineRunRecord } from "../../types";
import { LiveDuration } from "../common/LiveTime";
import { isFinalRunStatus } from "./pipelineStatus";

export const pipelineDurationWidthClassName = "inline-block min-w-[10ch] whitespace-nowrap";

export interface PipelineRunTiming {
  startedAt: string;
  finishedAt?: string;
  running: boolean;
}

export function getPipelineRunTiming(
  run: PipelineRunRecord,
  activeNodeRun?: PipelineNodeRunRecord,
): PipelineRunTiming {
  const failed = run.status === "failed";
  return {
    startedAt: run.createdAt,
    finishedAt: run.finishedAt ?? (failed ? activeNodeRun?.finishedAt : undefined),
    running: !failed && !isFinalRunStatus(run.status),
  };
}

export function PipelineRunDuration(timing: PipelineRunTiming) {
  return <LiveDuration {...timing} className={pipelineDurationWidthClassName} />;
}

export function PipelineNodeDuration({
  nodeRun,
  className,
}: {
  nodeRun: PipelineNodeRunRecord;
  className?: string;
}) {
  return (
    <LiveDuration
      startedAt={nodeRun.startedAt}
      finishedAt={nodeRun.finishedAt}
      durationMs={nodeRun.durationMs}
      running={nodeRun.status !== "failed" && !isFinalRunStatus(nodeRun.status)}
      className={className}
    />
  );
}
