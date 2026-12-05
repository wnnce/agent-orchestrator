import { Clock, Loader2 } from "lucide-react";
import { useState } from "react";
import type { LogLevel, PipelineNodeRunRecord, PipelineRunDetail } from "@/api/types";
import { ChatThread } from "@/features/sessions/ChatThread";
import { useI18n } from "@/lib/i18n";
import { useNodeLogs } from "@/queries/pipelines";
import { Badge } from "@/ui/Badge";
import { SectionLabel } from "@/ui/Card";
import { EmptyState } from "@/ui/EmptyState";
import { LogView } from "@/ui/LogView";
import { actionStatus } from "@/ui/status";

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

function HumanNode({ nodeRun }: { nodeRun: PipelineNodeRunRecord }) {
  const { t } = useI18n();
  const wait = nodeRun.humanWait;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 lg:px-6">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
        {wait && nodeRun.status === "waiting_human" ? (
          <>
            <SectionLabel className="px-0">
              {wait.kind === "input" ? t("pipelines.question") : t("pipelines.waitingForApproval")}
            </SectionLabel>
            <p className="text-body leading-relaxed whitespace-pre-wrap text-fg">
              {wait.kind === "input" ? wait.question : wait.summary}
            </p>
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
              <p className="text-body leading-relaxed whitespace-pre-wrap text-fg">
                {nodeRun.outputSummary}
              </p>
            ) : nodeRun.errorMessage ? (
              <p className="text-body leading-relaxed whitespace-pre-wrap text-danger-text">
                {nodeRun.errorMessage}
              </p>
            ) : (
              <p className="text-small text-fg-faint">{t("pipelines.noResponseSummary")}</p>
            )}
          </>
        )}
      </div>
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
}: {
  detail: PipelineRunDetail;
  nodeRun: PipelineNodeRunRecord;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {nodeRun.executorType === "agent" ? (
        <AgentNode detail={detail} nodeRun={nodeRun} />
      ) : nodeRun.executorType === "ts" ? (
        <CodeNode key={nodeRun.nodeRunId} nodeRun={nodeRun} />
      ) : (
        <HumanNode nodeRun={nodeRun} />
      )}
    </div>
  );
}
