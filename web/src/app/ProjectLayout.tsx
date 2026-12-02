import { useQuery } from "@tanstack/react-query";
import { FolderKanban, GitBranch, ListTodo, MessagesSquare, Timer } from "lucide-react";
import { m } from "motion/react";
import { useEffect } from "react";
import { NavLink, Outlet, useMatches, useParams } from "react-router";
import type { ProjectSummary } from "@/api/types";
import { cn } from "@/lib/cn";
import { transition } from "@/lib/motion";
import { writeStored } from "@/lib/storage";
import { useProjectEvents } from "@/live/projectEvents";
import { useLiveConnected } from "@/live/status";
import { projectQueries, useProjects } from "@/queries/projects";
import { Loading } from "@/ui/EmptyState";
import { Tooltip } from "@/ui/Tooltip";
import { type RouteHandle, type Tab, TAB_PATH } from "./paths";
import { ProjectMenu } from "./ProjectSwitcher";
import { LAST_PROJECT_KEY, NotFoundPage } from "./RootPages";
import { ThemeMenu } from "./ThemeMenu";

const TABS: { tab: Tab; label: string; icon: typeof GitBranch }[] = [
  { tab: "overview", label: "Overview", icon: FolderKanban },
  { tab: "pipelines", label: "Pipelines", icon: GitBranch },
  { tab: "sessions", label: "Sessions", icon: MessagesSquare },
  { tab: "tasks", label: "Tasks", icon: ListTodo },
  { tab: "jobs", label: "Jobs", icon: Timer },
];

function useRouteHandle(): RouteHandle | undefined {
  const matches = useMatches();
  for (let i = matches.length - 1; i >= 0; i--) {
    const handle = matches[i]?.handle as RouteHandle | undefined;
    if (handle?.tab) return handle;
  }
  return undefined;
}

/** How many runs wait for a person, shown on the Pipelines tab. */
function useWaitingCount(projectId: string): number {
  const { data } = useQuery(projectQueries.overview(projectId));
  return data?.pipelines.waitingHuman ?? 0;
}

function CountBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "flex h-4 min-w-4 items-center justify-center rounded-full bg-warning-solid px-1 text-caption leading-none font-semibold text-black tabular-nums",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

function Rail({ projectId, active }: { projectId: string; active?: Tab }) {
  const waiting = useWaitingCount(projectId);
  return (
    <nav
      aria-label="Sections"
      className="hidden w-16 shrink-0 flex-col items-center gap-1 border-r border-border-subtle bg-surface py-3 lg:flex"
    >
      <div className="mb-3 flex size-9 items-center justify-center rounded-lg bg-accent text-small font-bold text-on-accent">
        AO
      </div>
      {TABS.map(({ tab, label, icon: Icon }) => (
        <Tooltip key={tab} content={label} side="right">
          <NavLink
            to={TAB_PATH[tab](projectId)}
            aria-label={label}
            className={cn(
              "relative flex size-10 items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus",
              active === tab ? "text-fg" : "text-fg-muted hover:bg-surface-hover hover:text-fg",
            )}
          >
            {active === tab && (
              <m.span
                layoutId="rail-active"
                transition={transition.spring}
                className="absolute inset-0 rounded-md bg-muted"
              />
            )}
            <Icon className="relative size-5" />
            {tab === "pipelines" && (
              <CountBadge count={waiting} className="absolute -top-0.5 -right-0.5" />
            )}
          </NavLink>
        </Tooltip>
      ))}
    </nav>
  );
}

function TabBar({ projectId, active }: { projectId: string; active?: Tab }) {
  const waiting = useWaitingCount(projectId);
  return (
    <nav
      aria-label="Sections"
      className="flex shrink-0 border-t border-border-subtle bg-surface/95 pb-safe backdrop-blur-md lg:hidden"
    >
      {TABS.map(({ tab, label, icon: Icon }) => (
        <NavLink
          key={tab}
          to={TAB_PATH[tab](projectId)}
          className={cn(
            "relative flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-caption font-medium outline-none",
            active === tab ? "text-accent-text" : "text-fg-muted",
          )}
        >
          <span className="relative">
            <Icon className="size-6" />
            {tab === "pipelines" && (
              <CountBadge count={waiting} className="absolute -top-1 -right-2.5" />
            )}
          </span>
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

function LiveIndicator() {
  const connected = useLiveConnected();
  return (
    <span
      className="flex items-center gap-1.5 px-2 text-caption text-fg-muted"
      title={connected ? "Receiving live updates" : "Live updates paused; refreshing periodically"}
    >
      <span
        className={cn("size-1.5 rounded-full", connected ? "bg-success-solid" : "bg-neutral-solid")}
      />
      {connected ? "Live" : "Offline"}
    </span>
  );
}

function ProjectShell({ project }: { project: ProjectSummary }) {
  useProjectEvents(project.projectId);
  useEffect(() => writeStored(LAST_PROJECT_KEY, project.projectId), [project.projectId]);
  const handle = useRouteHandle();

  return (
    <div className="flex h-dvh overflow-hidden">
      <Rail projectId={project.projectId} active={handle?.tab} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="hidden h-12 shrink-0 items-center gap-2 border-b border-border-subtle bg-surface px-3 lg:flex">
          <ProjectMenu />
          <div className="flex-1" />
          <LiveIndicator />
          <ThemeMenu />
        </div>
        <main className="flex min-h-0 min-w-0 flex-1">
          <Outlet />
        </main>
        {handle?.depth === "root" && <TabBar projectId={project.projectId} active={handle.tab} />}
      </div>
    </div>
  );
}

/** The frame of every project page; renders once the project list has loaded. */
export function ProjectLayout() {
  const { projectId } = useParams<{ projectId: string }>();
  const { data: projects, isPending } = useProjects();
  if (isPending) return <Loading className="h-dvh" />;
  const project = projects?.find((p) => p.projectId === projectId);
  if (!project) return <NotFoundPage />;
  return <ProjectShell key={project.projectId} project={project} />;
}
