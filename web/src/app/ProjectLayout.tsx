import { useQuery } from "@tanstack/react-query";
import { Brain, FolderKanban, GitBranch, ListTodo, MessagesSquare, Timer } from "lucide-react";
import { LayoutGroup, m } from "motion/react";
import { useEffect } from "react";
import { Link, NavLink, Outlet, useMatches, useParams } from "react-router";
import type { ProjectSummary } from "@/api/types";
import { cn } from "@/lib/cn";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { transition } from "@/lib/motion";
import { writeStored } from "@/lib/storage";
import { useProjectEvents } from "@/live/projectEvents";
import { useLiveConnected } from "@/live/status";
import { projectQueries, useProjects } from "@/queries/projects";
import { Loading } from "@/ui/EmptyState";
import { Tooltip } from "@/ui/Tooltip";
import { type RouteHandle, type Tab, TAB_PATH } from "./paths";
import { LAST_PROJECT_KEY, NotFoundPage } from "./RootPages";
import { SettingsButton } from "./SettingsDialog";

const TABS: { tab: Tab; labelKey: MessageKey; icon: typeof GitBranch }[] = [
  { tab: "overview", labelKey: "nav.overview", icon: FolderKanban },
  { tab: "pipelines", labelKey: "nav.pipelines", icon: GitBranch },
  { tab: "sessions", labelKey: "nav.sessions", icon: MessagesSquare },
  { tab: "tasks", labelKey: "nav.tasks", icon: ListTodo },
  { tab: "jobs", labelKey: "nav.jobs", icon: Timer },
  { tab: "memory", labelKey: "nav.memory", icon: Brain },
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
        "flex h-4 min-w-4 items-center justify-center rounded-full bg-warning-solid px-1 font-mono text-micro leading-none font-semibold text-black tabular-nums",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

function LiveDot() {
  const { t } = useI18n();
  const connected = useLiveConnected();
  const label = connected ? t("nav.liveConnected") : t("nav.livePaused");
  return (
    <Tooltip content={label} side="right">
      <span
        role="img"
        aria-label={label}
        className="flex size-8 items-center justify-center rounded-sm"
      >
        <span
          className={cn(
            "relative inline-flex size-2 rounded-full",
            connected ? "bg-success-solid" : "bg-neutral-solid",
          )}
        >
          {connected && (
            <span className="absolute inset-0 animate-ping rounded-full bg-success-solid opacity-40" />
          )}
        </span>
      </span>
    </Tooltip>
  );
}

/**
 * Full-height 48px desktop rail: Logo at top (aligned with each page's 48px header), primary
 * navigation in the middle, connection status and local settings anchored at the bottom.
 */
function Rail({ projectId, active }: { projectId: string; active?: Tab }) {
  const { t } = useI18n();
  const waiting = useWaitingCount(projectId);
  return (
    <aside className="hidden w-12 shrink-0 flex-col border-r border-border-subtle bg-canvas select-none lg:flex">
      <div className="flex h-12 shrink-0 items-center justify-center border-b border-border-subtle">
        <Tooltip content="Agent Orchestrator" /* i18n-ignore */ side="right">
          <Link
            to={TAB_PATH.overview(projectId)}
            aria-label={t("nav.homeLabel")}
            className="flex size-8 items-center justify-center rounded-sm text-fg transition-opacity outline-none hover:opacity-75 focus-visible:ring-2 focus-visible:ring-focus"
          >
            <svg
              aria-hidden
              className="size-4 fill-current"
              viewBox="0 0 76 65"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path d="M37.5274 0L75.0548 65H0L37.5274 0Z" />
            </svg>
          </Link>
        </Tooltip>
      </div>

      <nav aria-label={t("nav.sections")} className="flex flex-1 flex-col items-center gap-1 py-2">
        <LayoutGroup id="desktop-rail">
          {TABS.map(({ tab, labelKey, icon: Icon }) => {
            const label = t(labelKey);
            const isActive = active === tab;
            return (
              <Tooltip key={tab} content={label} side="right">
                <NavLink
                  to={TAB_PATH[tab](projectId)}
                  aria-label={label}
                  className={cn(
                    "relative flex size-9 items-center justify-center rounded-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus active:scale-95",
                    isActive
                      ? "bg-surface-elevated text-fg"
                      : "text-fg-muted hover:bg-surface-hover hover:text-fg",
                  )}
                >
                  {isActive && (
                    <m.span
                      layoutId="rail-active"
                      transition={transition.spring}
                      className="absolute top-1.5 bottom-1.5 -left-1.5 w-0.5 rounded-r bg-fg"
                    />
                  )}
                  <Icon className="relative size-4" />
                  {tab === "pipelines" && (
                    <CountBadge count={waiting} className="absolute -top-0.5 -right-0.5" />
                  )}
                </NavLink>
              </Tooltip>
            );
          })}
        </LayoutGroup>
      </nav>

      <div className="flex shrink-0 flex-col items-center gap-1 border-t border-border-subtle py-2">
        <LiveDot />
        <SettingsButton side="right" />
      </div>
    </aside>
  );
}

/** Monochrome crisp bottom tab bar on phones for root views. */
function TabBar({ projectId, active }: { projectId: string; active?: Tab }) {
  const { t } = useI18n();
  const waiting = useWaitingCount(projectId);
  return (
    <nav
      aria-label={t("nav.sections")}
      className="flex shrink-0 border-t border-border-subtle bg-canvas/95 pb-safe backdrop-blur-md lg:hidden"
    >
      <LayoutGroup id="mobile-tabbar">
        {TABS.map(({ tab, labelKey, icon: Icon }) => {
          const label = t(labelKey);
          const isActive = active === tab;
          return (
            <NavLink
              key={tab}
              to={TAB_PATH[tab](projectId)}
              className={cn(
                "relative flex h-13 flex-1 flex-col items-center justify-center gap-0.5 text-micro font-medium transition-colors outline-none",
                isActive ? "text-fg" : "text-fg-faint hover:text-fg-muted",
              )}
            >
              {isActive && (
                <m.span
                  layoutId="tabbar-active"
                  transition={transition.spring}
                  className="absolute inset-x-4 top-0 h-0.5 rounded-b bg-fg"
                />
              )}
              <span className="relative">
                <Icon className="size-5" />
                {tab === "pipelines" && (
                  <CountBadge count={waiting} className="absolute -top-1 -right-2.5" />
                )}
              </span>
              {label}
            </NavLink>
          );
        })}
      </LayoutGroup>
    </nav>
  );
}

function ProjectShell({ project }: { project: ProjectSummary }) {
  useProjectEvents(project.projectId);
  useEffect(() => writeStored(LAST_PROJECT_KEY, project.projectId), [project.projectId]);
  const handle = useRouteHandle();

  return (
    <div className="flex h-dvh overflow-hidden bg-canvas">
      <Rail projectId={project.projectId} active={handle?.tab} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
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
