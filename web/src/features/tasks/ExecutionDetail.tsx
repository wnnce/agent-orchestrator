import { useState } from "react";
import type { LogLevel, TaskDefinition, TaskExecutionRecord } from "@/api/types";
import { ChatThread } from "@/features/sessions/ChatThread";
import { formatDateTime } from "@/lib/formatters";
import { useExecutionLogs } from "@/queries/tasks";
import { Badge, StatusBadge } from "@/ui/Badge";
import { SectionLabel } from "@/ui/Card";
import { CopyButton } from "@/ui/CopyButton";
import { EmptyState } from "@/ui/EmptyState";
import { LogView } from "@/ui/LogView";
import { executionStatus } from "@/ui/status";
import { TabPanel, Tabs } from "@/ui/Tabs";
import { LiveDuration } from "@/ui/Time";
import { taskType } from "./taskInfo";

function Pre({ label, text, tone }: { label: string; text: string; tone?: "danger" }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <SectionLabel>{label}</SectionLabel>
        <CopyButton text={text} />
      </div>
      <pre
        className={`max-h-[60dvh] overflow-auto rounded-md bg-muted p-3 font-mono text-small whitespace-pre-wrap select-text ${tone === "danger" ? "text-danger-text" : "text-fg"}`}
      >
        {text || "(empty)"}
      </pre>
    </section>
  );
}

function CodeLogs({ execution }: { execution: TaskExecutionRecord }) {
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
      emptyText="This execution logged nothing"
    />
  );
}

function Output({
  execution,
  task,
}: {
  execution: TaskExecutionRecord;
  task: TaskDefinition | undefined;
}) {
  const type = task ? taskType(task) : "ts";
  const summary = execution.actionsSummary ?? {};
  if (execution.sessionId) {
    return (
      <ChatThread
        key={execution.sessionId}
        sessionId={execution.sessionId}
        readOnly="Task sessions are read-only."
      />
    );
  }
  if (
    type === "script" ||
    (typeof summary.command === "string" && ("stdout" in summary || "exitCode" in summary))
  ) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 lg:p-6">
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-2 font-mono text-small">
            {String(summary.command ?? "")}
          </code>
          {"exitCode" in summary && (
            <Badge tone={summary.exitCode === 0 ? "success" : "danger"}>
              exit {String(summary.exitCode)}
            </Badge>
          )}
        </div>
        <Pre label="stdout" text={typeof summary.stdout === "string" ? summary.stdout : ""} />
        {typeof summary.stderr === "string" && summary.stderr && (
          <Pre label="stderr" text={summary.stderr} tone="danger" />
        )}
      </div>
    );
  }
  if (type === "action" || (typeof summary.action === "string" && "result" in summary)) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 lg:p-6">
        <Pre
          label={`Action · ${String(summary.action ?? "")}`}
          text={JSON.stringify(summary.result ?? null, null, 2)}
        />
      </div>
    );
  }
  return <CodeLogs execution={execution} />;
}

/** One execution of a task: what it did, and the state it left. */
export function ExecutionDetail({
  execution,
  task,
}: {
  execution: TaskExecutionRecord;
  task: TaskDefinition | undefined;
}) {
  const [tab, setTab] = useState<"output" | "state">("output");
  const states = [
    ["State before", execution.stateBefore],
    ["State after", execution.stateAfter],
    ["Summary", execution.actionsSummary],
  ] as const;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-subtle px-4 py-2.5 lg:px-6">
        <StatusBadge look={executionStatus(execution.status)} />
        <span className="text-small text-fg-muted">
          {formatDateTime(execution.startedAt ?? execution.createdAt)} ·{" "}
          <LiveDuration
            startedAt={execution.startedAt}
            finishedAt={execution.finishedAt}
            durationMs={execution.durationMs}
          />
        </span>
        <span className="flex min-w-0 items-center font-mono text-caption text-fg-faint">
          <span className="truncate">{execution.executionId}</span>
          <CopyButton text={execution.executionId} label="Copy execution ID" />
        </span>
      </div>
      {execution.errorMessage && (
        <p className="shrink-0 border-b border-danger-line/40 bg-danger-soft px-4 py-2 text-small break-words text-danger-text lg:px-6">
          {execution.errorMessage}
        </p>
      )}
      <Tabs
        value={tab}
        onValueChange={setTab}
        className="min-h-0 flex-1"
        items={[
          { value: "output", label: execution.sessionId ? "Conversation" : "Output" },
          { value: "state", label: "State" },
        ]}
      >
        <TabPanel value="output" className="flex flex-col overflow-hidden">
          <Output execution={execution} task={task} />
        </TabPanel>
        <TabPanel value="state" className="flex flex-col gap-5 p-4 lg:p-6">
          {states.every(([, v]) => !v || Object.keys(v).length === 0) ? (
            <EmptyState title="No recorded state" />
          ) : (
            states.map(([label, value]) =>
              value && Object.keys(value).length > 0 ? (
                <Pre key={label} label={label} text={JSON.stringify(value, null, 2)} />
              ) : null,
            )
          )}
        </TabPanel>
      </Tabs>
    </div>
  );
}
