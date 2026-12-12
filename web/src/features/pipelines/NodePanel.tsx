import { AlertTriangle, CircleHelp, Clock, Loader2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type {
  InputField,
  LogLevel,
  PipelineHumanWait,
  PipelineNodeRunRecord,
  PipelineRunDetail,
} from "@/api/types";
import { ChatThread } from "@/features/sessions/ChatThread";
import { useI18n } from "@/lib/i18n";
import { useNodeLogs, useRunAction } from "@/queries/pipelines";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Card, SectionLabel } from "@/ui/Card";
import { EmptyState } from "@/ui/EmptyState";
import { Field } from "@/ui/Field";
import { Textarea } from "@/ui/Input";
import { LogView } from "@/ui/LogView";
import { Markdown } from "@/ui/Markdown";
import { actionStatus } from "@/ui/status";
import { InputFields, useInputForm } from "./InputForm";
import type { RunActionKind } from "./RunActionDialog";
import { runNodes, runPermissions } from "./runModel";

function CodeNode({ nodeRun }: { nodeRun: PipelineNodeRunRecord }) {
  const [level, setLevel] = useState<LogLevel | "all">("all");
  const logs = useNodeLogs(nodeRun.nodeRunId);
  const entries = (logs.data?.pages.flat() ?? [])
    .filter((log) => level === "all" || log.level === level)
    .map((log) => ({
      key: String(log.sequence),
      level: log.level,
      message: log.message,
      fields: log.fields,
      createdAt: log.createdAt,
    }));

  return (
    <LogView
      className="min-h-0 flex-1"
      entries={entries}
      level={level}
      onLevelChange={setLevel}
      loading={logs.isPending}
      hasMore={logs.hasNextPage}
      loadingMore={logs.isFetchingNextPage}
      onLoadMore={() => void logs.fetchNextPage()}
    />
  );
}

function HumanDecisionPanel({
  detail,
  wait,
  onReject,
}: {
  detail: PipelineRunDetail;
  wait: PipelineHumanWait;
  onReject?: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const action = useRunAction(detail.run.runId);
  const proposal = wait.kind === "approval" ? wait.proposal : undefined;
  const back = proposal?.action === "prev";
  const nodes = runNodes(detail);
  const targetName = back
    ? (nodes.find((n) => n.id === proposal.targetNodeId)?.name ?? proposal.targetNodeId)
    : undefined;
  const fields: readonly InputField[] =
    wait.kind === "input"
      ? wait.fields
      : proposal?.action === "next"
        ? (proposal.fields ?? [])
        : [];
  const form = useInputForm(fields);
  const [note, setNote] = useState("");

  const promptText =
    wait.kind === "input" ? wait.question : wait.summary || detail.run.statusSummary;
  const title =
    wait.kind === "input"
      ? t("status.needsInput")
      : back
        ? t("pipelines.loopLimitAskTitle", { target: targetName ?? "" })
        : t("status.needsApproval");
  const sectionLabel =
    wait.kind === "input" ? t("pipelines.question") : t("pipelines.waitingForApproval");
  const submitLabel =
    wait.kind === "input"
      ? t("pipelines.sendAnswer")
      : back
        ? t("pipelines.allow")
        : t("sessions.approve");

  const submit = () => {
    const values = form.validate();
    if (!values) return;
    if (wait.kind === "input") {
      action.mutate({ kind: "respond", values });
      return;
    }
    action.mutate({
      kind: "approve",
      ...(note.trim() ? { humanNote: note.trim() } : {}),
      ...(fields.length > 0 ? { data: values } : {}),
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div className="rounded-lg border border-warning-line/60 bg-warning-soft/70 p-4">
        <div className="flex items-center gap-2 text-small font-semibold text-warning-text">
          <span className="shrink-0 [&_svg]:size-4">
            {wait.kind === "input" ? <CircleHelp /> : back ? <AlertTriangle /> : <ShieldCheck />}
          </span>
          <span>{title}</span>
        </div>
        <SectionLabel className="mt-3 px-0">{sectionLabel}</SectionLabel>
        {promptText && (
          <Markdown content={promptText} preserveBreaks className="mt-1.5 leading-relaxed" />
        )}
        {back && proposal && (
          <p className="mt-2 text-small text-fg-muted">
            {t("pipelines.loopLimitConfirmDesc", {
              target: targetName ?? "",
              count: proposal.loop.count,
              max: proposal.loop.max,
            })}
          </p>
        )}
      </div>

      <Card padding="md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {fields.length > 0 && <InputFields fields={fields} form={form} />}
          {wait.kind === "approval" && (
            <Field
              label={t("pipelines.noteLabel")}
              hint={t("pipelines.noteHint")}
              htmlFor="human-node-note"
            >
              <Textarea
                id="human-node-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t("common.optional")}
              />
            </Field>
          )}
          <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-3 sm:flex-row sm:justify-end">
            {onReject && (
              <Button disabled={action.isPending} onClick={onReject}>
                {t("pipelines.reject")}
              </Button>
            )}
            <Button type="submit" variant="primary" loading={action.isPending}>
              {submitLabel}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

function HumanNode({
  detail,
  nodeRun,
  onAction,
}: {
  detail: PipelineRunDetail;
  nodeRun: PipelineNodeRunRecord;
  onAction: (kind: RunActionKind) => void;
}) {
  const { t } = useI18n();
  const wait = nodeRun.humanWait;
  const can = runPermissions(detail);
  const activeWaiting =
    wait !== undefined &&
    nodeRun.status === "waiting_human" &&
    detail.run.status === "waiting_human" &&
    nodeRun.nodeRunId === detail.run.activeNodeRunId;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 lg:px-6">
      {activeWaiting ? (
        <HumanDecisionPanel
          key={`${nodeRun.nodeRunId}:${wait.kind}`}
          detail={detail}
          wait={wait}
          onReject={can.reject ? () => onAction("reject") : undefined}
        />
      ) : (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
          {wait && nodeRun.status === "waiting_human" ? (
            <>
              <SectionLabel className="px-0">
                {wait.kind === "input"
                  ? t("pipelines.question")
                  : t("pipelines.waitingForApproval")}
              </SectionLabel>
              <Markdown
                content={wait.kind === "input" ? wait.question : wait.summary}
                preserveBreaks
                className="leading-relaxed"
              />
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <SectionLabel className="px-0">{t("pipelines.decision")}</SectionLabel>
                {nodeRun.finalAction && (
                  <Badge tone={actionStatus(nodeRun.finalAction).tone}>
                    {t(actionStatus(nodeRun.finalAction).labelKey)}
                  </Badge>
                )}
              </div>
              {nodeRun.outputSummary ? (
                <Markdown
                  content={nodeRun.outputSummary}
                  preserveBreaks
                  className="leading-relaxed"
                />
              ) : nodeRun.errorMessage ? (
                <p className="text-body leading-relaxed break-words whitespace-pre-wrap text-danger-text">
                  {nodeRun.errorMessage}
                </p>
              ) : (
                <p className="text-small text-fg-faint">{t("pipelines.noResponseSummary")}</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function AgentNode({
  detail,
  nodeRun,
}: {
  detail: PipelineRunDetail;
  nodeRun: PipelineNodeRunRecord;
}) {
  const { t } = useI18n();
  if (!nodeRun.sessionId) {
    return (
      <EmptyState
        className="flex-1"
        icon={nodeRun.status === "queued" ? <Clock /> : <Loader2 className="animate-spin" />}
        title={
          nodeRun.status === "queued"
            ? t("status.queued")
            : nodeRun.errorMessage
              ? t("pipelines.noAgentSession")
              : t("pipelines.startingAgent")
        }
        description={nodeRun.errorMessage}
      />
    );
  }
  const active = nodeRun.nodeRunId === detail.run.activeNodeRunId;
  const live = active && (detail.run.status === "running" || detail.run.status === "waiting_human");
  const reason = live
    ? undefined
    : active
      ? t("pipelines.nodeNotRunning")
      : t("pipelines.pastAttemptReadOnly");
  return <ChatThread key={nodeRun.sessionId} sessionId={nodeRun.sessionId} readOnly={reason} />;
}

/** One attempt of a node: pure main content canvas; metadata and inspection live in RunInfo. */
export function NodePanel({
  detail,
  nodeRun,
  onAction,
}: {
  detail: PipelineRunDetail;
  nodeRun: PipelineNodeRunRecord;
  onAction: (kind: RunActionKind) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {nodeRun.executorType === "agent" ? (
        <AgentNode detail={detail} nodeRun={nodeRun} />
      ) : nodeRun.executorType === "ts" ? (
        <CodeNode key={nodeRun.nodeRunId} nodeRun={nodeRun} />
      ) : (
        <HumanNode detail={detail} nodeRun={nodeRun} onAction={onAction} />
      )}
    </div>
  );
}
