import { CircleStop, Info, MoreHorizontal, PanelLeft, PanelRight, XOctagon } from "lucide-react";
import { useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { paths } from "@/app/paths";
import { NotFoundPage } from "@/app/RootPages";
import { Page, PageHeader } from "@/layouts/Page";
import { ResizablePane } from "@/layouts/ResizablePane";
import { ResponsivePanel, usePanel } from "@/layouts/ResponsivePanel";
import { useI18n } from "@/lib/i18n";
import { readStored, writeStored } from "@/lib/storage";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { usePipelineRun, useRunActions } from "@/queries/pipelines";
import { useCurrentProject } from "@/queries/projects";
import { StatusBadge } from "@/ui/Badge";
import { DropdownMenu, type MenuItem } from "@/ui/DropdownMenu";
import { Loading } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { runStatus } from "@/ui/status";
import { HumanWaitBar } from "./HumanWaitBar";
import { NodePanel } from "./NodePanel";
import { RunActionDialog, type RunActionKind } from "./RunActionDialog";
import { RunInfo } from "./RunInfo";
import {
  humanWaitOf,
  isViewingActiveHumanNode,
  isViewingActiveNode,
  runPermissions,
  selectView,
} from "./runModel";
import { RunOverview } from "./RunOverview";
import { StageDrawerBar, StageList } from "./StageNav";

const PANEL_KEY = "runPanel";
const STAGES_KEY = "runStagesOpen";

export function RunPage() {
  const { t } = useI18n();
  const { pipelineId = "", runId = "" } = useParams<{ pipelineId: string; runId: string }>();
  const project = useCurrentProject();
  const isDesktop = useIsDesktop();
  const { data: detail, error } = usePipelineRun(runId);
  const { data: actions = [] } = useRunActions(runId);
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<RunActionKind | null>(null);
  const [, openPanel] = usePanel("run");
  const [desktopPanel, setDesktopPanel] = useState(() => readStored(PANEL_KEY, true));
  const [stagesOpen, setStagesOpen] = useState(() => readStored(STAGES_KEY, true));

  if (!detail) return error ? <NotFoundPage /> : <Loading className="flex-1" />;

  const { run } = detail;
  const view = selectView(detail, params.get("node"));
  const can = runPermissions(detail);
  const viewingActive = isViewingActiveNode(detail, view);
  const showWaitBar = !isViewingActiveHumanNode(detail, view);
  const select = (target: string) => {
    const next = new URLSearchParams(params);
    next.set("node", target);
    setParams(next, { replace: true });
  };

  const overflowMenu: MenuItem[] = [
    ...(can.finish
      ? [
          {
            label: t("pipelines.finishEarly"),
            icon: <CircleStop />,
            onSelect: () => setDialog("finish"),
          },
        ]
      : []),
    ...(can.cancel
      ? [
          {
            label: t("pipelines.cancelRun"),
            icon: <XOctagon />,
            danger: true,
            onSelect: () => setDialog("cancel"),
          },
        ]
      : []),
  ];

  const selectedNodeRun = view.kind === "node" ? view.nodeRun : undefined;

  return (
    <Page>
      <PageHeader
        back={paths.pipeline(project.projectId, pipelineId, run.pipelineVersion)}
        title={run.title}
        meta={
          <>
            <StatusBadge look={runStatus(run.status, humanWaitOf(detail))} />
            <span className="truncate font-mono text-micro text-fg-muted">
              {run.externalKey ? `${run.externalKey} · ` : ""}
              {/* i18n-ignore */}v{run.pipelineVersion}
            </span>
          </>
        }
        actions={
          <>
            {isDesktop && (
              <>
                <IconButton
                  size="sm"
                  label={stagesOpen ? t("pipelines.hideStages") : t("pipelines.showStages")}
                  icon={<PanelLeft />}
                  onClick={() => {
                    writeStored(STAGES_KEY, !stagesOpen);
                    setStagesOpen(!stagesOpen);
                  }}
                />
                <IconButton
                  size="sm"
                  label={desktopPanel ? t("sessions.hideDetails") : t("sessions.showDetails")}
                  icon={<PanelRight />}
                  onClick={() => {
                    writeStored(PANEL_KEY, !desktopPanel);
                    setDesktopPanel(!desktopPanel);
                  }}
                />
              </>
            )}
            {!isDesktop && (
              <IconButton
                label={t("common.details")}
                icon={<Info />}
                onClick={() => openPanel(true)}
              />
            )}
            {overflowMenu.length > 0 && (
              <DropdownMenu
                trigger={
                  <IconButton
                    size={isDesktop ? "sm" : "md"}
                    label={t("pipelines.runActionsAria")}
                    icon={<MoreHorizontal />}
                    tooltip={false}
                  />
                }
                items={overflowMenu}
              />
            )}
          </>
        }
      />
      {!isDesktop && <StageDrawerBar detail={detail} view={view} onSelect={select} />}
      <div className="flex min-h-0 flex-1">
        {isDesktop && (
          <ResizablePane
            side="left"
            storageKey="runStages:w"
            defaultWidth={264}
            minWidth={210}
            maxWidth={400}
            open={stagesOpen}
            label={t("pipelines.stages")}
          >
            <div className="min-h-0 flex-1 overflow-y-auto">
              <StageList detail={detail} view={view} onSelect={select} />
            </div>
          </ResizablePane>
        )}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {showWaitBar && (
            <HumanWaitBar
              detail={detail}
              viewingActiveNode={viewingActive}
              onJumpToActive={run.activeNodeRunId ? () => select(run.activeNodeRunId!) : undefined}
            />
          )}
          {view.kind === "overview" ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto w-full max-w-3xl px-4 py-5 lg:px-6">
                <RunOverview detail={detail} actions={actions} onOpenNodeRun={select} />
              </div>
            </div>
          ) : (
            <NodePanel
              key={view.nodeRun.nodeRunId}
              detail={detail}
              nodeRun={view.nodeRun}
              onAction={setDialog}
            />
          )}
        </div>
        <ResponsivePanel
          name="run"
          title={t("pipelines.runDetailsTitle")}
          desktopOpen={desktopPanel}
        >
          <RunInfo detail={detail} nodeRun={selectedNodeRun} />
        </ResponsivePanel>
      </div>
      {dialog && (
        <RunActionDialog
          key={dialog}
          detail={detail}
          kind={dialog}
          onClose={() => setDialog(null)}
        />
      )}
    </Page>
  );
}
