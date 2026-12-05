import {
  ChevronDown,
  ExternalLink,
  GitBranch,
  Hash,
  Plus,
  Repeat,
  ShieldAlert,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type ReactNode, useDeferredValue, useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import type { PipelineNodeSnapshot, PipelineRunRecord, PipelineSummary } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectLead } from "@/app/ProjectSwitcher";
import { Page, PageHeader, PageSubbar } from "@/layouts/Page";
import { cn } from "@/lib/cn";
import { shortId } from "@/lib/formatters";
import { useI18n } from "@/lib/i18n";
import { cardPresence, staggerTransition } from "@/lib/motion";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { useInView } from "@/lib/useInView";
import { isFlowOpen, usePipelineRuns, usePipelines } from "@/queries/pipelines";
import { useCurrentProject } from "@/queries/projects";
import { Badge, StatusBadge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { cardVariants } from "@/ui/Card";
import { DropdownMenu } from "@/ui/DropdownMenu";
import { EmptyState, Loading, Spinner } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { SearchInput } from "@/ui/Input";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { Select } from "@/ui/Select";
import { EXECUTOR_LABEL_KEY, EXECUTOR_TONE, runStatus } from "@/ui/status";
import { RelativeTime } from "@/ui/Time";
import { NewRunDialog } from "./NewRunDialog";

type Filter = "all" | "attention" | "active" | "ended";
const ENDED = "__ended__";

const EXECUTOR_DOT: Record<PipelineNodeSnapshot["executor"], string> = {
  agent: "bg-accent-solid",
  ts: "bg-neutral-solid",
  human: "bg-purple-solid",
};

function filterOf(run: PipelineRunRecord): Exclude<Filter, "all"> {
  if (run.status === "waiting_human" || run.status === "failed") return "attention";
  return isFlowOpen(run.status) ? "active" : "ended";
}

function matches(run: PipelineRunRecord, query: string): boolean {
  if (!query) return true;
  return [run.title, run.runId, run.externalKey, run.branchName, run.statusSummary]
    .filter(Boolean)
    .some((v) => v!.toLowerCase().includes(query));
}

function RunCard({
  run,
  to,
  stageName,
  index,
}: {
  run: PipelineRunRecord;
  to: string;
  stageName?: string;
  index: number;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const totalLoops = Object.values(run.loopCounts ?? {}).reduce((sum, n) => sum + n, 0);

  return (
    <m.article
      layout="position"
      {...cardPresence}
      transition={staggerTransition(index)}
      role="link"
      tabIndex={0}
      onClick={() => navigate(to)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          navigate(to);
        }
      }}
      className={cn(
        cardVariants({ interactive: true, padding: "none" }),
        "group flex flex-col gap-2.5 p-3.5",
      )}
    >
      <h3 className="line-clamp-2 text-body font-semibold text-fg">{run.title}</h3>

      <div className="flex flex-wrap items-center gap-1.5">
        {run.externalKey ? (
          run.externalUrl ? (
            <a
              href={run.externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex max-w-40 items-center gap-1 rounded-xs border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-micro text-fg-muted transition-colors hover:border-border-strong hover:text-fg"
            >
              <span className="truncate">{run.externalKey}</span>
              <ExternalLink className="size-2.5 shrink-0" />
            </a>
          ) : (
            <span className="inline-flex max-w-40 truncate rounded-xs border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-micro text-fg-muted">
              {run.externalKey}
            </span>
          )
        ) : (
          <span className="inline-flex items-center gap-1 rounded-xs border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-micro text-fg-muted">
            <Hash className="size-2.5 text-fg-faint" />
            <span>{shortId(run.runId)}</span>
          </span>
        )}

        <StatusBadge look={runStatus(run.status)} />

        {stageName && (
          <Badge tone="neutral" className="font-mono">
            {stageName}
          </Badge>
        )}

        {totalLoops > 0 && (
          <Badge tone="warning" title={t("pipelines.reworkLoops")} className="font-mono">
            <Repeat className="size-2.5" />
            {totalLoops}
          </Badge>
        )}
      </div>

      {run.statusSummary && (
        <p className="line-clamp-2 text-small text-fg-muted">{run.statusSummary}</p>
      )}

      <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-2">
        {run.branchName ? (
          <span
            title={run.branchName}
            className="inline-flex max-w-48 items-center gap-1 truncate rounded-xs border border-border-subtle bg-canvas px-1.5 py-0.5 font-mono text-micro text-fg-muted"
          >
            <GitBranch className="size-2.5 shrink-0 text-fg-faint" />
            <span className="truncate">{run.branchName}</span>
          </span>
        ) : (
          <span className="font-mono text-micro text-fg-faint">
            {/* i18n-ignore */}v{run.pipelineVersion}
          </span>
        )}
        <RelativeTime
          at={run.updatedAt}
          className="shrink-0 font-mono text-micro text-fg-faint tabular-nums"
        />
      </div>
    </m.article>
  );
}

function PipelinePicker({
  pipelines,
  current,
  projectId,
}: {
  pipelines: PipelineSummary[];
  current: PipelineSummary;
  projectId: string;
}) {
  const navigate = useNavigate();
  if (pipelines.length < 2) {
    return <span title={current.description}>{current.name}</span>;
  }
  return (
    <DropdownMenu
      align="start"
      trigger={
        <button
          type="button"
          title={current.description}
          className="flex max-w-full cursor-pointer items-center gap-1 rounded-sm outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
        >
          <span className="truncate">{current.name}</span>
          <ChevronDown className="size-3.5 shrink-0 text-fg-faint" />
        </button>
      }
      items={pipelines.map((p) => ({
        label: p.name,
        icon: <GitBranch />,
        onSelect: () => navigate(paths.pipeline(projectId, p.id)),
      }))}
    />
  );
}

function PipelineWorkspace({
  projectId,
  pipelines,
  pipeline,
  version,
  versionPicker,
  onStartRun,
}: {
  projectId: string;
  pipelines: PipelineSummary[];
  pipeline: PipelineSummary;
  version: number;
  versionPicker: ReactNode;
  onStartRun: () => void;
}) {
  const { t } = useI18n();
  const isDesktop = useIsDesktop();
  const runsQuery = usePipelineRuns(projectId, pipeline.id, version);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim().toLowerCase());
  const sentinel = useInView<HTMLDivElement>(
    () => void runsQuery.fetchNextPage(),
    Boolean(runsQuery.hasNextPage && !runsQuery.isFetchingNextPage),
  );

  const runs = [...new Map((runsQuery.data?.pages.flat() ?? []).map((r) => [r.runId, r])).values()];
  const counted = runs.filter((r) => matches(r, search));
  const shown = counted.filter((r) => filter === "all" || filterOf(r) === filter);
  const count = (f: Exclude<Filter, "all">) => counted.filter((r) => filterOf(r) === f).length;
  const nodes = pipeline.activeVersions.find((v) => v.version === version)?.nodes ?? pipeline.nodes;
  const nodeName = (id: string) => nodes.find((n) => n.id === id)?.name ?? id;
  const runPath = (run: PipelineRunRecord) => paths.run(projectId, pipeline.id, run.runId);

  const lanes: { id: string; name: string; node?: PipelineNodeSnapshot }[] = [
    ...nodes.map((n) => ({ id: n.id, name: n.name, node: n })),
    { id: ENDED, name: t("jobs.filterEnded") },
  ];

  const filterControl = (
    <SegmentedControl
      label={t("pipelines.runFilterAria")}
      value={filter}
      onValueChange={setFilter}
      className="lg:w-auto"
      items={[
        { value: "all", label: t("common.all"), count: counted.length },
        { value: "attention", label: t("status.waitingHuman"), count: count("attention") },
        { value: "active", label: t("common.active"), count: count("active") },
        { value: "ended", label: t("jobs.filterEnded"), count: count("ended") },
      ]}
    />
  );

  const searchInput = (className?: string) => (
    <SearchInput
      value={query}
      onValueChange={setQuery}
      placeholder={t("pipelines.filterRunsPlaceholder")}
      aria-label={t("pipelines.searchRunsAria")}
      className={className}
    />
  );

  return (
    <>
      <PageHeader
        leading={<ProjectLead />}
        title={<PipelinePicker pipelines={pipelines} current={pipeline} projectId={projectId} />}
        meta={isDesktop ? versionPicker : undefined}
        toolbar={
          <>
            {filterControl}
            {searchInput("w-44 xl:w-56")}
          </>
        }
        actions={
          isDesktop ? (
            <Button
              variant="primary"
              icon={<Plus />}
              disabled={!pipeline.enabled}
              onClick={onStartRun}
            >
              {t("pipelines.newRun")}
            </Button>
          ) : (
            <IconButton
              label={t("pipelines.newRun")}
              icon={<Plus />}
              variant="primary"
              disabled={!pipeline.enabled}
              onClick={onStartRun}
            />
          )
        }
      />

      <PageSubbar>
        <div className="flex items-center gap-2">
          {versionPicker}
          {searchInput("flex-1")}
        </div>
        {filterControl}
      </PageSubbar>

      {runsQuery.isPending ? (
        <Loading className="flex-1" />
      ) : shown.length === 0 ? (
        <EmptyState
          className="flex-1"
          title={runs.length === 0 ? t("pipelines.noRunsYet") : t("pipelines.noMatchingRuns")}
          description={runs.length === 0 ? pipeline.description : undefined}
        />
      ) : isDesktop ? (
        <div className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden px-5 py-4">
          <div className="flex h-full min-w-max gap-5">
            {lanes.map((lane, laneIndex) => {
              const laneRuns = shown.filter(
                (r) => (isFlowOpen(r.status) ? r.currentNodeId : ENDED) === lane.id,
              );
              const hasActive = laneRuns.some(
                (r) => r.status === "running" || r.status === "waiting_human",
              );
              return (
                <section key={lane.id} className="flex h-full w-76 shrink-0 flex-col xl:w-80">
                  <div className="flex shrink-0 items-center justify-between gap-2 pb-3 select-none">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          lane.node ? EXECUTOR_DOT[lane.node.executor] : "bg-success-solid",
                          hasActive && "animate-pulse",
                        )}
                      />
                      <span className="shrink-0 font-mono text-micro text-fg-faint tabular-nums">
                        {String(laneIndex + 1).padStart(2, "0")}
                      </span>
                      <h2
                        className="truncate font-mono text-caption font-semibold tracking-wider text-fg uppercase"
                        title={lane.node ? `${lane.name} (${lane.id})` : t("pipelines.endedRuns")}
                      >
                        {lane.name}
                      </h2>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {lane.node && (
                        <Badge tone={EXECUTOR_TONE[lane.node.executor]} className="font-mono">
                          {t(EXECUTOR_LABEL_KEY[lane.node.executor])}
                        </Badge>
                      )}
                      {lane.node?.gate === "manual" && (
                        <Badge
                          tone="purple"
                          title={t("pipelines.manualApprovalGate")}
                          className="px-1"
                        >
                          <ShieldAlert className="size-3" />
                        </Badge>
                      )}
                      <span className="rounded-full border border-border-subtle bg-surface px-2 py-0.5 font-mono text-micro text-fg-muted tabular-nums">
                        {laneRuns.length}
                      </span>
                    </div>
                  </div>

                  <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1 pb-4">
                    {laneRuns.length === 0 ? (
                      <div className="rounded-md border border-dashed border-border-subtle px-4 py-8 text-center font-mono text-micro text-fg-faint">
                        {t("pipelines.noRuns")}
                      </div>
                    ) : (
                      <AnimatePresence initial={false}>
                        {laneRuns.map((run, idx) => (
                          <RunCard key={run.runId} run={run} to={runPath(run)} index={idx} />
                        ))}
                      </AnimatePresence>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
          {runsQuery.hasNextPage && (
            <div ref={sentinel} className="flex justify-center py-4">
              {runsQuery.isFetchingNextPage && <Spinner />}
            </div>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3 pb-8">
          <div className="flex flex-col gap-2.5">
            <AnimatePresence initial={false}>
              {shown.map((run, idx) => (
                <RunCard
                  key={run.runId}
                  run={run}
                  to={runPath(run)}
                  stageName={isFlowOpen(run.status) ? nodeName(run.currentNodeId) : undefined}
                  index={idx}
                />
              ))}
            </AnimatePresence>
          </div>
          {runsQuery.hasNextPage && (
            <div ref={sentinel} className="flex justify-center py-4">
              {runsQuery.isFetchingNextPage && <Spinner />}
            </div>
          )}
        </div>
      )}
    </>
  );
}

export function PipelinesPage() {
  const { t } = useI18n();
  const project = useCurrentProject();
  const { pipelineId } = useParams<{ pipelineId?: string }>();
  const [params, setParams] = useSearchParams();
  const { data: pipelines, isPending } = usePipelines(project.projectId);
  const [starting, setStarting] = useState(false);

  if (isPending) return <Loading className="flex-1" />;
  if (!pipelines || pipelines.length === 0) {
    return (
      <Page>
        <PageHeader leading={<ProjectLead />} title={t("nav.pipelines")} />
        <EmptyState
          className="flex-1"
          icon={<GitBranch />}
          title={t("pipelines.emptyTitle")}
          description={t("pipelines.emptyDescription")}
        />
      </Page>
    );
  }
  const pipeline = pipelines.find((p) => p.id === pipelineId);
  if (!pipeline)
    return <Navigate to={paths.pipeline(project.projectId, pipelines[0]!.id)} replace />;

  const versions = [
    ...new Set([pipeline.currentVersion, ...pipeline.activeVersions.map((v) => v.version)]),
  ].sort((a, b) => b - a);
  const requested = Number(params.get("version"));
  const version = versions.includes(requested) ? requested : pipeline.currentVersion;

  const versionPicker =
    versions.length > 1 ? (
      <Select
        variant="ghost"
        size="sm"
        aria-label={t("pipelines.version")}
        value={String(version)}
        className="shrink-0 font-mono"
        contentClassName="min-w-32"
        onValueChange={(nextVersion) => {
          const next = new URLSearchParams(params);
          if (Number(nextVersion) === pipeline.currentVersion) next.delete("version");
          else next.set("version", nextVersion);
          setParams(next, { replace: true });
        }}
        options={versions.map((v) => ({
          value: String(v),
          label: /* i18n-ignore */ `v${v}`,
          hint: v === pipeline.currentVersion ? t("pipelines.currentVersion") : undefined,
        }))}
      />
    ) : undefined;

  return (
    <Page>
      <PipelineWorkspace
        key={`${pipeline.id}:${version}`}
        projectId={project.projectId}
        pipelines={pipelines}
        pipeline={pipeline}
        version={version}
        versionPicker={versionPicker}
        onStartRun={() => setStarting(true)}
      />
      {starting && (
        <NewRunDialog
          projectId={project.projectId}
          pipeline={pipeline}
          onClose={() => setStarting(false)}
        />
      )}
    </Page>
  );
}
