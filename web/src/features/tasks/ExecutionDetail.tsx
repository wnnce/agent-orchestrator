import { useState } from "react";
import type { LogLevel, TaskDefinition, TaskExecutionRecord } from "@/api/types";
import { ChatThread } from "@/features/sessions/ChatThread";
import {
  SessionArtifactsPanel,
  SessionEventsPanel,
  SessionRuntimeSummary,
} from "@/features/sessions/SessionInspector";
import { formatDateTime } from "@/lib/formatters";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { useExecutionLogs } from "@/queries/tasks";
import { Badge, StatusBadge } from "@/ui/Badge";
import { SectionLabel } from "@/ui/Card";
import { JsonCollapsible } from "@/ui/Collapsible";
import { CopyButton } from "@/ui/CopyButton";
import { EmptyState } from "@/ui/EmptyState";
import { KeyValue } from "@/ui/KeyValue";
import { LogView } from "@/ui/LogView";
import { executionStatus } from "@/ui/status";
import { TabPanel, Tabs } from "@/ui/Tabs";
import { LiveDuration } from "@/ui/Time";
import { taskType } from "./taskInfo";

type InspectorTab = "details" | "events" | "files" | "state";

function PreSection({ label, text, tone }: { label: string; text: string; tone?: "danger" }) {
  const { t } = useI18n();
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel className="px-0">{label}</SectionLabel>
        <CopyButton text={text} />
      </div>
      <pre
        className={`max-h-[60dvh] overflow-auto rounded-sm bg-muted p-3 font-mono text-caption whitespace-pre-wrap select-text ${tone === "danger" ? "text-danger-text" : "text-fg"}`}
      >
        {text || t("tasks.emptyOutput")}
      </pre>
    </section>
  );
}

function stateEntriesOf(execution: TaskExecutionRecord) {
  const entries: [MessageKey, Record<string, unknown>][] = [];
  if (execution.stateBefore && Object.keys(execution.stateBefore).length > 0) {
    entries.push(["tasks.stateBefore", execution.stateBefore]);
  }
  if (execution.stateAfter && Object.keys(execution.stateAfter).length > 0) {
    entries.push(["tasks.stateAfter", execution.stateAfter]);
  }
  if (execution.actionsSummary && Object.keys(execution.actionsSummary).length > 0) {
    entries.push(["tasks.summary", execution.actionsSummary]);
  }
  return entries;
}

function CodeLogs({ execution }: { execution: TaskExecutionRecord }) {
  const { t } = useI18n();
  const [level, setLevel] = useState<LogLevel | "all">("all");
  const finished = execution.status !== "skipped_overlapping" && Boolean(execution.finishedAt);
  const logs = useExecutionLogs(execution.executionId, level, finished);
  return (
    <LogView
      className="min-h-0 flex-1"
      entries={(logs.data?.pages.flatMap((p) => p.logs) ?? []).map((l) => ({
        key: String(l.sequence),
        level: l.level,
        message: l.message,
        fields: l.fields,
        createdAt: l.createdAt,
      }))}
      level={level}
      onLevelChange={setLevel}
      loading={logs.isPending}
      hasMore={logs.hasNextPage}
      loadingMore={logs.isFetchingNextPage}
      onLoadMore={() => void logs.fetchNextPage()}
      emptyText={t("tasks.noLogsForExecution")}
    />
  );
}

/** Pure center content canvas for one task execution (zero redundant headers or tabs). */
export function ExecutionCanvas({
  execution,
  task,
}: {
  execution: TaskExecutionRecord;
  task: TaskDefinition | undefined;
}) {
  const { t } = useI18n();
  const type = task ? taskType(task) : "ts";
  const summary = execution.actionsSummary ?? {};

  if (execution.sessionId) {
    return (
      <ChatThread
        key={execution.sessionId}
        sessionId={execution.sessionId}
        readOnly={t("sessions.readOnlyTask")}
      />
    );
  }

  if (
    type === "script" ||
    (typeof summary.command === "string" && ("stdout" in summary || "exitCode" in summary))
  ) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 lg:px-6">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
          <div className="flex items-center gap-2 border-b border-border-subtle pb-4">
            <code className="min-w-0 flex-1 truncate rounded-sm bg-muted px-2.5 py-1.5 font-mono text-caption text-fg">
              {String(summary.command ?? "")}
            </code>
            {"exitCode" in summary && (
              <Badge tone={summary.exitCode === 0 ? "success" : "danger"} className="font-mono">
                {t("sessions.exitCode", { code: String(summary.exitCode) })}
              </Badge>
            )}
          </div>
          <PreSection
            label="stdout" /* i18n-ignore */
            text={typeof summary.stdout === "string" ? summary.stdout : ""}
          />
          {typeof summary.stderr === "string" && summary.stderr && (
            <PreSection label="stderr" /* i18n-ignore */ text={summary.stderr} tone="danger" />
          )}
        </div>
      </div>
    );
  }

  if (type === "action" || (typeof summary.action === "string" && "result" in summary)) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 lg:px-6">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
          <PreSection
            label={t("tasks.actionLabel", { name: String(summary.action ?? "") })}
            text={JSON.stringify(summary.result ?? null, null, 2)}
          />
        </div>
      </div>
    );
  }

  return <CodeLogs key={execution.executionId} execution={execution} />;
}

function ExecutionDetails({
  execution,
  includeState,
}: {
  execution: TaskExecutionRecord;
  includeState: boolean;
}) {
  const { t } = useI18n();
  const running = !execution.finishedAt && execution.status !== "skipped_overlapping";
  const states = includeState ? stateEntriesOf(execution) : [];

  return (
    <div className="flex flex-col gap-5 p-4">
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <SectionLabel className="px-0">{t("tasks.execution")}</SectionLabel>
          <StatusBadge look={executionStatus(execution.status)} />
        </div>
        <KeyValue
          items={[
            [
              /* i18n-ignore */ "ID",
              <span key="id" className="inline-flex min-w-0 items-center gap-1">
                <span className="truncate font-mono text-caption">{execution.executionId}</span>
                <CopyButton text={execution.executionId} label={t("tasks.copyExecutionId")} />
              </span>,
            ],
            [
              t("tasks.duration"),
              <LiveDuration
                key="dur"
                className="font-mono"
                startedAt={execution.startedAt}
                finishedAt={execution.finishedAt}
                durationMs={execution.durationMs}
                running={running}
              />,
            ],
            [t("tasks.started"), formatDateTime(execution.startedAt ?? execution.createdAt)],
            ...(execution.finishedAt
              ? ([[t("tasks.finished"), formatDateTime(execution.finishedAt)]] as const)
              : []),
          ]}
        />
        {execution.errorMessage && (
          <p className="rounded-sm border border-danger-line/50 bg-danger-soft px-2.5 py-2 text-caption break-words text-danger-text">
            {execution.errorMessage}
          </p>
        )}
        {states.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {states.map(([titleKey, value]) => (
              <JsonCollapsible key={titleKey} title={t(titleKey)} value={value} />
            ))}
          </div>
        )}
      </section>

      {execution.sessionId && (
        <>
          <div className="h-px bg-border-subtle" />
          <SessionRuntimeSummary sessionId={execution.sessionId} />
        </>
      )}
    </div>
  );
}

function ExecutionStatePanel({ execution }: { execution: TaskExecutionRecord }) {
  const { t } = useI18n();
  const states = stateEntriesOf(execution);
  if (states.length === 0) {
    return <EmptyState title={t("tasks.noRecordedState")} />;
  }
  return (
    <div className="flex flex-col gap-1.5 p-4">
      {states.map(([titleKey, value]) => (
        <JsonCollapsible key={titleKey} title={t(titleKey)} value={value} />
      ))}
    </div>
  );
}

/** Right-hand inspector for a task execution, matching RunInfo's flat tab bar. */
export function ExecutionInfo({ execution }: { execution: TaskExecutionRecord }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<InspectorTab>("details");
  const sessionId = execution.sessionId;

  if (sessionId) {
    const activeTab: InspectorTab = tab === "events" || tab === "files" ? tab : "details";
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
          <ExecutionDetails execution={execution} includeState />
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

  const states = stateEntriesOf(execution);
  const activeTab: InspectorTab = tab === "state" ? tab : "details";
  return (
    <Tabs
      value={activeTab}
      onValueChange={setTab}
      className="min-h-0 flex-1"
      items={[
        { value: "details", label: t("common.details") },
        { value: "state", label: t("tasks.tabState"), count: states.length },
      ]}
    >
      <TabPanel value="details">
        <ExecutionDetails execution={execution} includeState={false} />
      </TabPanel>
      <TabPanel value="state">
        <ExecutionStatePanel execution={execution} />
      </TabPanel>
    </Tabs>
  );
}
