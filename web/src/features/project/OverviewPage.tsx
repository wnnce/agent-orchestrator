import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ChevronRight, RefreshCw } from "lucide-react";
import { lazy, type ReactNode, Suspense, useState } from "react";
import type { ProjectMetricsRange, ProjectOverview, ProjectSummary } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectDrawerButton } from "@/app/ProjectSwitcher";
import { Page, PageBody, PageHeader } from "@/layouts/Page";
import { formatTokenCount } from "@/lib/formatters";
import { projectQueries, useCurrentProject, useReloadProject } from "@/queries/projects";
import { Badge, StatusDot } from "@/ui/Badge";
import { Card, SectionLabel } from "@/ui/Card";
import { CopyButton } from "@/ui/CopyButton";
import { DropdownMenu } from "@/ui/DropdownMenu";
import { Loading } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { ListGroup, ListRow } from "@/ui/ListRow";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { EXECUTOR_LABEL, executionStatus, runStatus, sessionStatus } from "@/ui/status";
import { LiveCountdown, LiveDuration, RelativeTime } from "@/ui/Time";

const MetricsCharts = lazy(() => import("./MetricsCharts"));

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "warning" | "danger";
}) {
  return (
    <Card className="flex flex-col gap-1 p-4">
      <span className="text-small text-fg-muted">{label}</span>
      <span
        className={`text-display font-semibold tabular-nums ${tone === "warning" ? "text-warning-text" : tone === "danger" ? "text-danger-text" : "text-fg"}`}
      >
        {value}
      </span>
      {hint && <span className="text-caption text-fg-faint">{hint}</span>}
    </Card>
  );
}

function Attention({ overview, projectId }: { overview: ProjectOverview; projectId: string }) {
  const { waitingHumanRuns, failedPipelineRuns, failedTaskExecutions } = overview.attention;
  const empty =
    waitingHumanRuns.length + failedPipelineRuns.length + failedTaskExecutions.length === 0;
  return (
    <section className="flex flex-col gap-2">
      <SectionLabel>Needs attention</SectionLabel>
      {empty ? (
        <Card className="flex items-center gap-3 p-4 text-body text-fg-muted">
          <CheckCircle2 className="size-5 text-success-text" />
          Nothing is waiting for you.
        </Card>
      ) : (
        <ListGroup>
          {[...waitingHumanRuns, ...failedPipelineRuns].map((run) => (
            <ListRow
              key={run.runId}
              to={paths.run(projectId, run.pipelineId, run.runId)}
              leading={<StatusDot look={runStatus(run.status)} />}
              title={run.title}
              meta={`${runStatus(run.status).label}${run.statusSummary ? ` · ${run.statusSummary}` : ""}`}
              trailing={<RelativeTime at={run.updatedAt} />}
            />
          ))}
          {failedTaskExecutions.map((ex) => (
            <ListRow
              key={ex.executionId}
              to={paths.execution(projectId, ex.taskId, ex.executionId)}
              leading={<StatusDot look={executionStatus(ex.status)} />}
              title={ex.taskId}
              meta={ex.errorMessage ?? executionStatus(ex.status).label}
              trailing={<RelativeTime at={ex.startedAt} />}
            />
          ))}
        </ListGroup>
      )}
    </section>
  );
}

function Live({ overview, projectId }: { overview: ProjectOverview; projectId: string }) {
  const { activeSessions, activePipelineNodes, upcomingJobs } = overview.live;
  if (activeSessions.length + activePipelineNodes.length + upcomingJobs.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <SectionLabel>Happening now</SectionLabel>
      <ListGroup>
        {activePipelineNodes.map((node) => (
          <ListRow
            key={node.nodeRunId}
            to={paths.run(projectId, node.pipelineId, node.runId, node.nodeRunId)}
            leading={<StatusDot look={runStatus(node.status)} />}
            title={node.runTitle ?? node.runId}
            meta={`${node.nodeId} · ${EXECUTOR_LABEL[node.executorType]}`}
            trailing={<LiveDuration startedAt={node.startedAt} running />}
          />
        ))}
        {activeSessions.map((session) => (
          <ListRow
            key={session.sessionId}
            to={paths.session(projectId, session.sessionId)}
            leading={<StatusDot look={sessionStatus(session.status)} />}
            title={session.title || session.sessionId}
            meta={[session.runtime, session.model, session.externalChannel ?? session.source]
              .filter(Boolean)
              .join(" · ")}
            trailing={<RelativeTime at={session.lastActiveAt} />}
          />
        ))}
        {upcomingJobs.map((job) => (
          <ListRow
            key={job.jobId}
            to={paths.jobs(projectId)}
            leading={<StatusDot look={{ label: "Scheduled", tone: "warning" }} />}
            title={job.name}
            meta="Scheduled job"
            trailing={<LiveCountdown targetAt={job.triggerAt} unit="minutes" />}
          />
        ))}
      </ListGroup>
    </section>
  );
}

function Metrics({ projectId }: { projectId: string }) {
  const [range, setRange] = useState<ProjectMetricsRange>("7d");
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { data } = useQuery(projectQueries.metrics(projectId, range, tz));
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel>Usage</SectionLabel>
        <SegmentedControl
          label="Range"
          value={range}
          onValueChange={setRange}
          className="w-auto"
          items={[
            { value: "7d", label: "7 days" },
            { value: "14d", label: "14 days" },
            { value: "30d", label: "30 days" },
          ]}
        />
      </div>
      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat
              label="Tokens"
              value={formatTokenCount(data.summary.totalTokens)}
              hint={`${data.summary.turnCount} turns`}
            />
            <Stat
              label="Cache hit"
              value={
                data.summary.cacheHitRate === null
                  ? "-"
                  : `${Math.round(data.summary.cacheHitRate)}%`
              }
            />
            <Stat
              label="Task success"
              value={
                data.summary.taskSuccessRate === null
                  ? "-"
                  : `${Math.round(data.summary.taskSuccessRate)}%`
              }
              hint={`${data.summary.taskTotal} executions`}
            />
            <Stat
              label="Runs"
              value={data.summary.pipelineTotal}
              hint={`${data.summary.pipelineFailed} failed`}
            />
          </div>
          <Suspense fallback={<Loading />}>
            <MetricsCharts metrics={data} />
          </Suspense>
        </>
      )}
    </section>
  );
}

function ConfigGroup({
  title,
  count,
  children,
}: {
  title: string;
  count: number | undefined;
  children: ReactNode;
}) {
  return (
    <details className="group rounded-lg border border-border-subtle bg-surface">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 [&::-webkit-details-marker]:hidden">
        <span className="flex-1 text-body font-medium">{title}</span>
        <Badge>{count ?? "…"}</Badge>
        <ChevronRight className="size-4 text-fg-faint transition-transform group-open:rotate-90" />
      </summary>
      <div className="border-t border-border-subtle">{children}</div>
    </details>
  );
}

function Configuration({ project }: { project: ProjectSummary }) {
  const id = project.projectId;
  const skills = useQuery(projectQueries.skills(id)).data;
  const tools = useQuery(projectQueries.tools(id)).data;
  const hooks = useQuery(projectQueries.hooks(id)).data;
  const listeners = useQuery(projectQueries.listeners(id)).data;
  const row = "flex flex-col gap-0.5 border-b border-border-subtle px-4 py-3 last:border-b-0";
  return (
    <section className="flex flex-col gap-2">
      <SectionLabel>Configuration</SectionLabel>
      {project.repository && (
        <Card className="flex items-center gap-2 py-2 pr-2 pl-4">
          <span className="text-small text-fg-muted">Repository</span>
          <span className="min-w-0 flex-1 truncate text-right font-mono text-small">
            {project.repository}
          </span>
          <CopyButton text={project.repository} label="Copy repository" />
        </Card>
      )}
      <ConfigGroup title="Agent tools" count={tools?.length}>
        {tools?.map((tool) => (
          <div key={tool.name} className={row}>
            <span className="flex items-center gap-2 font-mono text-small">
              {tool.name}
              <Badge tone={tool.source === "project" ? "accent" : "neutral"}>
                {tool.overridesBuiltin ? "overrides built-in" : tool.source}
              </Badge>
            </span>
            <span className="text-small text-fg-muted">{tool.description}</span>
          </div>
        ))}
      </ConfigGroup>
      <ConfigGroup title="Skills" count={skills?.length}>
        {skills?.map((skill) => (
          <div key={skill.path ?? skill.name} className={row}>
            <span className="font-mono text-small">{skill.name}</span>
            {skill.description && (
              <span className="text-small text-fg-muted">{skill.description}</span>
            )}
          </div>
        ))}
      </ConfigGroup>
      <ConfigGroup title="Hooks" count={hooks?.length}>
        {hooks?.map((hook) => {
          const url = `${window.location.origin}${hook.path}`;
          return (
            <div
              key={hook.id}
              className="flex items-center gap-2 border-b border-border-subtle py-2 pr-2 pl-4 last:border-b-0"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-medium">{hook.name}</span>
                <span className="truncate font-mono text-caption text-fg-muted">{hook.path}</span>
              </div>
              <CopyButton text={url} label="Copy hook URL" />
            </div>
          );
        })}
      </ConfigGroup>
      <ConfigGroup title="Listeners" count={listeners?.length}>
        {listeners?.map((listener) => (
          <div key={listener.id} className={row}>
            <span className="text-body font-medium">{listener.name}</span>
            <span className="truncate font-mono text-caption text-fg-muted">
              {listener.on.join(", ")}
            </span>
            <span className="text-caption text-fg-faint">
              {listener.stats.delivered} delivered · {listener.stats.failed} failed ·{" "}
              {listener.stats.dropped} dropped
              {listener.stats.lastError ? ` · last error: ${listener.stats.lastError.message}` : ""}
            </span>
          </div>
        ))}
      </ConfigGroup>
    </section>
  );
}

export function OverviewPage() {
  const project = useCurrentProject();
  const { data: overview } = useQuery(projectQueries.overview(project.projectId));
  const reload = useReloadProject(project.projectId);

  return (
    <Page>
      <PageHeader
        title={project.displayName || project.projectId}
        subtitle={project.summary}
        leading={<ProjectDrawerButton />}
        actions={
          <DropdownMenu
            trigger={
              <IconButton label="Reload project code" icon={<RefreshCw />} tooltip={false} />
            }
            items={(["pipelines", "tasks", "hooks", "listeners"] as const).map((kind) => ({
              label: `Reload ${kind}`,
              onSelect: () => reload.mutate(kind),
            }))}
          />
        }
      />
      <PageBody className="flex flex-col gap-6">
        {!overview ? (
          <Loading />
        ) : (
          <>
            <Attention overview={overview} projectId={project.projectId} />
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat
                label="Needs you"
                value={overview.pipelines.waitingHuman}
                tone={overview.pipelines.waitingHuman > 0 ? "warning" : undefined}
                hint={`${overview.pipelines.failed} failed runs`}
              />
              <Stat
                label="Running"
                value={overview.pipelines.running + overview.pipelines.waiting}
                hint={`${overview.pipelines.total} runs in all`}
              />
              <Stat
                label="Active sessions"
                value={overview.sessions.active}
                hint={`${overview.sessions.suspended} suspended`}
              />
              <Stat
                label="Pending jobs"
                value={overview.scheduledJobs.pending}
                hint={`${overview.tasks.enabled}/${overview.tasks.total} tasks on`}
              />
            </div>
            <Live overview={overview} projectId={project.projectId} />
          </>
        )}
        <Metrics projectId={project.projectId} />
        <Configuration project={project} />
      </PageBody>
    </Page>
  );
}
