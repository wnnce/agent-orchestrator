import { Check, Cpu, Hash, MessagesSquare, Plus, Search } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useDeferredValue, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import type { SessionRoute } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectLead } from "@/app/ProjectSwitcher";
import { Page, PageHeader, PageSubbar } from "@/layouts/Page";
import { useCopyFeedback } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { shortId } from "@/lib/formatters";
import { cardPresence, staggerTransition } from "@/lib/motion";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { useCurrentProject } from "@/queries/projects";
import { useSessions } from "@/queries/sessions";
import { Badge, StatusBadge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { sessionStatus } from "@/ui/status";
import { RelativeTime } from "@/ui/Time";
import { NewSessionDialog } from "./NewSessionDialog";
import { SessionActions } from "./SessionActions";
import { type SessionGroup, sessionGroup, sessionTitle } from "./sessionInfo";

const GROUPS: { value: SessionGroup; label: string; dot: string }[] = [
  { value: "active", label: "Active", dot: "bg-accent-solid" },
  { value: "suspended", label: "Suspended", dot: "bg-warning-solid" },
  { value: "closed", label: "Closed", dot: "bg-neutral-solid" },
];

function matches(session: SessionRoute, query: string): boolean {
  if (!query) return true;
  return [
    session.title,
    session.sessionId,
    session.runtime,
    session.model,
    session.reasoningEffort,
    session.externalChannel,
    session.source,
  ]
    .filter(Boolean)
    .some((value) => value!.toLowerCase().includes(query));
}

function SessionCard({
  session,
  projectId,
  index,
}: {
  session: SessionRoute;
  projectId: string;
  index: number;
}) {
  const navigate = useNavigate();
  const { copied, copy } = useCopyFeedback(1200);
  const channel = session.externalChannel ?? session.source;
  const runtimeLabel = [session.runtime, session.model, session.reasoningEffort]
    .filter((v) => v && v !== "unknown")
    .join(" · ");

  const copyId = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (await copy(session.sessionId)) {
      toast.info(`Copied ${shortId(session.sessionId)}`);
    }
  };

  return (
    <m.div
      layout="position"
      {...cardPresence}
      transition={staggerTransition(index)}
      onClick={() => navigate(paths.session(projectId, session.sessionId))}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          navigate(paths.session(projectId, session.sessionId));
        }
      }}
      role="link"
      tabIndex={0}
      className="group relative flex cursor-pointer flex-col gap-2.5 rounded-md border border-border-subtle bg-surface p-3.5 transition-colors duration-150 outline-none hover:border-border-strong hover:bg-surface-elevated focus-visible:ring-2 focus-visible:ring-focus"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="line-clamp-2 min-w-0 flex-1 text-body font-semibold text-fg">
          {sessionTitle(session)}
        </h3>
        <div
          className="-mt-1 -mr-1 shrink-0 hover-reveal"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <SessionActions session={session} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={copyId}
          title={`Copy session ID: ${session.sessionId}`}
          className="inline-flex cursor-pointer items-center gap-1 rounded-xs border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-micro text-fg-muted transition-colors hover:border-border-strong hover:text-fg"
        >
          {copied ? (
            <Check className="size-2.5 text-success-text" />
          ) : (
            <Hash className="size-2.5 text-fg-faint" />
          )}
          <span>{shortId(session.sessionId)}</span>
        </button>

        {channel && (
          <Badge tone="neutral" className="font-mono uppercase">
            {channel}
          </Badge>
        )}

        {runtimeLabel && (
          <span
            title={runtimeLabel}
            className="inline-flex max-w-full items-center gap-1 truncate rounded-xs border border-border-subtle bg-canvas px-1.5 py-0.5 font-mono text-micro text-fg-muted"
          >
            <Cpu className="size-2.5 shrink-0 text-fg-faint" />
            <span className="truncate">{runtimeLabel}</span>
          </span>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-2">
        <StatusBadge look={sessionStatus(session.status)} />
        <RelativeTime
          at={session.lastActiveAt}
          className="font-mono text-micro text-fg-faint tabular-nums"
        />
      </div>
    </m.div>
  );
}

export function SessionsPage() {
  const project = useCurrentProject();
  const isDesktop = useIsDesktop();
  const { data: sessions, isPending } = useSessions(project.projectId);
  const [group, setGroup] = useState<SessionGroup>("active");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const search = useDeferredValue(query.trim().toLowerCase());

  const visible = (sessions ?? [])
    .filter((s) => s.source !== "task" && matches(s, search))
    .sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));
  const byGroup = (g: SessionGroup) => visible.filter((s) => sessionGroup(s.status) === g);

  return (
    <Page>
      <PageHeader
        leading={<ProjectLead />}
        title="Sessions"
        meta={<span className="font-mono text-micro tabular-nums">{visible.length}</span>}
        toolbar={
          <div className="relative w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-faint" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter sessions..."
              aria-label="Search sessions"
              className="pl-8"
            />
          </div>
        }
        actions={
          isDesktop ? (
            <Button variant="primary" icon={<Plus />} onClick={() => setCreating(true)}>
              New session
            </Button>
          ) : (
            <IconButton
              label="New session"
              icon={<Plus />}
              variant="primary"
              onClick={() => setCreating(true)}
            />
          )
        }
      />

      <PageSubbar>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-fg-faint" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search sessions..."
            aria-label="Search sessions"
            className="pl-8.5"
          />
        </div>
        <SegmentedControl
          label="Session status"
          value={group}
          onValueChange={setGroup}
          items={GROUPS.map((g) => ({ ...g, count: byGroup(g.value).length }))}
        />
      </PageSubbar>

      {isPending ? (
        <Loading className="flex-1" />
      ) : (sessions ?? []).length === 0 ? (
        <EmptyState
          className="flex-1"
          icon={<MessagesSquare />}
          title="No sessions yet"
          description="Start one here, or message the agent from a chat channel."
          action={
            <Button variant="primary" icon={<Plus />} onClick={() => setCreating(true)}>
              New session
            </Button>
          }
        />
      ) : isDesktop ? (
        <div className="grid min-h-0 flex-1 grid-cols-3 gap-5 overflow-hidden px-5 py-4">
          {GROUPS.map((g) => {
            const list = byGroup(g.value);
            return (
              <section key={g.value} className="flex min-h-0 min-w-0 flex-col">
                <div className="flex shrink-0 items-center justify-between gap-2 pb-3 select-none">
                  <div className="flex items-center gap-2">
                    <span className={cn("size-2 rounded-full", g.dot)} />
                    <h2 className="font-mono text-caption font-semibold tracking-wider text-fg uppercase">
                      {g.label}
                    </h2>
                  </div>
                  <span className="rounded-full border border-border-subtle bg-surface px-2 py-0.5 font-mono text-micro text-fg-muted tabular-nums">
                    {list.length}
                  </span>
                </div>
                <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1 pb-4">
                  {list.length > 0 ? (
                    <AnimatePresence initial={false}>
                      {list.map((session, index) => (
                        <SessionCard
                          key={session.sessionId}
                          session={session}
                          projectId={project.projectId}
                          index={index}
                        />
                      ))}
                    </AnimatePresence>
                  ) : (
                    <div className="rounded-md border border-dashed border-border-subtle px-4 py-8 text-center font-mono text-caption text-fg-faint">
                      No {g.label.toLowerCase()} sessions
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3 pb-8">
          {byGroup(group).length > 0 ? (
            <div className="flex flex-col gap-2.5">
              <AnimatePresence initial={false}>
                {byGroup(group).map((session, index) => (
                  <SessionCard
                    key={session.sessionId}
                    session={session}
                    projectId={project.projectId}
                    index={index}
                  />
                ))}
              </AnimatePresence>
            </div>
          ) : (
            <EmptyState title={search ? "No matching sessions" : "No sessions here"} />
          )}
        </div>
      )}
      {creating && <NewSessionDialog project={project} onClose={() => setCreating(false)} />}
    </Page>
  );
}
