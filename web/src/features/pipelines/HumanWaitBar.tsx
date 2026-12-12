import {
  AlertTriangle,
  ChevronDown,
  CircleHelp,
  RotateCcw,
  ShieldCheck,
  XCircle,
  Zap,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type ReactNode, useEffect, useState } from "react";
import type { InputField, PipelineHumanWait, PipelineRunDetail } from "@/api/types";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { transition } from "@/lib/motion";
import { type RunAction, useRunAction, useSignalRun } from "@/queries/pipelines";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { Field } from "@/ui/Field";
import { Input, Textarea } from "@/ui/Input";
import { Markdown } from "@/ui/Markdown";
import { Select } from "@/ui/Select";
import { InputFields, useInputForm } from "./InputForm";
import {
  activeNodeRun,
  activeStageName,
  humanWaitOf,
  runNodes,
  runPermissions,
  waitPreviewLine,
} from "./runModel";

type BannerTone = "warning" | "danger" | "accent";
type PanelMode = "primary" | "revise" | "reject";

const BAR_TONES: Record<BannerTone, string> = {
  warning: "border-warning-line/60 bg-warning-soft text-warning-text",
  danger: "border-danger-line/60 bg-danger-soft text-danger-text",
  accent: "border-accent-line/60 bg-accent-soft text-accent-text",
};

interface WaitState {
  waitKey: string;
  kind: "input" | "approval" | "failed" | "waiting";
  tone: BannerTone;
  icon: ReactNode;
  title: string;
  primaryButtonLabel: string;
  submitLabel: string;
  text?: string | undefined;
  loopDesc?: string | undefined;
  fields: readonly InputField[];
  wait?: PipelineHumanWait | undefined;
}

/**
 * Floating decision panel mounted per `waitKey` so collapsing and re-expanding preserves the
 * user's in-progress form draft while they scroll or copy from the conversation underneath.
 */
function WaitFloatingWorkbench({
  detail,
  state,
  expanded,
  onClose,
}: {
  detail: PipelineRunDetail;
  state: WaitState;
  expanded: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const can = runPermissions(detail);
  const action = useRunAction(detail.run.runId);
  const signal = useSignalRun(detail.run.runId);
  const active = activeNodeRun(detail);
  const nodes = runNodes(detail);
  const current = nodes.find((n) => n.id === detail.run.currentNodeId);
  const proposal = state.wait?.kind === "approval" ? state.wait.proposal : undefined;

  const form = useInputForm(state.fields);
  const [mode, setMode] = useState<PanelMode>("primary");
  const [note, setNote] = useState("");
  const [feedback, setFeedback] = useState("");
  const [reason, setReason] = useState("");
  const [target, setTarget] = useState(
    proposal?.action === "prev" ? proposal.targetNodeId : (current?.prevTargets[0] ?? ""),
  );
  const [preserveSteps, setPreserveSteps] = useState(true);

  const nodeName = (id: string) => nodes.find((n) => n.id === id)?.name ?? id;

  const submitPrimary = () => {
    if (state.kind === "waiting") {
      signal.mutate(undefined, { onSuccess: onClose });
      return;
    }
    if (state.kind === "failed") {
      const built: RunAction = {
        kind: "retry",
        ...(active?.executorType === "ts" ? { preserveStepState: preserveSteps } : {}),
      };
      action.mutate(built, { onSuccess: onClose });
      return;
    }
    const values = form.validate();
    if (!values) return;
    if (state.kind === "input") {
      action.mutate({ kind: "respond", values }, { onSuccess: onClose });
      return;
    }
    action.mutate(
      {
        kind: "approve",
        ...(note.trim() ? { humanNote: note.trim() } : {}),
        ...(state.fields.length > 0 ? { data: values } : {}),
      },
      { onSuccess: onClose },
    );
  };

  const submitBranch = () => {
    if (mode === "revise") {
      if (!feedback.trim()) return;
      action.mutate({ kind: "revise", feedback: feedback.trim() }, { onSuccess: onClose });
      return;
    }
    if (mode === "reject") {
      if (!reason.trim() || !feedback.trim()) return;
      action.mutate(
        {
          kind: "reject",
          reason: reason.trim(),
          feedback: feedback.trim(),
          ...(target ? { targetNodeId: target } : {}),
        },
        { onSuccess: onClose },
      );
    }
  };

  const branchValid =
    mode === "revise"
      ? Boolean(feedback.trim())
      : mode === "reject"
        ? Boolean(reason.trim() && feedback.trim())
        : true;

  const headerTitle =
    mode === "revise"
      ? t("pipelines.reviseTitle")
      : mode === "reject"
        ? t("pipelines.rejectTitle")
        : state.title;

  return (
    <AnimatePresence>
      {expanded && (
        <m.div
          role="region"
          aria-label={headerTitle}
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={transition.fast}
          className="absolute inset-x-3 top-full z-30 mt-1.5 flex max-h-[min(76dvh,38rem)] flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-xl lg:inset-x-4"
        >
          {mode !== "primary" && (
            <div className="flex shrink-0 items-center border-b border-border-subtle bg-surface-elevated/60 px-4 py-2 text-small font-semibold text-fg">
              {headerTitle}
            </div>
          )}

          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              if (mode === "primary") submitPrimary();
              else submitBranch();
            }}
          >
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
              {state.text && (
                <div
                  className={cn(
                    "rounded-md border px-3.5 py-3",
                    state.kind === "failed"
                      ? "border-danger-line/50 bg-danger-soft/60"
                      : "border-border-subtle bg-muted/40",
                  )}
                >
                  {state.kind === "failed" ? (
                    <pre className="font-mono text-caption leading-relaxed break-words whitespace-pre-wrap text-danger-text">
                      {state.text}
                    </pre>
                  ) : (
                    <Markdown
                      content={state.text}
                      preserveBreaks
                      className="text-small leading-relaxed"
                    />
                  )}
                  {state.loopDesc && (
                    <p className="mt-2 text-caption text-fg-muted">{state.loopDesc}</p>
                  )}
                </div>
              )}

              {mode === "primary" && (
                <>
                  {state.fields.length > 0 && <InputFields fields={state.fields} form={form} />}
                  {state.kind === "approval" && (
                    <Field
                      label={t("pipelines.noteLabel")}
                      hint={t("pipelines.noteHint")}
                      htmlFor="wait-bar-note"
                    >
                      <Textarea
                        id="wait-bar-note"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder={t("common.optional")}
                      />
                    </Field>
                  )}
                  {state.kind === "failed" && active?.executorType === "ts" && (
                    <label className="flex items-start gap-3">
                      <Checkbox
                        checked={preserveSteps}
                        onCheckedChange={(v) => setPreserveSteps(v === true)}
                        className="mt-0.5"
                      />
                      <span className="text-body">
                        {t("pipelines.keepFinishedSteps")}
                        <span className="block text-small text-fg-muted">
                          {t("pipelines.keepFinishedStepsHint")}
                        </span>
                      </span>
                    </label>
                  )}
                </>
              )}

              {mode === "revise" && (
                <Field
                  label={t("pipelines.reviseFieldLabel")}
                  required
                  htmlFor="wait-bar-revise-feedback"
                >
                  <Textarea
                    id="wait-bar-revise-feedback"
                    autoFocus
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                  />
                </Field>
              )}

              {mode === "reject" && (
                <div className="flex flex-col gap-4">
                  {current && current.prevTargets.length > 1 && (
                    <Field label={t("pipelines.sendBackTo")} htmlFor="wait-bar-reject-target">
                      <Select
                        id="wait-bar-reject-target"
                        value={target}
                        onValueChange={setTarget}
                        options={current.prevTargets.map((id) => ({
                          value: id,
                          label: nodeName(id),
                        }))}
                      />
                    </Field>
                  )}
                  <Field
                    label={t("pipelines.reasonLabel")}
                    required
                    htmlFor="wait-bar-reject-reason"
                  >
                    <Input
                      id="wait-bar-reject-reason"
                      autoFocus
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={t("pipelines.rejectReasonPlaceholder")}
                    />
                  </Field>
                  <Field
                    label={t("pipelines.reworkFeedbackLabel")}
                    required
                    htmlFor="wait-bar-reject-feedback"
                  >
                    <Textarea
                      id="wait-bar-reject-feedback"
                      value={feedback}
                      onChange={(e) => setFeedback(e.target.value)}
                    />
                  </Field>
                </div>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border-subtle bg-surface-elevated/40 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {mode === "primary" && can.reject && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={action.isPending}
                    onClick={() => setMode("reject")}
                  >
                    {t("pipelines.reject")}
                  </Button>
                )}
                {mode === "primary" && can.revise && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={action.isPending}
                    onClick={() => setMode("revise")}
                  >
                    {t("pipelines.revise")}
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {mode === "primary" ? (
                  <Button
                    size="sm"
                    type="submit"
                    variant="primary"
                    loading={state.kind === "waiting" ? signal.isPending : action.isPending}
                  >
                    {state.submitLabel}
                  </Button>
                ) : (
                  <>
                    <Button size="sm" onClick={() => setMode("primary")}>
                      {t("common.back")}
                    </Button>
                    <Button
                      size="sm"
                      type="submit"
                      variant={mode === "reject" ? "danger" : "primary"}
                      disabled={!branchValid}
                      loading={action.isPending}
                    >
                      {mode === "reject" ? t("pipelines.reject") : t("pipelines.sendBack")}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </form>
        </m.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Compact top bar for whatever the run needs right now. Clicking it expands a single floating
 * workbench card (full formatted prompt + inline form + actions) above the conversation/log stream
 * without reflowing the layout underneath or opening a redundant second modal.
 */
export function HumanWaitBar({
  detail,
  viewingActiveNode,
  onJumpToActive,
}: {
  detail: PipelineRunDetail;
  viewingActiveNode: boolean;
  onJumpToActive?: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const can = runPermissions(detail);
  const wait = humanWaitOf(detail);
  const signal = useSignalRun(detail.run.runId);
  const stageName = activeStageName(detail);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  let state: WaitState | null = null;

  if (wait?.kind === "input") {
    state = {
      waitKey: `${detail.run.activeNodeRunId ?? ""}:input:${wait.question}`,
      kind: "input",
      tone: "warning",
      icon: <CircleHelp />,
      title: t("status.needsInput"),
      primaryButtonLabel: t("pipelines.answer"),
      submitLabel: t("pipelines.sendAnswer"),
      text: wait.question,
      fields: wait.fields,
      wait,
    };
  } else if (wait?.kind === "approval") {
    const { proposal } = wait;
    const back = proposal.action === "prev";
    const target = back
      ? (runNodes(detail).find((n) => n.id === proposal.targetNodeId)?.name ??
        proposal.targetNodeId)
      : undefined;
    const summaryText = wait.summary || detail.run.statusSummary;
    state = {
      waitKey: `${detail.run.activeNodeRunId ?? ""}:approval:${proposal.action}:${summaryText ?? ""}`,
      kind: "approval",
      tone: "warning",
      icon: back ? <AlertTriangle /> : <ShieldCheck />,
      title: back
        ? t("pipelines.loopLimitAskTitle", { target: target ?? "" })
        : t("status.needsApproval"),
      primaryButtonLabel: back ? t("pipelines.allow") : t("sessions.approve"),
      submitLabel: back ? t("pipelines.allow") : t("sessions.approve"),
      text: summaryText,
      loopDesc: back
        ? t("pipelines.loopLimitConfirmDesc", {
            target: target ?? "",
            count: proposal.loop.count,
            max: proposal.loop.max,
          })
        : undefined,
      fields: proposal.action === "next" ? (proposal.fields ?? []) : [],
      wait,
    };
  } else if (can.retry) {
    const errorText = activeNodeRun(detail)?.errorMessage ?? detail.run.statusSummary;
    state = {
      waitKey: `${detail.run.activeNodeRunId ?? ""}:failed:${errorText ?? ""}`,
      kind: "failed",
      tone: "danger",
      icon: <XCircle />,
      title: t("status.failed"),
      primaryButtonLabel: t("common.retry"),
      submitLabel: t("common.retry"),
      text: errorText,
      fields: [],
    };
  } else if (can.signal) {
    const waitingText = detail.run.statusSummary ?? t("pipelines.waitingHint");
    state = {
      waitKey: `${detail.run.activeNodeRunId ?? ""}:waiting:${waitingText}`,
      kind: "waiting",
      tone: "accent",
      icon: <Zap />,
      title: t("status.waiting"),
      primaryButtonLabel: t("pipelines.expandDetails"),
      submitLabel: t("pipelines.checkNow"),
      text: waitingText,
      fields: [],
    };
  }

  const expanded = state !== null && expandedKey === state.waitKey;

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpandedKey(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [expanded]);

  if (!state) return null;

  const preview = waitPreviewLine(state.text);
  const toggle = () => setExpandedKey((prev) => (prev === state.waitKey ? null : state.waitKey));
  const close = () => setExpandedKey(null);

  return (
    <div className="relative z-20 shrink-0 border-b border-border-subtle bg-canvas px-3 py-2 lg:px-4">
      <div
        className={cn(
          "flex flex-col gap-2 rounded-lg border px-3 py-2 lg:flex-row lg:items-center",
          BAR_TONES[state.tone],
        )}
      >
        <button
          type="button"
          onClick={toggle}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left focus-visible:outline-none"
        >
          <span className="shrink-0 [&_svg]:size-4">{state.icon}</span>
          <span className="shrink-0 text-small font-semibold">{state.title}</span>
          {stageName && !viewingActiveNode && (
            <Badge tone="neutral" className="shrink-0">
              {stageName}
            </Badge>
          )}
          {preview && (
            <span className="min-w-0 flex-1 truncate text-small text-fg/90">{preview}</span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-2 [&>*]:flex-1 lg:[&>*]:flex-none">
          {!viewingActiveNode && onJumpToActive && (
            <Button
              size="sm"
              onClick={() => {
                close();
                onJumpToActive();
              }}
            >
              {t("pipelines.goToStage")}
            </Button>
          )}
          {state.kind === "waiting" ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                aria-expanded={expanded}
                onClick={toggle}
                icon={
                  <ChevronDown
                    className={cn("transition-transform duration-150", expanded && "rotate-180")}
                  />
                }
              >
                {expanded ? t("pipelines.collapseDetails") : t("pipelines.expandDetails")}
              </Button>
              <Button size="sm" loading={signal.isPending} onClick={() => signal.mutate()}>
                {t("pipelines.checkNow")}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant={expanded ? "ghost" : "primary"}
              aria-expanded={expanded}
              onClick={toggle}
              icon={
                expanded ? (
                  <ChevronDown className="rotate-180 transition-transform duration-150" />
                ) : state.kind === "failed" ? (
                  <RotateCcw />
                ) : (
                  <ChevronDown className="transition-transform duration-150" />
                )
              }
            >
              {expanded ? t("pipelines.collapseDetails") : state.primaryButtonLabel}
            </Button>
          )}
        </div>
      </div>

      <WaitFloatingWorkbench
        key={state.waitKey}
        detail={detail}
        state={state}
        expanded={expanded}
        onClose={close}
      />
    </div>
  );
}
