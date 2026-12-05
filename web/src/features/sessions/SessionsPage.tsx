import { Check, Cpu, Hash, Plus } from "lucide-react";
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
import { type MessageKey, useI18n } from "@/lib/i18n";
import { cardPresence, staggerTransition } from "@/lib/motion";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { useCurrentProject } from "@/queries/projects";
import { useSessions } from "@/queries/sessions";
import { Badge, StatusBadge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { cardVariants } from "@/ui/Card";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { SearchInput } from "@/ui/Input";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { sessionStatus } from "@/ui/status";
import { RelativeTime } from "@/ui/Time";
import { NewSessionDialog } from "./NewSessionDialog";
import { SessionActions } from "./SessionActions";
import { type SessionGroup, sessionGroup, sessionTitle } from "./sessionInfo";

const GROUPS: {
  value: SessionGroup;
  labelKey: MessageKey;
  emptyKey: MessageKey;
  dot: string;
}[] = [
  {
    value: "active",
    labelKey: "status.active",
    emptyKey: "sessions.emptyActive",
    dot: "bg-success-solid",
  },
  {
    value: "idle",
    labelKey: "status.idle",
    emptyKey: "sessions.emptyIdle",
    dot: "bg-accent-solid",
  },
  {
    value: "suspended",
    labelKey: "status.suspended",
    emptyKey: "sessions.emptySuspended",
    dot: "bg-warning-solid",
  },
  {
    value: "closed",
    labelKey: "status.closed",
    emptyKey: "sessions.emptyClosed",
    dot: "bg-neutral-solid",
  },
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
  const { t } = useI18n();
  const navigate = useNavigate();
  const { copied, copy } = useCopyFeedback(1200);
  const channel = session.externalChannel ?? session.source;
  const runtimeLabel = [session.runtime, session.model, session.reasoningEffort]
    .filter((v) => v && v !== "unknown")
    .join(" · ");

  const copyId = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (await copy(session.sessionId)) {
      toast.info(t("sessions.copiedId", { id: shortId(session.sessionId) }));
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
      className={cn(
        cardVariants({ interactive: true, padding: "none" }),
        "group relative flex flex-col gap-2.5 p-3.5",
      )}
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
          title={t("sessions.copyIdTooltip", { id: session.sessionId })}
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
  const { t } = useI18n();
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
        title={t("nav.sessions")}
        meta={<span className="font-mono text-micro tabular-nums">{visible.length}</span>}
        toolbar={
          <SearchInput
            value={query}
            onValueChange={setQuery}
            placeholder={t("sessions.filterPlaceholder")}
            aria-label={t("sessions.searchAria")}
            className="w-56"
          />
        }
        actions={
          isDesktop ? (
            <Button variant="primary" icon={<Plus />} onClick={() => setCreating(true)}>
              {t("common.new")}
            </Button>
          ) : (
            <IconButton
              label={t("sessions.newTitle")}
              icon={<Plus />}
              variant="primary"
              onClick={() => setCreating(true)}
            />
          )
        }
      />

      <PageSubbar>
        <SearchInput
          value={query}
          onValueChange={setQuery}
          placeholder={t("sessions.searchPlaceholder")}
          aria-label={t("sessions.searchAria")}
        />
        <SegmentedControl
          label={t("sessions.statusFilterAria")}
          value={group}
          onValueChange={setGroup}
          items={GROUPS.map((g) => ({
            value: g.value,
            label: t(g.labelKey),
            count: byGroup(g.value).length,
          }))}
        />
      </PageSubbar>

      {isPending ? (
        <Loading className="flex-1" />
      ) : isDesktop ? (
        <div className="grid min-h-0 flex-1 grid-cols-4 gap-4 overflow-hidden px-5 py-4">
          {GROUPS.map((g) => {
            const list = byGroup(g.value);
            return (
              <section key={g.value} className="flex min-h-0 min-w-0 flex-col">
                <div className="flex shrink-0 items-center justify-between gap-2 pb-3 select-none">
                  <div className="flex items-center gap-2">
                    <span className={cn("size-2 rounded-full", g.dot)} />
                    <h2 className="font-mono text-caption font-semibold tracking-wider text-fg uppercase">
                      {t(g.labelKey)}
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
                      {t(g.emptyKey)}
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
            <EmptyState title={search ? t("sessions.noMatching") : t("sessions.noneHere")} />
          )}
        </div>
      )}
      {creating && <NewSessionDialog project={project} onClose={() => setCreating(false)} />}
    </Page>
  );
}
