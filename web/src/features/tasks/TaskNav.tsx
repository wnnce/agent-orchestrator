import { FileText } from "lucide-react";
import { LayoutGroup } from "motion/react";
import { useId, useState } from "react";
import { Link } from "react-router";
import type { TaskDefinition } from "@/api/types";
import { paths } from "@/app/paths";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { useInView } from "@/lib/useInView";
import { type ExecutionFilter, useTaskExecutions } from "@/queries/tasks";
import { ActiveBar } from "@/ui/ActiveBar";
import { StatusDot } from "@/ui/Badge";
import { EmptyState, Loading, Spinner } from "@/ui/EmptyState";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { executionStatus } from "@/ui/status";
import { LiveDuration, RelativeTime } from "@/ui/Time";

/** Left-rail task navigation: Overview entry plus filterable execution history. */
export function TaskNav({
  projectId,
  task,
  selected,
  showOverviewLink,
}: {
  projectId: string;
  task: TaskDefinition;
  selected?: string | undefined;
  showOverviewLink: boolean;
}) {
  const { t } = useI18n();
  const groupId = useId();
  const [filter, setFilter] = useState<ExecutionFilter>("all");
  const executions = useTaskExecutions(projectId, task.taskKey, filter);
  const list = executions.data?.pages.flatMap((p) => p.executions) ?? [];
  const sentinel = useInView<HTMLDivElement>(
    () => void executions.fetchNextPage(),
    Boolean(executions.hasNextPage && !executions.isFetchingNextPage),
  );
  const overviewActive = showOverviewLink && !selected;

  return (
    <LayoutGroup id={groupId}>
      <nav aria-label={t("tasks.navAria")} className="flex flex-col gap-1 p-2 select-none">
        {showOverviewLink && (
          <Link
            to={paths.task(projectId, task.taskId)}
            aria-current={overviewActive ? "page" : undefined}
            className={cn(
              "relative flex w-full items-center gap-2 rounded-sm px-2.5 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus",
              overviewActive
                ? "bg-surface-elevated font-medium text-fg"
                : "text-fg-muted hover:bg-surface-hover hover:text-fg",
            )}
          >
            {overviewActive && <ActiveBar layoutId="task-nav-active" />}
            <FileText className="size-3.5 shrink-0" />
            <span className="flex-1 text-small">{t("nav.overview")}</span>
          </Link>
        )}

        <div className={cn("flex flex-col gap-2 px-1", showOverviewLink && "mt-2")}>
          <div className="flex items-center justify-between px-1">
            <span className="font-mono text-micro font-semibold tracking-wider text-fg-faint uppercase">
              {t("tasks.executions")}
            </span>
            {list.length > 0 && (
              <span className="font-mono text-micro text-fg-faint tabular-nums">{list.length}</span>
            )}
          </div>
          <SegmentedControl
            label={t("tasks.executionStatusAria")}
            value={filter}
            onValueChange={setFilter}
            items={[
              { value: "all", label: t("common.all") },
              { value: "success", label: t("tasks.filterOk") },
              { value: "failed", label: t("status.failed") },
            ]}
          />
        </div>

        {executions.isPending ? (
          <Loading className="py-8" />
        ) : list.length === 0 ? (
          <EmptyState title={t("tasks.noExecutions")} className="py-8" />
        ) : (
          <ul className="mt-1 flex flex-col gap-0.5">
            {list.map((ex) => {
              const active = ex.executionId === selected;
              const look = executionStatus(ex.status);
              return (
                <li key={ex.executionId}>
                  <Link
                    to={paths.execution(projectId, task.taskId, ex.executionId)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative flex items-start gap-2 rounded-sm px-2.5 py-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus",
                      active
                        ? "bg-surface-elevated text-fg"
                        : "text-fg-muted hover:bg-surface-hover hover:text-fg",
                    )}
                  >
                    {active && <ActiveBar layoutId="task-nav-active" />}
                    <StatusDot look={look} className="mt-1.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span
                          className={cn(
                            "truncate text-small",
                            active ? "font-medium text-fg" : "text-fg",
                          )}
                        >
                          <RelativeTime at={ex.startedAt ?? ex.createdAt} />
                        </span>
                        <LiveDuration
                          startedAt={ex.startedAt}
                          finishedAt={ex.finishedAt}
                          durationMs={ex.durationMs}
                          className="shrink-0 font-mono text-micro text-fg-faint tabular-nums"
                        />
                      </div>
                      {ex.errorMessage ? (
                        <p className="mt-0.5 truncate text-micro text-danger-text">
                          {ex.errorMessage}
                        </p>
                      ) : (
                        <p className="mt-0.5 truncate font-mono text-micro text-fg-faint">
                          {t(look.labelKey)}
                        </p>
                      )}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {executions.hasNextPage && (
          <div ref={sentinel} className="flex justify-center py-3">
            {executions.isFetchingNextPage && <Spinner />}
          </div>
        )}
      </nav>
    </LayoutGroup>
  );
}
