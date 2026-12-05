import { AlertTriangle, CircleHelp, RotateCcw, ShieldCheck, XCircle, Zap } from "lucide-react";
import type { ReactNode } from "react";
import type { PipelineRunDetail } from "@/api/types";
import { useI18n } from "@/lib/i18n";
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
  const { t } = useI18n();
  const can = runPermissions(detail);
  const wait = humanWaitOf(detail);
  const signal = useSignalRun(detail.run.runId);

  if (wait?.kind === "input") {
    return (
      <Bar tone="warning" icon={<CircleHelp />} title={t("status.needsInput")} text={wait.question}>
        {can.reject && <Button onClick={() => onAction("reject")}>{t("pipelines.reject")}</Button>}
        <Button variant="primary" onClick={() => onAction("respond")}>
          {t("pipelines.answer")}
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
        title={
          back
            ? t("pipelines.loopLimitAskTitle", { target: target ?? "" })
            : t("status.needsApproval")
        }
        text={wait.summary || detail.run.statusSummary}
      >
        {can.reject && <Button onClick={() => onAction("reject")}>{t("pipelines.reject")}</Button>}
        {can.revise && <Button onClick={() => onAction("revise")}>{t("pipelines.revise")}</Button>}
        <Button variant="primary" onClick={() => onAction("approve")}>
          {back ? t("pipelines.allow") : t("sessions.approve")}
        </Button>
      </Bar>
    );
  }
  if (can.retry) {
    return (
      <Bar
        tone="danger"
        icon={<XCircle />}
        title={t("status.failed")}
        text={activeNodeRun(detail)?.errorMessage ?? detail.run.statusSummary}
      >
        <Button variant="primary" icon={<RotateCcw />} onClick={() => onAction("retry")}>
          {t("common.retry")}
        </Button>
      </Bar>
    );
  }
  if (can.signal) {
    return (
      <Bar
        tone="accent"
        icon={<Zap />}
        title={t("status.waiting")}
        text={detail.run.statusSummary ?? t("pipelines.waitingHint")}
      >
        <Button loading={signal.isPending} onClick={() => signal.mutate()}>
          {t("pipelines.checkNow")}
        </Button>
      </Bar>
    );
  }
  return null;
}
