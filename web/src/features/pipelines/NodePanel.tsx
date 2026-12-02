import { Clock, Loader2 } from "lucide-react";
import { useState } from "react";
import type { LogLevel, PipelineNodeRunRecord, PipelineRunDetail } from "@/api/types";
import { formatDateTime } from "@/lib/formatters";
import { useNodeLogs } from "@/queries/pipelines";
import { StatusBadge } from "@/ui/Badge";
import { Card, SectionLabel } from "@/ui/Card";
import { EmptyState } from "@/ui/EmptyState";
import { KeyValue } from "@/ui/KeyValue";
import { LogView } from "@/ui/LogView";
import { EXECUTOR_LABEL, runStatus } from "@/ui/status";
import { TabPanel, Tabs } from "@/ui/Tabs";
import { LiveCountdown, LiveDuration } from "@/ui/Time";
import { ChatThread } from "@/features/sessions/ChatThread";
import { nodeRunning, runNodes } from "./runModel";

function NodeHeader({
  detail,
  nodeRun,
}: {
  detail: PipelineRunDetail;
  nodeRun: PipelineNodeRunRecord;
}) {
  const node = runNodes(detail).find((n) => n.id === nodeRun.nodeId);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-subtle px-4 py-2.5 lg:px-6">
      <span className="text-body font-semibold">{node?.name ?? nodeRun.nodeId}</span>
      <StatusBadge look={runStatus(nodeRun.status, nodeRun.humanWait)} />
      <span className="text-small text-fg-muted">
        {EXECUTOR_LABEL[nodeRun.executorType]} · attempt {nodeRun.attempt} ·{" "}
        <LiveDuration
          startedAt={nodeRun.startedAt}
          finishedAt={nodeRun.finishedAt}
          durationMs={nodeRun.durationMs}
          running={nodeRunning(nodeRun) && nodeRun.nodeRunId === detail.run.activeNodeRunId}
        />
      </span>
      {nodeRun.status === "waiting" && nodeRun.nextPollAt && (
        <span className="text-small text-fg-muted">
          next check <LiveCountdown targetAt={nodeRun.nextPollAt} />
        </span>
      )}
    </div>
  );
}

function Json({ value }: { value: unknown }) {
  return (
    <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-caption whitespace-pre-wrap text-fg-muted select-text">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function StateEntries({ title, entries }: { title: string; entries: [string, unknown][] }) {
  if (entries.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <SectionLabel>
        {title} · {entries.length}
      </SectionLabel>
      {entries.map(([key, value]) => (
        <Card key={key} className="p-3">
          <div className="mb-2 font-mono text-small font-medium">{key}</div>
          <Json value={value} />
        </Card>
      ))}
    </section>
  );
}

function CodeNode({ nodeRun }: { nodeRun: PipelineNodeRunRecord }) {
  const [tab, setTab] = useState<"logs" | "state" | "input">("logs");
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
  const state = nodeRun.stepState;
  const stateCount =
    Object.keys(state.steps ?? {}).length +
    Object.keys(state.waits ?? {}).length +
    Object.keys(state.asks ?? {}).length;

  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      className="min-h-0 flex-1"
      items={[
        { value: "logs", label: "Logs" },
        { value: "state", label: "State", count: stateCount },
        { value: "input", label: "Input" },
      ]}
    >
      <TabPanel value="logs" className="flex flex-col overflow-hidden">
        {(nodeRun.errorMessage || nodeRun.outputSummary) && (
          <p
            className={`shrink-0 border-b border-border-subtle px-4 py-2 text-small ${nodeRun.errorMessage ? "text-danger-text" : "text-fg-muted"}`}
          >
            {nodeRun.errorMessage ?? nodeRun.outputSummary}
          </p>
        )}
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
      </TabPanel>
      <TabPanel value="state" className="flex flex-col gap-5 p-4 lg:p-6">
        {stateCount === 0 ? (
          <EmptyState
            title="No recorded state"
            description="Steps, waits and questions the code records appear here."
          />
        ) : (
          <>
            <StateEntries title="ctx.step" entries={Object.entries(state.steps ?? {})} />
            <StateEntries title="ctx.waitUntil" entries={Object.entries(state.waits ?? {})} />
            <StateEntries title="ctx.ask" entries={Object.entries(state.asks ?? {})} />
          </>
        )}
      </TabPanel>
      <TabPanel value="input" className="p-4 lg:p-6">
        <Json value={nodeRun.inputContext} />
      </TabPanel>
    </Tabs>
  );
}

function HumanNode({ nodeRun }: { nodeRun: PipelineNodeRunRecord }) {
  const wait = nodeRun.humanWait;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        {wait && nodeRun.status === "waiting_human" ? (
          <Card className="p-4">
            <SectionLabel className="mb-2 px-0">
              {wait.kind === "input" ? "Question" : "Waiting for approval"}
            </SectionLabel>
            <p className="text-body whitespace-pre-wrap">
              {wait.kind === "input" ? wait.question : wait.summary}
            </p>
          </Card>
        ) : (
          <KeyValue
            items={[
              ["Finished", formatDateTime(nodeRun.finishedAt)],
              ["Decision", nodeRun.finalAction ?? "-"],
              ["Summary", nodeRun.outputSummary ?? "-"],
            ]}
          />
        )}
        <section className="flex flex-col gap-2">
          <SectionLabel>Input</SectionLabel>
          <Json value={nodeRun.inputContext} />
        </section>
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
  if (!nodeRun.sessionId) {
    return (
      <EmptyState
        className="flex-1"
        icon={nodeRun.status === "queued" ? <Clock /> : <Loader2 className="animate-spin" />}
        title={
          nodeRun.status === "queued"
            ? "Queued"
            : nodeRun.errorMessage
              ? "No agent session"
              : "Starting the agent…"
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
      ? "The node is not running."
      : "A past attempt, shown read-only.";
  return <ChatThread key={nodeRun.sessionId} sessionId={nodeRun.sessionId} readOnly={reason} />;
}

/** One attempt of a node: its agent conversation, its code's logs and state, or a person's step. */
export function NodePanel({
  detail,
  nodeRun,
}: {
  detail: PipelineRunDetail;
  nodeRun: PipelineNodeRunRecord;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <NodeHeader detail={detail} nodeRun={nodeRun} />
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
