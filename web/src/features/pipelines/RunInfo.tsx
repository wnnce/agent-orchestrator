import { useState } from "react";
import type { PipelineRunDetail } from "@/api/types";
import { formatDateTime } from "@/lib/formatters";
import { SessionInspector } from "@/features/sessions/SessionInspector";
import { SectionLabel } from "@/ui/Card";
import { CopyButton } from "@/ui/CopyButton";
import { KeyValue } from "@/ui/KeyValue";
import { TabPanel, Tabs } from "@/ui/Tabs";

const WORKSPACE = { none: "None", active: "Active", cleaned: "Cleaned up" } as const;

function JsonBlock({ title, value }: { title: string; value: Record<string, unknown> }) {
  if (Object.keys(value).length === 0) return null;
  const text = JSON.stringify(value, null, 2);
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <SectionLabel>{title}</SectionLabel>
        <CopyButton text={text} />
      </div>
      <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-caption whitespace-pre-wrap text-fg-muted select-text">
        {text}
      </pre>
    </section>
  );
}

function RunDetails({ detail }: { detail: PipelineRunDetail }) {
  const { run } = detail;
  return (
    <div className="flex flex-col gap-5 p-4">
      <KeyValue
        items={[
          [
            "Run",
            <span key="id" className="font-mono text-small break-all">
              {run.runId}
            </span>,
          ],
          ["Version", `v${run.pipelineVersion}`],
          ["Started by", run.createdBy],
          ["Created", formatDateTime(run.createdAt)],
          ["Finished", formatDateTime(run.finishedAt)],
          ["External key", run.externalKey ?? "-"],
          [
            "Branch",
            run.branchName ? (
              <span key="b" className="font-mono">
                {run.branchName}
              </span>
            ) : (
              "-"
            ),
          ],
          ["Worktree", WORKSPACE[run.workspaceStatus]],
        ]}
      />
      <JsonBlock title="Entry data" value={run.data} />
      <JsonBlock title="Metadata" value={run.metadata} />
    </div>
  );
}

/** The run's details and, for an agent attempt, its session. */
export function RunInfo({
  detail,
  sessionId,
}: {
  detail: PipelineRunDetail;
  sessionId?: string | undefined;
}) {
  const [tab, setTab] = useState<"run" | "session">("run");
  if (!sessionId) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <RunDetails detail={detail} />
      </div>
    );
  }
  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      className="min-h-0 flex-1"
      items={[
        { value: "run", label: "Run" },
        { value: "session", label: "Session" },
      ]}
    >
      <TabPanel value="run">
        <RunDetails detail={detail} />
      </TabPanel>
      <TabPanel value="session" className="flex flex-col">
        <SessionInspector key={sessionId} sessionId={sessionId} />
      </TabPanel>
    </Tabs>
  );
}
