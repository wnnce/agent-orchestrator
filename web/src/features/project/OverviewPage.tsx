import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Cpu, FolderGit2, RefreshCw } from "lucide-react";
import { lazy, type ReactNode, Suspense, useState } from "react";
import type { ProjectMetricsRange, ProjectOverview, ProjectSummary } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectLead } from "@/app/ProjectSwitcher";
import { Page, PageBody, PageHeader } from "@/layouts/Page";
import { cn } from "@/lib/cn";
import { formatTokenCount } from "@/lib/formatters";
import { projectQueries, useCurrentProject, useReloadProject } from "@/queries/projects";
import { Badge, StatusDot } from "@/ui/Badge";
import { Card, SectionLabel } from "@/ui/Card";
import { CopyButton } from "@/ui/CopyButton";
import { DropdownMenu } from "@/ui/DropdownMenu";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { ListGroup, ListRow } from "@/ui/ListRow";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { EXECUTOR_LABEL, executionStatus, runStatus, sessionStatus } from "@/ui/status";
import { TabPanel, Tabs } from "@/ui/Tabs";
import { LiveCountdown, LiveDuration, RelativeTime } from "@/ui/Time";
import { buildMetricsView } from "./metricsModel";

const MetricsCharts = lazy(() => import("./MetricsCharts"));

type ConfigTab = "tools" | "skills" | "hooks" | "listeners";

function ProjectInfo({ project }: { project: ProjectSummary }) {
  const title = project.displayName || project.projectId;
  const showId = Boolean(project.displayName && project.displayName !== project.projectId);
  const runtimeParts = [
    project.runtime.type,
    project.runtime.model,
    project.runtime.reasoningEffort,
  ].filter(Boolean);

  return (
    <section className="flex flex-col gap-3 border-b border-border-subtle pb-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-heading font-semibold tracking-tight text-fg">{title}</h2>
          {showId && (
            <span className="bg-surface-muted rounded-xs border border-border-subtle px-1.5 py-0.5 font-mono text-micro text-fg-muted">
              {project.projectId}
            </span>
          )}
        </div>
        {project.summary && (
          <p className="max-w-3xl text-small leading-relaxed text-fg-muted">{project.summary}</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border-subtle bg-surface px-2.5 font-mono text-micro text-fg-muted">
          <Cpu className="size-3.5 shrink-0 text-fg-faint" />
          <span>{runtimeParts.join(" · ")}</span>
        </div>
        {project.repository && (
          <div className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-sm border border-border-subtle bg-surface pr-0.5 pl-2.5">
            <FolderGit2 className="size-3.5 shrink-0 text-fg-faint" />
            <span className="max-w-72 truncate font-mono text-micro text-fg-muted sm:max-w-96">
              {project.repository}
            </span>
            <CopyButton text={project.repository} label="Copy repository" />
          </div>
        )}
      </div>
    </section>
  );
}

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
    <Card padding="sm" className="flex flex-col gap-0.5">
      <span className="font-mono text-micro tracking-wider text-fg-muted uppercase">{label}</span>
      <span
        className={cn(
          "font-mono text-display font-semibold tabular-nums",
          tone === "warning"
            ? "text-warning-text"
            : tone === "danger"
              ? "text-danger-text"
              : "text-fg",
        )}
      >
        {value}
      </span>
      {hint && <span className="font-mono text-micro text-fg-faint">{hint}</span>}
    </Card>
  );
}

function Attention({ overview, projectId }: { overview: ProjectOverview; projectId: string }) {
  const { waitingHumanRuns, failedPipelineRuns, failedTaskExecutions } = overview.attention;
  const total = waitingHumanRuns.length + failedPipelineRuns.length + failedTaskExecutions.length;
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <SectionLabel className="px-0">Needs attention</SectionLabel>
        <Badge tone={total > 0 ? "warning" : "success"} className="font-mono">
          {total}
        </Badge>
      </div>
      {total === 0 ? (
        <Card padding="sm" className="flex items-center gap-2.5 text-small text-fg-muted">
          <CheckCircle2 className="size-4 shrink-0 text-success-text" />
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
              trailing={
                <RelativeTime at={run.updatedAt} className="font-mono text-micro text-fg-faint" />
              }
            />
          ))}
          {failedTaskExecutions.map((ex) => (
            <ListRow
              key={ex.executionId}
              to={paths.execution(projectId, ex.taskId, ex.executionId)}
              leading={<StatusDot look={executionStatus(ex.status)} />}
              title={ex.taskId}
              meta={ex.errorMessage ?? executionStatus(ex.status).label}
              trailing={
                <RelativeTime at={ex.startedAt} className="font-mono text-micro text-fg-faint" />
              }
            />
          ))}
        </ListGroup>
      )}
    </section>
  );
}

function Live({ overview, projectId }: { overview: ProjectOverview; projectId: string }) {
  const { activeSessions, activePipelineNodes, upcomingJobs } = overview.live;
  const total = activeSessions.length + activePipelineNodes.length + upcomingJobs.length;
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <SectionLabel className="px-0">Happening now</SectionLabel>
        <Badge tone={total > 0 ? "accent" : "neutral"} className="font-mono">
          {total}
        </Badge>
      </div>
      {total === 0 ? (
        <Card padding="sm" className="font-mono text-caption text-fg-faint">
          No active work right now.
        </Card>
      ) : (
        <ListGroup>
          {activePipelineNodes.map((node) => (
            <ListRow
              key={node.nodeRunId}
              to={paths.run(projectId, node.pipelineId, node.runId, node.nodeRunId)}
              leading={<StatusDot look={runStatus(node.status)} />}
              title={node.runTitle ?? node.runId}
              meta={`${node.nodeId} · ${EXECUTOR_LABEL[node.executorType]}`}
              trailing={
                <LiveDuration
                  startedAt={node.startedAt}
                  running
                  className="font-mono text-micro text-fg-faint"
                />
              }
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
              trailing={
                <RelativeTime
                  at={session.lastActiveAt}
                  className="font-mono text-micro text-fg-faint"
                />
              }
            />
          ))}
          {upcomingJobs.map((job) => (
            <ListRow
              key={job.jobId}
              to={paths.jobs(projectId)}
              leading={<StatusDot look={{ label: "Scheduled", tone: "warning" }} />}
              title={job.name}
              meta="Scheduled job"
              trailing={
                <LiveCountdown
                  targetAt={job.triggerAt}
                  unit="minutes"
                  className="font-mono text-micro text-fg-faint"
                />
              }
            />
          ))}
        </ListGroup>
      )}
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
        <SectionLabel>Usage & metrics</SectionLabel>
        <SegmentedControl
          label="Range"
          value={range}
          onValueChange={setRange}
          className="w-auto"
          items={[
            { value: "7d", label: "7d" },
            { value: "14d", label: "14d" },
            { value: "30d", label: "30d" },
          ]}
        />
      </div>
      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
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
              label="Pipeline runs"
              value={data.summary.pipelineTotal}
              hint={`${data.summary.pipelineFailed} failed`}
            />
          </div>
          <Suspense fallback={<Loading />}>
            <MetricsCharts view={buildMetricsView(data)} />
          </Suspense>
        </>
      )}
    </section>
  );
}

function Configuration({ project }: { project: ProjectSummary }) {
  const id = project.projectId;
  const [tab, setTab] = useState<ConfigTab>("tools");
  const skillsQuery = useQuery(projectQueries.skills(id));
  const toolsQuery = useQuery(projectQueries.tools(id));
  const hooksQuery = useQuery(projectQueries.hooks(id));
  const listenersQuery = useQuery(projectQueries.listeners(id));
  const skills = skillsQuery.data;
  const tools = toolsQuery.data;
  const hooks = hooksQuery.data;
  const listeners = listenersQuery.data;
  const panelClass = "h-72 flex-none p-3";

  return (
    <section className="flex flex-col gap-2.5">
      <SectionLabel>Configuration</SectionLabel>

      <Card padding="none" className="overflow-hidden">
        <Tabs<ConfigTab>
          value={tab}
          onValueChange={setTab}
          items={[
            { value: "tools", label: "Agent tools", count: tools?.length },
            { value: "skills", label: "Skills", count: skills?.length },
            { value: "hooks", label: "Hooks", count: hooks?.length },
            { value: "listeners", label: "Listeners", count: listeners?.length },
          ]}
        >
          <TabPanel value="tools" className={panelClass}>
            {toolsQuery.isPending ? (
              <Loading className="h-full" />
            ) : !tools || tools.length === 0 ? (
              <EmptyState title="No tools registered" className="h-full" />
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {tools.map((tool) => (
                  <div
                    key={tool.name}
                    className="flex flex-col gap-1 rounded-sm border border-border-subtle bg-canvas p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-small font-medium text-fg">
                        {tool.name}
                      </span>
                      <Badge tone={tool.source === "project" ? "accent" : "neutral"}>
                        {tool.overridesBuiltin ? "overrides" : tool.source}
                      </Badge>
                    </div>
                    <p className="line-clamp-2 text-caption text-fg-muted">{tool.description}</p>
                  </div>
                ))}
              </div>
            )}
          </TabPanel>

          <TabPanel value="skills" className={panelClass}>
            {skillsQuery.isPending ? (
              <Loading className="h-full" />
            ) : !skills || skills.length === 0 ? (
              <EmptyState title="No skills configured" className="h-full" />
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {skills.map((skill) => (
                  <div
                    key={skill.path ?? skill.name}
                    className="flex flex-col gap-1 rounded-sm border border-border-subtle bg-canvas p-3"
                  >
                    <span className="truncate font-mono text-small font-medium text-fg">
                      {skill.name}
                    </span>
                    {skill.description && (
                      <p className="line-clamp-2 text-caption text-fg-muted">{skill.description}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </TabPanel>

          <TabPanel value="hooks" className={panelClass}>
            {hooksQuery.isPending ? (
              <Loading className="h-full" />
            ) : !hooks || hooks.length === 0 ? (
              <EmptyState title="No HTTP hooks" className="h-full" />
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {hooks.map((hook) => {
                  const url = `${window.location.origin}${hook.path}`;
                  return (
                    <div
                      key={hook.id}
                      className="flex items-center justify-between gap-2 rounded-sm border border-border-subtle bg-canvas p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-small font-medium text-fg">{hook.name}</div>
                        <div className="truncate font-mono text-micro text-fg-muted">
                          {hook.path}
                        </div>
                      </div>
                      <CopyButton text={url} label="Copy hook URL" />
                    </div>
                  );
                })}
              </div>
            )}
          </TabPanel>

          <TabPanel value="listeners" className={panelClass}>
            {listenersQuery.isPending ? (
              <Loading className="h-full" />
            ) : !listeners || listeners.length === 0 ? (
              <EmptyState title="No listeners" className="h-full" />
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {listeners.map((listener) => (
                  <div
                    key={listener.id}
                    className="flex flex-col gap-1 rounded-sm border border-border-subtle bg-canvas p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-small font-medium text-fg">
                        {listener.name}
                      </span>
                      <span className="shrink-0 font-mono text-micro text-fg-faint tabular-nums">
                        {listener.stats.delivered} ok · {listener.stats.failed} err
                      </span>
                    </div>
                    <div className="truncate font-mono text-micro text-fg-muted">
                      {listener.on.join(", ")}
                    </div>
                    {listener.stats.lastError && (
                      <div className="truncate text-micro text-danger-text">
                        {listener.stats.lastError.message}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </TabPanel>
        </Tabs>
      </Card>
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
        leading={<ProjectLead />}
        title="Overview"
        actions={
          <DropdownMenu
            trigger={
              <IconButton
                size="sm"
                label="Reload project code"
                icon={<RefreshCw />}
                tooltip={false}
              />
            }
            items={(["pipelines", "tasks", "hooks", "listeners"] as const).map((kind) => ({
              label: `Reload ${kind}`,
              onSelect: () => reload.mutate(kind),
            }))}
          />
        }
      />
      <PageBody className="flex flex-col gap-5">
        <ProjectInfo project={project} />
        {!overview ? (
          <Loading />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat
                label="Needs you"
                value={overview.pipelines.waitingHuman}
                tone={overview.pipelines.waitingHuman > 0 ? "warning" : undefined}
                hint={`${overview.pipelines.failed} failed runs`}
              />
              <Stat
                label="Running"
                value={overview.pipelines.running + overview.pipelines.waiting}
                hint={`${overview.pipelines.total} runs total`}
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

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Attention overview={overview} projectId={project.projectId} />
              <Live overview={overview} projectId={project.projectId} />
            </div>
          </>
        )}
        <Metrics projectId={project.projectId} />
        <Configuration project={project} />
      </PageBody>
    </Page>
  );
}
