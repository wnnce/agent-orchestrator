import { ChevronDown, Info, ListTodo, PanelLeft, PanelRight, Play } from "lucide-react";
import { useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import type { ProjectSummary, TaskDefinition } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectLead } from "@/app/ProjectSwitcher";
import { Page, PageHeader } from "@/layouts/Page";
import { ResizablePane } from "@/layouts/ResizablePane";
import { ResponsivePanel, usePanel } from "@/layouts/ResponsivePanel";
import { useI18n } from "@/lib/i18n";
import { readStored, writeStored } from "@/lib/storage";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { useCurrentProject } from "@/queries/projects";
import { useRunTask, useTaskExecutions, useTasks } from "@/queries/tasks";
import { StatusDot } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { DropdownMenu } from "@/ui/DropdownMenu";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { ExecutionCanvas, ExecutionInfo } from "./ExecutionDetail";
import { taskType } from "./taskInfo";
import { TaskNav } from "./TaskNav";
import { TaskOverview } from "./TaskOverview";

const SIDEBAR_KEY = "taskSidebarOpen";
const INSPECTOR_KEY = "taskInspectorOpen";

function TaskPicker({
  tasks,
  current,
  projectId,
}: {
  tasks: TaskDefinition[];
  current: TaskDefinition;
  projectId: string;
}) {
  const navigate = useNavigate();
  if (tasks.length <= 1) {
    return <span className="truncate">{current.name}</span>;
  }
  return (
    <DropdownMenu
      align="start"
      trigger={
        <button
          type="button"
          title={current.description}
          className="flex max-w-full cursor-pointer items-center gap-1 rounded-sm outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
        >
          <span className="truncate">{current.name}</span>
          <ChevronDown className="size-3.5 shrink-0 text-fg-faint" />
        </button>
      }
      items={tasks.map((t) => ({
        label: t.name,
        icon: (
          <StatusDot
            look={
              t.enabled
                ? { labelKey: "tasks.enabled", tone: "success" }
                : { labelKey: "tasks.disabled", tone: "neutral" }
            }
          />
        ),
        onSelect: () => navigate(paths.task(projectId, t.taskId)),
      }))}
    />
  );
}

function TaskWorkspace({
  project,
  tasks,
  task,
  executionId,
}: {
  project: ProjectSummary;
  tasks: TaskDefinition[];
  task: TaskDefinition;
  executionId?: string | undefined;
}) {
  const { t } = useI18n();
  const isDesktop = useIsDesktop();
  const runTask = useRunTask(project.projectId);
  const [sidebarOpen, setSidebarOpen] = useState(() => readStored(SIDEBAR_KEY, true));
  const [inspectorOpen, setInspectorOpen] = useState(() => readStored(INSPECTOR_KEY, true));
  const [, openMobileInspector] = usePanel("taskExec");

  const allExecutions = useTaskExecutions(project.projectId, task.taskKey, "all");
  const execution = executionId
    ? allExecutions.data?.pages
        .flatMap((p) => p.executions)
        .find((e) => e.executionId === executionId)
    : undefined;

  const mobileBack =
    !isDesktop && executionId ? paths.task(project.projectId, task.taskId) : undefined;

  return (
    <>
      <PageHeader
        leading={mobileBack ? undefined : <ProjectLead />}
        back={mobileBack}
        title={
          mobileBack ? (
            task.name
          ) : (
            <TaskPicker tasks={tasks} current={task} projectId={project.projectId} />
          )
        }
        meta={
          isDesktop ? (
            <span className="truncate font-mono text-micro text-fg-muted">
              {taskType(task)} · {task.isScheduled ? task.cron : t("tasks.manualShort")}
            </span>
          ) : undefined
        }
        actions={
          <>
            {isDesktop && (
              <>
                <IconButton
                  size="sm"
                  label={sidebarOpen ? t("tasks.hideExecutions") : t("tasks.showExecutions")}
                  icon={<PanelLeft />}
                  onClick={() => {
                    writeStored(SIDEBAR_KEY, !sidebarOpen);
                    setSidebarOpen(!sidebarOpen);
                  }}
                />
                {execution && (
                  <IconButton
                    size="sm"
                    label={inspectorOpen ? t("sessions.hideDetails") : t("sessions.showDetails")}
                    icon={<PanelRight />}
                    onClick={() => {
                      writeStored(INSPECTOR_KEY, !inspectorOpen);
                      setInspectorOpen(!inspectorOpen);
                    }}
                  />
                )}
              </>
            )}
            {!isDesktop && execution && (
              <IconButton
                size="sm"
                label={t("tasks.executionDetails")}
                icon={<Info />}
                onClick={() => openMobileInspector(true)}
              />
            )}
            <Button
              variant="primary"
              size="sm"
              icon={<Play />}
              loading={runTask.isPending}
              onClick={() => runTask.mutate(task.taskId)}
            >
              {t("tasks.runNow")}
            </Button>
          </>
        }
      />

      <div className="flex min-h-0 flex-1">
        {isDesktop && (
          <ResizablePane
            side="left"
            storageKey="taskExecs:w"
            defaultWidth={264}
            minWidth={210}
            maxWidth={400}
            open={sidebarOpen}
            label={t("tasks.executions")}
          >
            <div className="min-h-0 flex-1 overflow-y-auto">
              <TaskNav
                projectId={project.projectId}
                task={task}
                selected={executionId}
                showOverviewLink
              />
            </div>
          </ResizablePane>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {executionId ? (
            execution ? (
              <ExecutionCanvas key={execution.executionId} execution={execution} task={task} />
            ) : allExecutions.isPending ? (
              <Loading className="flex-1" />
            ) : (
              <EmptyState
                className="flex-1"
                title={t("tasks.executionNotFoundTitle")}
                description={t("tasks.executionNotFoundDescription")}
              />
            )
          ) : isDesktop ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto w-full max-w-3xl px-4 py-5 lg:px-6">
                <TaskOverview task={task} project={project} />
              </div>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-5 pb-8">
                <TaskOverview task={task} project={project} />
                <div className="-mx-2 border-t border-border-subtle pt-4">
                  <TaskNav projectId={project.projectId} task={task} showOverviewLink={false} />
                </div>
              </div>
            </div>
          )}
        </div>

        {execution && (
          <ResponsivePanel
            name="taskExec"
            title={t("tasks.executionDetails")}
            desktopOpen={inspectorOpen}
          >
            <ExecutionInfo key={execution.executionId} execution={execution} />
          </ResponsivePanel>
        )}
      </div>
    </>
  );
}

export function TasksPage() {
  const { t } = useI18n();
  const project = useCurrentProject();
  const { taskId, executionId } = useParams<{ taskId?: string; executionId?: string }>();
  const { data: tasks, isPending } = useTasks(project.projectId);

  if (isPending || !tasks) {
    return (
      <Page>
        <PageHeader leading={<ProjectLead />} title={t("nav.tasks")} />
        <Loading className="flex-1" />
      </Page>
    );
  }

  if (tasks.length === 0) {
    return (
      <Page>
        <PageHeader leading={<ProjectLead />} title={t("nav.tasks")} />
        <EmptyState
          className="flex-1"
          icon={<ListTodo />}
          title={t("tasks.emptyTitle")}
          description={t("tasks.emptyDescription")}
        />
      </Page>
    );
  }

  const task = tasks.find((t) => t.taskId === taskId);
  if (!task) {
    return <Navigate to={paths.task(project.projectId, tasks[0]!.taskId)} replace />;
  }

  return (
    <Page>
      <TaskWorkspace
        key={task.taskId}
        project={project}
        tasks={tasks}
        task={task}
        executionId={executionId}
      />
    </Page>
  );
}
