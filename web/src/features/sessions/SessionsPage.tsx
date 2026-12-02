import { MessagesSquare, Plus, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import type { SessionRoute } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectDrawerButton } from "@/app/ProjectSwitcher";
import { Page, PageBody, PageHeader } from "@/layouts/Page";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { useCurrentProject } from "@/queries/projects";
import { useSessions } from "@/queries/sessions";
import { StatusDot } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { SectionLabel } from "@/ui/Card";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { ListGroup, ListRow } from "@/ui/ListRow";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { sessionStatus } from "@/ui/status";
import { RelativeTime } from "@/ui/Time";
import { NewSessionDialog } from "./NewSessionDialog";
import { SessionActions } from "./SessionActions";
import { type SessionGroup, sessionGroup, sessionMeta, sessionTitle } from "./sessionInfo";

const GROUPS: { value: SessionGroup; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
  { value: "closed", label: "Closed" },
];

function matches(session: SessionRoute, query: string): boolean {
  if (!query) return true;
  return [session.title, session.sessionId, session.runtime, session.model, session.externalChannel]
    .filter(Boolean)
    .some((value) => value!.toLowerCase().includes(query));
}

function SessionRows({ sessions, projectId }: { sessions: SessionRoute[]; projectId: string }) {
  return (
    <ListGroup>
      {sessions.map((session) => (
        <ListRow
          key={session.sessionId}
          to={paths.session(projectId, session.sessionId)}
          leading={<StatusDot look={sessionStatus(session.status)} />}
          title={sessionTitle(session)}
          meta={sessionMeta(session)}
          trailing={<RelativeTime at={session.lastActiveAt} />}
          actions={
            <div className="hover-reveal">
              <SessionActions session={session} />
            </div>
          }
        />
      ))}
    </ListGroup>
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
        title="Sessions"
        leading={<ProjectDrawerButton />}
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
      <PageBody width="full" className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <div className="relative lg:w-80">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-faint" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search sessions"
              aria-label="Search sessions"
              className="pl-9"
            />
          </div>
          {!isDesktop && (
            <SegmentedControl
              label="Session status"
              value={group}
              onValueChange={setGroup}
              items={GROUPS.map((g) => ({ ...g, count: byGroup(g.value).length }))}
            />
          )}
        </div>

        {isPending ? (
          <Loading />
        ) : (sessions ?? []).length === 0 ? (
          <EmptyState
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
          <div className="grid grid-cols-3 items-start gap-4">
            {GROUPS.map((g) => {
              const list = byGroup(g.value);
              return (
                <section key={g.value} className="flex min-w-0 flex-col gap-2">
                  <SectionLabel>
                    {g.label} · {list.length}
                  </SectionLabel>
                  {list.length > 0 ? (
                    <SessionRows sessions={list} projectId={project.projectId} />
                  ) : (
                    <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-small text-fg-faint">
                      None
                    </p>
                  )}
                </section>
              );
            })}
          </div>
        ) : byGroup(group).length > 0 ? (
          <SessionRows sessions={byGroup(group)} projectId={project.projectId} />
        ) : (
          <EmptyState title={search ? "No matching sessions" : "Nothing here"} />
        )}
      </PageBody>
      {creating && <NewSessionDialog project={project} onClose={() => setCreating(false)} />}
    </Page>
  );
}
