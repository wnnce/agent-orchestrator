import { useState } from "react";
import type { InputField, PipelineNodeSnapshot, PipelineRunDetail } from "@/api/types";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { type RunAction, useRunAction } from "@/queries/pipelines";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { Dialog } from "@/ui/Dialog";
import { Field } from "@/ui/Field";
import { Input, Textarea } from "@/ui/Input";
import { Markdown } from "@/ui/Markdown";
import { Select } from "@/ui/Select";
import { InputFields, useInputForm } from "./InputForm";
import { activeNodeRun, humanWaitOf, runNodes } from "./runModel";

export type RunActionKind = RunAction["kind"];

const TITLES: Record<
  RunActionKind,
  { titleKey: MessageKey; submitKey: MessageKey; danger?: boolean }
> = {
  approve: { titleKey: "sessions.approve", submitKey: "sessions.approve" },
  respond: { titleKey: "pipelines.answer", submitKey: "pipelines.sendAnswer" },
  revise: { titleKey: "pipelines.reviseTitle", submitKey: "pipelines.sendBack" },
  reject: { titleKey: "pipelines.rejectTitle", submitKey: "pipelines.reject", danger: true },
  retry: { titleKey: "pipelines.retryTitle", submitKey: "common.retry" },
  finish: { titleKey: "pipelines.finishTitle", submitKey: "pipelines.finish" },
  cancel: { titleKey: "pipelines.cancelTitle", submitKey: "pipelines.cancelRun", danger: true },
};

function nodeName(nodes: PipelineNodeSnapshot[], id: string): string {
  return nodes.find((n) => n.id === id)?.name ?? id;
}

/** The form behind each decision a person can take on a run. */
export function RunActionDialog({
  detail,
  kind,
  onClose,
}: {
  detail: PipelineRunDetail;
  kind: RunActionKind;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const action = useRunAction(detail.run.runId);
  const wait = humanWaitOf(detail);
  const active = activeNodeRun(detail);
  const nodes = runNodes(detail);
  const current = nodes.find((n) => n.id === detail.run.currentNodeId);
  const proposal = wait?.kind === "approval" ? wait.proposal : undefined;
  const fields: readonly InputField[] =
    kind === "respond" && wait?.kind === "input"
      ? wait.fields
      : kind === "approve" && proposal?.action === "next"
        ? (proposal.fields ?? [])
        : [];
  const form = useInputForm(fields);
  const [text, setText] = useState({ note: "", feedback: "", reason: "", summary: "" });
  const [target, setTarget] = useState(
    proposal?.action === "prev" ? proposal.targetNodeId : (current?.prevTargets[0] ?? ""),
  );
  const [preserveSteps, setPreserveSteps] = useState(true);
  const set = (key: keyof typeof text) => (e: { target: { value: string } }) =>
    setText((t) => ({ ...t, [key]: e.target.value }));

  const build = (): RunAction | null => {
    switch (kind) {
      case "approve": {
        const values = form.validate();
        if (!values) return null;
        return {
          kind,
          ...(text.note.trim() ? { humanNote: text.note.trim() } : {}),
          ...(fields.length > 0 ? { data: values } : {}),
        };
      }
      case "respond": {
        const values = form.validate();
        return values ? { kind, values } : null;
      }
      case "revise":
        return text.feedback.trim() ? { kind, feedback: text.feedback.trim() } : null;
      case "reject":
        return text.reason.trim() && text.feedback.trim()
          ? {
              kind,
              reason: text.reason.trim(),
              feedback: text.feedback.trim(),
              ...(target ? { targetNodeId: target } : {}),
            }
          : null;
      case "retry":
        return {
          kind,
          ...(active?.executorType === "ts" ? { preserveStepState: preserveSteps } : {}),
        };
      case "finish":
        return text.summary.trim()
          ? {
              kind,
              summary: text.summary.trim(),
              ...(text.reason.trim() ? { reason: text.reason.trim() } : {}),
            }
          : null;
      case "cancel":
        return { kind, ...(text.reason.trim() ? { reason: text.reason.trim() } : {}) };
    }
  };
  const valid =
    (kind !== "revise" || text.feedback.trim()) &&
    (kind !== "reject" || (text.reason.trim() && text.feedback.trim())) &&
    (kind !== "finish" || text.summary.trim());

  const submit = () => {
    const built = build();
    if (built) action.mutate(built, { onSuccess: onClose });
  };
  const { titleKey, submitKey, danger } = TITLES[kind];
  const contextText =
    kind === "respond" && wait?.kind === "input"
      ? wait.question
      : kind === "approve" || kind === "revise" || kind === "reject"
        ? wait?.kind === "input"
          ? wait.question
          : wait?.summary
        : kind === "retry"
          ? (active?.errorMessage ?? detail.run.statusSummary)
          : undefined;
  const shortDescription =
    kind === "approve" && proposal?.action === "prev"
      ? t("pipelines.loopLimitConfirmDesc", {
          target: nodeName(nodes, proposal.targetNodeId),
          count: proposal.loop.count,
          max: proposal.loop.max,
        })
      : undefined;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(titleKey)}
      description={shortDescription}
      className={fields.length > 0 || Boolean(contextText) ? "lg:max-w-2xl" : undefined}
      footer={
        <>
          <Button onClick={onClose}>{t("common.back")}</Button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={action.isPending}
            disabled={!valid}
            onClick={submit}
          >
            {t(submitKey)}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {contextText && (
          <div className="max-h-56 overflow-y-auto rounded-md border border-border-subtle bg-muted/40 px-3.5 py-3">
            <Markdown content={contextText} preserveBreaks className="text-small leading-relaxed" />
          </div>
        )}
        {fields.length > 0 && <InputFields fields={fields} form={form} />}
        {kind === "approve" && (
          <Field label={t("pipelines.noteLabel")} hint={t("pipelines.noteHint")} htmlFor="act-note">
            <Textarea
              id="act-note"
              value={text.note}
              onChange={set("note")}
              placeholder={t("common.optional")}
            />
          </Field>
        )}
        {kind === "revise" && (
          <Field label={t("pipelines.reviseFieldLabel")} required htmlFor="act-feedback">
            <Textarea
              id="act-feedback"
              autoFocus
              value={text.feedback}
              onChange={set("feedback")}
            />
          </Field>
        )}
        {kind === "reject" && (
          <>
            {current && current.prevTargets.length > 1 && (
              <Field label={t("pipelines.sendBackTo")} htmlFor="act-target">
                <Select
                  id="act-target"
                  value={target}
                  onValueChange={setTarget}
                  options={current.prevTargets.map((id) => ({
                    value: id,
                    label: nodeName(nodes, id),
                  }))}
                />
              </Field>
            )}
            <Field label={t("pipelines.reasonLabel")} required htmlFor="act-reason">
              <Input
                id="act-reason"
                value={text.reason}
                onChange={set("reason")}
                placeholder={t("pipelines.rejectReasonPlaceholder")}
              />
            </Field>
            <Field label={t("pipelines.reworkFeedbackLabel")} required htmlFor="act-feedback">
              <Textarea id="act-feedback" value={text.feedback} onChange={set("feedback")} />
            </Field>
          </>
        )}
        {kind === "retry" && active?.executorType === "ts" && (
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
        {kind === "finish" && (
          <>
            <Field
              label={t("tasks.summary")}
              required
              hint={t("pipelines.finishSummaryHint")}
              htmlFor="act-summary"
            >
              <Textarea id="act-summary" value={text.summary} onChange={set("summary")} />
            </Field>
            <Field label={t("pipelines.reasonLabel")} htmlFor="act-reason">
              <Input
                id="act-reason"
                value={text.reason}
                onChange={set("reason")}
                placeholder={t("common.optional")}
              />
            </Field>
          </>
        )}
        {kind === "cancel" && (
          <Field label={t("pipelines.reasonLabel")} htmlFor="act-reason">
            <Input
              id="act-reason"
              value={text.reason}
              onChange={set("reason")}
              placeholder={t("common.optional")}
            />
          </Field>
        )}
      </form>
    </Dialog>
  );
}
