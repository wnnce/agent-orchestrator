import { Info, PanelRight } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { NotFoundPage } from "@/app/RootPages";
import { paths } from "@/app/paths";
import { Page, PageHeader } from "@/layouts/Page";
import { ResponsivePanel, usePanel } from "@/layouts/ResponsivePanel";
import { useSessionRunning } from "@/live/session";
import { readStored, writeStored } from "@/lib/storage";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { useCurrentProject } from "@/queries/projects";
import { useSession } from "@/queries/sessions";
import { StatusBadge } from "@/ui/Badge";
import { IconButton } from "@/ui/IconButton";
import { sessionStatus } from "@/ui/status";
import { ChatThread } from "./ChatThread";
import { SessionActions } from "./SessionActions";
import { SessionInspector } from "./SessionInspector";
import { readOnlyReason, sessionTitle } from "./sessionInfo";

const PANEL_KEY = "sessionPanel";

export function SessionPage() {
  const { sessionId = "" } = useParams<{ sessionId: string }>();
  const project = useCurrentProject();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const { data: detail, error } = useSession(sessionId);
  const running = useSessionRunning(sessionId);
  const [, openPanel] = usePanel("info");
  const [desktopPanel, setDesktopPanel] = useState(() => readStored(PANEL_KEY, true));

  if (error && !detail) return <NotFoundPage />;
  const session = detail?.session;

  return (
    <Page className="flex-row">
      <div className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          back={paths.sessions(project.projectId)}
          title={session ? sessionTitle(session) : "Session"}
          subtitle={
            session && (
              <span className="flex items-center gap-2">
                <StatusBadge look={sessionStatus(session.status, running)} />
                <span className="truncate">
                  {[session.runtime, session.model].filter(Boolean).join(" · ")}
                </span>
              </span>
            )
          }
          actions={
            <>
              {isDesktop ? (
                <IconButton
                  label={desktopPanel ? "Hide details" : "Show details"}
                  icon={<PanelRight />}
                  onClick={() => {
                    writeStored(PANEL_KEY, !desktopPanel);
                    setDesktopPanel(!desktopPanel);
                  }}
                />
              ) : (
                <IconButton label="Details" icon={<Info />} onClick={() => openPanel(true)} />
              )}
              {session && (
                <SessionActions
                  session={session}
                  onDeleted={() => navigate(paths.sessions(project.projectId))}
                />
              )}
            </>
          }
        />
        <ChatThread key={sessionId} sessionId={sessionId} readOnly={readOnlyReason(session)} />
      </div>
      <ResponsivePanel name="info" title="Session details" desktopOpen={desktopPanel}>
        <SessionInspector key={sessionId} sessionId={sessionId} />
      </ResponsivePanel>
    </Page>
  );
}
