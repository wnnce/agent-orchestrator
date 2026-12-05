import { useState } from "react";
import type { PipelineNodeRunRecord, PipelineRunDetail } from "@/api/types";
import {
  SessionArtifactsPanel,
  SessionEventsPanel,
  SessionRuntimeSummary,
} from "@/features/sessions/SessionInspector";
import { formatDateTime } from "@/lib/formatters";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { Badge, StatusBadge } from "@/ui/Badge";
import { SectionLabel } from "@/ui/Card";
import { JsonCollapsible } from "@/ui/Collapsible";
import { EmptyState } from "@/ui/EmptyState";
import { KeyValue } from "@/ui/KeyValue";
import { actionStatus, EXECUTOR_LABEL_KEY, EXECUTOR_TONE, runStatus } from "@/ui/status";
import { TabPanel, Tabs } from "@/ui/Tabs";
import { LiveCountdown, LiveDuration } from "@/ui/Time";
import { nodeRunning, runNodes } from "./runModel";

const WORKSPACE: Record<"none" | "active" | "cleaned", MessageKey> = {
  none: "common.none",
  active: "common.active",
  cleaned: "pipelines.workspaceCleaned",
};

type RunInfoTab = "details" | "events" | "files" | "state";

function StateGroup({ title, entries }: { title: string; entries: [string, unknown][] }) {
  if (entries.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <SectionLabel>
        {title} · {entries.length}
      </SectionLabel>
      <div className="flex flex-col gap-1.5">
        {entries.map(([key, value]) => (
          <JsonCollapsible key={key} title={key} value={value} hideWhenEmpty={false} />
        ))}
      </div>
    </section>
  );
}

function stateCountOf(nodeRun: PipelineNodeRunRecord): number {
  const state = nodeRun.stepState;
  return (
    Object.keys(state.steps ?? {}).length +
    Object.keys(state.waits ?? {}).length +
    Object.keys(state.asks ?? {}).length
  );
}

function NodeStatePanel({ nodeRun }: { nodeRun: PipelineNodeRunRecord }) {
  const { t } = useI18n();
  const state = nodeRun.stepState;
  if (stateCountOf(nodeRun) === 0) {
    return (
      <EmptyState
        title={t("tasks.noRecordedState")}
        description={t("pipelines.noRecordedStateDescription")}
      />
    );
  }
  return (
    <div className="flex flex-col gap-5 p-4">
      <StateGroup title="ctx.step" /* i18n-ignore */ entries={Object.entries(state.steps ?? {})} />
      <StateGroup
        title="ctx.waitUntil" /* i18n-ignore */
        entries={Object.entries(state.waits ?? {})}
      />
      <StateGroup title="ctx.ask" /* i18n-ignore */ entries={Object.entries(state.asks ?? {})} />
    </div>
  );
}

function NodeDetails({
  detail,
  nodeRun,
}: {
  detail: PipelineRunDetail;
  nodeRun: PipelineNodeRunRecord;
}) {
  const { t } = useI18n();
  const node = runNodes(detail).find((n) => n.id === nodeRun.nodeId);
  const running = nodeRunning(nodeRun) && nodeRun.nodeRunId === detail.run.activeNodeRunId;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-body font-semibold text-fg">
          {node?.name ?? nodeRun.nodeId}
        </span>
        <StatusBadge look={runStatus(nodeRun.status, nodeRun.humanWait)} />
      </div>
      <KeyValue
        items={[
          [
            t("pipelines.executor"),
            <Badge key="exec" tone={EXECUTOR_TONE[nodeRun.executorType]} className="font-mono">
              {t(EXECUTOR_LABEL_KEY[nodeRun.executorType])}
            </Badge>,
          ],
          [
            t("pipelines.attempt"),
            <span key="att" className="font-mono">
              {nodeRun.attempt}
            </span>,
          ],
          [
            t("tasks.duration"),
            <LiveDuration
              key="dur"
              className="font-mono"
              startedAt={nodeRun.startedAt}
              finishedAt={nodeRun.finishedAt}
              durationMs={nodeRun.durationMs}
              running={running}
            />,
          ],
          ...(nodeRun.status === "waiting" && nodeRun.nextPollAt
            ? ([
                [
                  t("pipelines.nextCheck"),
                  <LiveCountdown key="poll" targetAt={nodeRun.nextPollAt} className="font-mono" />,
                ],
              ] as const)
            : []),
          ...(nodeRun.finalAction
            ? ([
                [
                  t("pipelines.decision"),
                  <Badge key="act" tone={actionStatus(nodeRun.finalAction).tone}>
                    {t(actionStatus(nodeRun.finalAction).labelKey)}
                  </Badge>,
                ],
              ] as const)
            : []),
          [t("tasks.started"), formatDateTime(nodeRun.startedAt)],
          ...(nodeRun.finishedAt
            ? ([[t("tasks.finished"), formatDateTime(nodeRun.finishedAt)]] as const)
            : []),
        ]}
      />
      {nodeRun.errorMessage && (
        <p className="rounded-sm border border-danger-line/50 bg-danger-soft px-2.5 py-2 text-caption break-words text-danger-text">
          {nodeRun.errorMessage}
        </p>
      )}
      {nodeRun.outputSummary && (
        <p className="text-small break-words whitespace-pre-wrap text-fg-muted">
          {nodeRun.outputSummary}
        </p>
      )}
      <JsonCollapsible title={t("overview.input")} value={nodeRun.inputContext} />
    </section>
  );
}

function RunDetails({
  detail,
  nodeRun,
  sessionId,
}: {
  detail: PipelineRunDetail;
  nodeRun?: PipelineNodeRunRecord | undefined;
  sessionId?: string | undefined;
}) {
  const { t } = useI18n();
  const { run } = detail;
  return (
    <div className="flex flex-col gap-5 p-4">
      {nodeRun && <NodeDetails detail={detail} nodeRun={nodeRun} />}
      {sessionId && (
        <>
          <div className="h-px bg-border-subtle" />
          <SessionRuntimeSummary sessionId={sessionId} />
        </>
      )}
      {nodeRun && <div className="h-px bg-border-subtle" />}
      <section className="flex flex-col gap-3">
        <SectionLabel>{t("pipelines.runLabel")}</SectionLabel>
        <KeyValue
          items={[
            [
              t("pipelines.runLabel"),
              <span key="id" className="font-mono text-caption break-all">
                {run.runId}
              </span>,
            ],
            [t("pipelines.version"), /* i18n-ignore */ `v${run.pipelineVersion}`],
            [t("pipelines.startedBy"), run.createdBy],
            [t("common.created"), formatDateTime(run.createdAt)],
            ...(run.finishedAt
              ? ([[t("tasks.finished"), formatDateTime(run.finishedAt)]] as const)
              : []),
            [t("pipelines.externalKey"), run.externalKey ?? "-"],
            [
              t("pipelines.branch"),
              run.branchName ? (
                <span key="b" className="font-mono text-caption">
                  {run.branchName}
                </span>
              ) : (
                "-"
              ),
            ],
            [t("pipelines.worktree"), t(WORKSPACE[run.workspaceStatus])],
          ]}
        />
        <div className="flex flex-col gap-1.5">
          <JsonCollapsible title={t("pipelines.entryData")} value={run.data} />
          <JsonCollapsible title={t("jobs.metadata")} value={run.metadata} />
        </div>
      </section>
    </div>
  );
}

/**
 * Right-hand inspector for a pipeline run: always a single flat tab bar (`Details`, plus
 * `Events` / `Files` for agent attempts, or `State` for TypeScript code attempts).
 */
export function RunInfo({
  detail,
  nodeRun,
}: {
  detail: PipelineRunDetail;
  nodeRun?: PipelineNodeRunRecord | undefined;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<RunInfoTab>("details");
  const sessionId = nodeRun?.executorType === "agent" ? nodeRun.sessionId : undefined;
  const codeNode = nodeRun?.executorType === "ts" ? nodeRun : undefined;

  if (sessionId) {
    const activeTab: RunInfoTab = tab === "events" || tab === "files" ? tab : "details";
    return (
      <Tabs
        value={activeTab}
        onValueChange={setTab}
        className="min-h-0 flex-1"
        items={[
          { value: "details", label: t("common.details") },
          { value: "events", label: t("sessions.tabEvents") },
          { value: "files", label: t("sessions.tabFiles") },
        ]}
      >
        <TabPanel value="details">
          <RunDetails detail={detail} nodeRun={nodeRun} sessionId={sessionId} />
        </TabPanel>
        <TabPanel value="events">
          <SessionEventsPanel key={sessionId} sessionId={sessionId} />
        </TabPanel>
        <TabPanel value="files">
          <SessionArtifactsPanel key={sessionId} sessionId={sessionId} />
        </TabPanel>
      </Tabs>
    );
  }

  if (codeNode) {
    const activeTab: RunInfoTab = tab === "state" ? tab : "details";
    return (
      <Tabs
        value={activeTab}
        onValueChange={setTab}
        className="min-h-0 flex-1"
        items={[
          { value: "details", label: t("common.details") },
          { value: "state", label: t("tasks.tabState"), count: stateCountOf(codeNode) },
        ]}
      >
        <TabPanel value="details">
          <RunDetails detail={detail} nodeRun={codeNode} />
        </TabPanel>
        <TabPanel value="state">
          <NodeStatePanel key={codeNode.nodeRunId} nodeRun={codeNode} />
        </TabPanel>
      </Tabs>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <RunDetails detail={detail} nodeRun={nodeRun} />
    </div>
  );
}
