import { ListTodo, Play, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useParams } from "react-router";
import type { ProjectSummary, TaskDefinition } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectDrawerButton } from "@/app/ProjectSwitcher";
import { ListDetailLayout } from "@/layouts/ListDetailLayout";
import { Page, PageHeader } from "@/layouts/Page";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { useInView } from "@/lib/useInView";
import { useCurrentProject } from "@/queries/projects";
import { type ExecutionFilter, useRunTask, useTaskExecutions, useTasks } from "@/queries/tasks";
import { Badge, StatusDot } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Card, SectionLabel } from "@/ui/Card";
import { CodeBlock } from "@/ui/CodeBlock";
import { EmptyState, Loading, Spinner } from "@/ui/EmptyState";
import { Input } from "@/ui/Input";
import { KeyValue } from "@/ui/KeyValue";
import { ListGroup, ListRow } from "@/ui/ListRow";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { executionStatus } from "@/ui/status";
import { LiveCountdown, LiveDuration, RelativeTime } from "@/ui/Time";
import { ExecutionDetail } from "./ExecutionDetail";
import { effectiveRuntime, taskType } from "./taskInfo";

function TaskList({
  tasks,
  projectId,
  selected,
}: {
  tasks: TaskDefinition[];
  projectId: string;
  selected?: string | undefined;
}) {
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim().toLowerCase());
  const shown = tasks.filter(
    (t) =>
      !search || [t.name, t.taskId, t.description].some((v) => v?.toLowerCase().includes(search)),
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="p-3 lg:pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-faint" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tasks"
            aria-label="Search tasks"
            className="pl-9"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
        {shown.length === 0 ? (
          <EmptyState title={tasks.length === 0 ? "No tasks" : "No matching tasks"} />
        ) : (
          <ListGroup>
            {shown.map((task) => (
              <ListRow
                key={task.taskId}
                to={paths.task(projectId, task.taskId)}
                active={task.taskId === selected}
                leading={
                  <StatusDot
                    look={
                      task.enabled
                        ? { label: "Enabled", tone: "success" }
                        : { label: "Disabled", tone: "neutral" }
                    }
                  />
                }
                title={task.name}
                meta={[taskType(task), task.isScheduled ? task.cron : "manual"].join(" · ")}
                trailing={
                  task.isScheduled && task.nextRun ? (
                    <LiveCountdown targetAt={task.nextRun} unit="minutes" />
                  ) : undefined
                }
              />
            ))}
          </ListGroup>
        )}
      </div>
    </div>
  );
}

function TaskInfo({ task, project }: { task: TaskDefinition; project: ProjectSummary }) {
  const runtime = effectiveRuntime(task, project);
  return (
    <div className="flex flex-col gap-4">
      {task.description && <p className="text-body text-fg-muted">{task.description}</p>}
      <Card className="p-4">
        <KeyValue
          items={[
            ["Type", <Badge key="t">{taskType(task)}</Badge>],
            ["Status", task.enabled ? "Enabled" : "Disabled"],
            [
              "Schedule",
              task.isScheduled ? (
                <span key="c" className="font-mono">
                  {task.cron}
                </span>
              ) : (
                "Manual only"
              ),
            ],
            ["Time zone", task.timezone ?? "-"],
            [
              "Next run",
              task.nextRun ? <LiveCountdown key="n" targetAt={task.nextRun} unit="minutes" /> : "-",
            ],
            ...(taskType(task) === "agent"
              ? ([["Runtime", `${runtime.label}${runtime.overridden ? " (task)" : ""}`]] as [
                  string,
                  string,
                ][])
              : []),
            ["Timeout", task.timeoutMs ? `${Math.round(task.timeoutMs / 1000)}s` : "-"],
            [
              "File",
              <span key="f" className="font-mono text-small break-all">
                {task.filePath}
              </span>,
            ],
          ]}
        />
      </Card>
      {task.promptTemplate && (
        <section className="flex flex-col gap-2">
          <SectionLabel>Prompt</SectionLabel>
          <CodeBlock
            code={task.promptTemplate}
            language={task.sourceFormat === "typescript" ? "ts" : "md"}
            className="my-0"
          />
        </section>
      )}
    </div>
  );
}

function Executions({
  projectId,
  task,
  selected,
}: {
  projectId: string;
  task: TaskDefinition;
  selected?: string | undefined;
}) {
  const [filter, setFilter] = useState<ExecutionFilter>("all");
  const executions = useTaskExecutions(projectId, task.taskKey, filter);
  const list = executions.data?.pages.flatMap((p) => p.executions) ?? [];
  const sentinel = useInView<HTMLDivElement>(
    () => void executions.fetchNextPage(),
    Boolean(executions.hasNextPage && !executions.isFetchingNextPage),
  );
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel>Executions</SectionLabel>
        <SegmentedControl
          label="Execution status"
          value={filter}
          onValueChange={setFilter}
          className="w-auto"
          items={[
            { value: "all", label: "All" },
            { value: "success", label: "Succeeded" },
            { value: "failed", label: "Failed" },
          ]}
        />
      </div>
      {executions.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState title="No executions" />
      ) : (
        <ListGroup>
          {list.map((ex) => (
            <ListRow
              key={ex.executionId}
              to={paths.execution(projectId, task.taskId, ex.executionId)}
              active={ex.executionId === selected}
              leading={<StatusDot look={executionStatus(ex.status)} />}
              title={<RelativeTime at={ex.startedAt ?? ex.createdAt} />}
              meta={ex.errorMessage ?? executionStatus(ex.status).label}
              trailing={
                <LiveDuration
                  startedAt={ex.startedAt}
                  finishedAt={ex.finishedAt}
                  durationMs={ex.durationMs}
                />
              }
            />
          ))}
        </ListGroup>
      )}
      {executions.hasNextPage && (
        <div ref={sentinel} className="flex justify-center py-3">
          {executions.isFetchingNextPage && <Spinner />}
        </div>
      )}
    </section>
  );
}

function ExecutionView({
  projectId,
  task,
  executionId,
}: {
  projectId: string;
  task: TaskDefinition;
  executionId: string;
}) {
  const executions = useTaskExecutions(projectId, task.taskKey, "all");
  const execution = executions.data?.pages
    .flatMap((p) => p.executions)
    .find((e) => e.executionId === executionId);
  if (!execution) {
    return executions.isPending ? (
      <Loading className="flex-1" />
    ) : (
      <EmptyState
        className="flex-1"
        title="Execution not found"
        description="It is not among this task's recent executions."
      />
    );
  }
  return <ExecutionDetail key={executionId} execution={execution} task={task} />;
}

function TaskDetail({
  project,
  task,
  executionId,
}: {
  project: ProjectSummary;
  task: TaskDefinition;
  executionId?: string | undefined;
}) {
  const isDesktop = useIsDesktop();
  const runTask = useRunTask(project.projectId);
  const run = (
    <Button
      variant="primary"
      icon={<Play />}
      size={isDesktop ? "md" : "sm"}
      loading={runTask.isPending}
      onClick={() => runTask.mutate(task.taskId)}
    >
      Run now
    </Button>
  );
  const header = (
    <PageHeader
      back={
        executionId && !isDesktop
          ? paths.task(project.projectId, task.taskId)
          : isDesktop
            ? undefined
            : paths.tasks(project.projectId)
      }
      title={task.name}
      subtitle={task.taskId}
      actions={run}
    />
  );

  if (isDesktop) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {header}
        <div className="flex min-h-0 flex-1">
          <div className="w-80 shrink-0 overflow-y-auto border-r border-border-subtle p-3 xl:w-96">
            <Executions projectId={project.projectId} task={task} selected={executionId} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            {executionId ? (
              <ExecutionView projectId={project.projectId} task={task} executionId={executionId} />
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto p-6">
                <div className="mx-auto max-w-3xl">
                  <TaskInfo task={task} project={project} />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header}
      {executionId ? (
        <ExecutionView projectId={project.projectId} task={task} executionId={executionId} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex flex-col gap-6 p-4 pb-8">
            <TaskInfo task={task} project={project} />
            <Executions projectId={project.projectId} task={task} />
          </div>
        </div>
      )}
    </div>
  );
}

export function TasksPage() {
  const project = useCurrentProject();
  const { taskId, executionId } = useParams<{ taskId?: string; executionId?: string }>();
  const { data: tasks, isPending } = useTasks(project.projectId);
  const task = tasks?.find((t) => t.taskId === taskId);

  return (
    <Page>
      <ListDetailLayout
        showDetail={Boolean(taskId)}
        list={
          <>
            <PageHeader title="Tasks" leading={<ProjectDrawerButton />} className="lg:hidden" />
            <div className="hidden h-14 shrink-0 items-center border-b border-border-subtle px-4 text-title font-semibold lg:flex">
              Tasks
            </div>
            {isPending ? (
              <Loading />
            ) : (
              <TaskList tasks={tasks ?? []} projectId={project.projectId} selected={taskId} />
            )}
          </>
        }
        detail={
          task ? (
            <TaskDetail key={task.taskId} project={project} task={task} executionId={executionId} />
          ) : isPending ? (
            <Loading className="flex-1" />
          ) : (
            <EmptyState
              className="flex-1"
              icon={<ListTodo />}
              title={taskId ? "Task not found" : "Select a task"}
              description={taskId ? undefined : "Its schedule, prompt and executions show here."}
            />
          )
        }
      />
    </Page>
  );
}
