import {
  CircleStop,
  Info,
  MoreHorizontal,
  PanelRight,
  PenLine,
  RotateCcw,
  ShieldCheck,
  Undo2,
  XOctagon,
} from "lucide-react";
import { useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { paths } from "@/app/paths";
import { NotFoundPage } from "@/app/RootPages";
import { Page, PageHeader } from "@/layouts/Page";
import { ResponsivePanel, usePanel } from "@/layouts/ResponsivePanel";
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
import { humanWaitOf, runPermissions, selectView } from "./runModel";
import { RunOverview } from "./RunOverview";
import { StageChips, StageList } from "./StageNav";

const PANEL_KEY = "runPanel";

export function RunPage() {
  const { pipelineId = "", runId = "" } = useParams<{ pipelineId: string; runId: string }>();
  const project = useCurrentProject();
  const isDesktop = useIsDesktop();
  const { data: detail, error } = usePipelineRun(runId);
  const { data: actions = [] } = useRunActions(runId);
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<RunActionKind | null>(null);
  const [, openPanel] = usePanel("run");
  const [desktopPanel, setDesktopPanel] = useState(() => readStored(PANEL_KEY, true));

  if (!detail) return error ? <NotFoundPage /> : <Loading className="flex-1" />;

  const { run } = detail;
  const view = selectView(detail, params.get("node"));
  const can = runPermissions(detail);
  const select = (target: string) => {
    const next = new URLSearchParams(params);
    next.set("node", target);
    setParams(next, { replace: true });
  };

  const menu: MenuItem[] = [
    ...(can.approve
      ? [{ label: "Approve", icon: <ShieldCheck />, onSelect: () => setDialog("approve") }]
      : []),
    ...(can.revise
      ? [{ label: "Revise", icon: <PenLine />, onSelect: () => setDialog("revise") }]
      : []),
    ...(can.reject
      ? [{ label: "Reject", icon: <Undo2 />, onSelect: () => setDialog("reject") }]
      : []),
    ...(can.retry
      ? [{ label: "Retry", icon: <RotateCcw />, onSelect: () => setDialog("retry") }]
      : []),
    ...(can.finish
      ? [{ label: "Finish early", icon: <CircleStop />, onSelect: () => setDialog("finish") }]
      : []),
    ...(can.cancel
      ? [
          {
            label: "Cancel run",
            icon: <XOctagon />,
            danger: true,
            onSelect: () => setDialog("cancel"),
          },
        ]
      : []),
  ];
  const sessionId =
    view.kind === "node" && view.nodeRun.executorType === "agent"
      ? view.nodeRun.sessionId
      : undefined;

  return (
    <Page className="flex-row">
      <div className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          back={paths.pipeline(project.projectId, pipelineId, run.pipelineVersion)}
          title={run.title}
          subtitle={
            <span className="flex items-center gap-2">
              <StatusBadge look={runStatus(run.status, humanWaitOf(detail))} />
              <span className="truncate">
                {run.externalKey ? `${run.externalKey} · ` : ""}v{run.pipelineVersion}
              </span>
            </span>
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
              {menu.length > 0 && (
                <DropdownMenu
                  trigger={
                    <IconButton label="Run actions" icon={<MoreHorizontal />} tooltip={false} />
                  }
                  items={menu}
                />
              )}
            </>
          }
        />
        {!isDesktop && <StageChips detail={detail} view={view} onSelect={select} />}
        <div className="flex min-h-0 flex-1">
          {isDesktop && (
            <aside className="w-64 shrink-0 overflow-y-auto border-r border-border-subtle bg-surface xl:w-72">
              <StageList detail={detail} view={view} onSelect={select} />
            </aside>
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            {view.kind === "overview" ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto w-full max-w-3xl p-4 lg:p-6">
                  <RunOverview detail={detail} actions={actions} onOpenNodeRun={select} />
                </div>
              </div>
            ) : (
              <NodePanel key={view.nodeRun.nodeRunId} detail={detail} nodeRun={view.nodeRun} />
            )}
            <HumanWaitBar detail={detail} onAction={setDialog} />
          </div>
        </div>
      </div>
      <ResponsivePanel name="run" title="Run details" desktopOpen={desktopPanel}>
        <RunInfo detail={detail} sessionId={sessionId} />
      </ResponsivePanel>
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
