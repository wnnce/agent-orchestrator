import { Info, PanelRight } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { paths } from "@/app/paths";
import { NotFoundPage } from "@/app/RootPages";
import { Page, PageHeader } from "@/layouts/Page";
import { ResponsivePanel, usePanel } from "@/layouts/ResponsivePanel";
import { useI18n } from "@/lib/i18n";
import { readStored, writeStored } from "@/lib/storage";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { useSessionRunning } from "@/live/session";
import { useCurrentProject } from "@/queries/projects";
import { useSession } from "@/queries/sessions";
import { StatusBadge } from "@/ui/Badge";
import { IconButton } from "@/ui/IconButton";
import { sessionStatus } from "@/ui/status";
import { ChatThread } from "./ChatThread";
import { SessionActions } from "./SessionActions";
import { SessionInspector } from "./SessionInspector";
import { readOnlyReasonKey, sessionTitle } from "./sessionInfo";

const PANEL_KEY = "sessionPanel";

export function SessionPage() {
  const { t } = useI18n();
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
  const readOnlyKey = readOnlyReasonKey(session);

  return (
    <Page>
      <PageHeader
        back={paths.sessions(project.projectId)}
        title={session ? sessionTitle(session) : t("sessions.sessionLabel")}
        meta={
          session && (
            <>
              <StatusBadge look={sessionStatus(session.status, running)} />
              <span className="truncate font-mono text-micro text-fg-muted">
                {[session.runtime, session.model].filter(Boolean).join(" · ")}
              </span>
            </>
          )
        }
        actions={
          <>
            {isDesktop ? (
              <IconButton
                size="sm"
                label={desktopPanel ? t("sessions.hideDetails") : t("sessions.showDetails")}
                icon={<PanelRight />}
                onClick={() => {
                  writeStored(PANEL_KEY, !desktopPanel);
                  setDesktopPanel(!desktopPanel);
                }}
              />
            ) : (
              <IconButton
                label={t("common.details")}
                icon={<Info />}
                onClick={() => openPanel(true)}
              />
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
      <div className="flex min-h-0 flex-1">
        <ChatThread
          key={sessionId}
          sessionId={sessionId}
          readOnly={readOnlyKey ? t(readOnlyKey) : undefined}
        />
        <ResponsivePanel name="info" title={t("sessions.detailsTitle")} desktopOpen={desktopPanel}>
          <SessionInspector key={sessionId} sessionId={sessionId} />
        </ResponsivePanel>
      </div>
    </Page>
  );
}
