import { AlertTriangle, CircleHelp, RotateCcw, ShieldCheck, XCircle, Zap } from "lucide-react";
import type { ReactNode } from "react";
import type { PipelineRunDetail } from "@/api/types";
import { useSignalRun } from "@/queries/pipelines";
import { Button } from "@/ui/Button";
import type { RunActionKind } from "./RunActionDialog";
import { activeNodeRun, humanWaitOf, runNodes, runPermissions } from "./runModel";

function Bar({
  tone,
  icon,
  title,
  text,
  children,
}: {
  tone: "warning" | "danger" | "accent";
  icon: ReactNode;
  title: string;
  text?: string | undefined;
  children: ReactNode;
}) {
  const tones = {
    warning: "border-warning-line/60 bg-warning-soft text-warning-text",
    danger: "border-danger-line/60 bg-danger-soft text-danger-text",
    accent: "border-accent-line/60 bg-accent-soft text-accent-text",
  };
  return (
    <div className="shrink-0 border-t border-border-subtle bg-canvas px-3 py-2 pb-safe lg:px-4">
      <div
        className={`flex flex-col gap-2 rounded-lg border p-3 lg:flex-row lg:items-center ${tones[tone]}`}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <span className="mt-0.5 shrink-0 [&_svg]:size-4">{icon}</span>
          <div className="min-w-0">
            <div className="text-small font-semibold">{title}</div>
            {text && <p className="line-clamp-3 text-body break-words text-fg">{text}</p>}
          </div>
        </div>
        <div className="flex shrink-0 gap-2 [&>*]:flex-1 lg:[&>*]:flex-none">{children}</div>
      </div>
    </div>
  );
}

/** What the run needs from a person right now, with the buttons to give it. */
export function HumanWaitBar({
  detail,
  onAction,
}: {
  detail: PipelineRunDetail;
  onAction: (kind: RunActionKind) => void;
}) {
  const can = runPermissions(detail);
  const wait = humanWaitOf(detail);
  const signal = useSignalRun(detail.run.runId);

  if (wait?.kind === "input") {
    return (
      <Bar tone="warning" icon={<CircleHelp />} title="Needs input" text={wait.question}>
        {can.reject && <Button onClick={() => onAction("reject")}>Reject</Button>}
        <Button variant="primary" onClick={() => onAction("respond")}>
          Answer
        </Button>
      </Bar>
    );
  }
  if (wait?.kind === "approval") {
    const { proposal } = wait;
    const back = proposal.action === "prev";
    const target = back
      ? runNodes(detail).find((n) => n.id === proposal.targetNodeId)?.name
      : undefined;
    return (
      <Bar
        tone="warning"
        icon={back ? <AlertTriangle /> : <ShieldCheck />}
        title={back ? `Loop limit reached: send back to ${target}?` : "Needs approval"}
        text={wait.summary || detail.run.statusSummary}
      >
        {can.reject && <Button onClick={() => onAction("reject")}>Reject</Button>}
        {can.revise && <Button onClick={() => onAction("revise")}>Revise</Button>}
        <Button variant="primary" onClick={() => onAction("approve")}>
          {back ? "Allow" : "Approve"}
        </Button>
      </Bar>
    );
  }
  if (can.retry) {
    return (
      <Bar
        tone="danger"
        icon={<XCircle />}
        title="Failed"
        text={activeNodeRun(detail)?.errorMessage ?? detail.run.statusSummary}
      >
        <Button variant="primary" icon={<RotateCcw />} onClick={() => onAction("retry")}>
          Retry
        </Button>
      </Bar>
    );
  }
  if (can.signal) {
    return (
      <Bar
        tone="accent"
        icon={<Zap />}
        title="Waiting"
        text={detail.run.statusSummary ?? "The node checks its condition again on its schedule."}
      >
        <Button loading={signal.isPending} onClick={() => signal.mutate()}>
          Check now
        </Button>
      </Bar>
    );
  }
  return null;
}
