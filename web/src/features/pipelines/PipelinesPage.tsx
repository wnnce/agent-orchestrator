import { ChevronDown, GitBranch, Plus, Search } from "lucide-react";
import { type ReactNode, useDeferredValue, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import type { PipelineRunRecord, PipelineSummary } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectDrawerButton } from "@/app/ProjectSwitcher";
import { Page, PageBody, PageHeader } from "@/layouts/Page";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { useInView } from "@/lib/useInView";
import { isFlowOpen, usePipelineRuns, usePipelines } from "@/queries/pipelines";
import { useCurrentProject } from "@/queries/projects";
import { StatusBadge, StatusDot } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { SectionLabel } from "@/ui/Card";
import { DropdownMenu } from "@/ui/DropdownMenu";
import { EmptyState, Loading, Spinner } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { Input, Select } from "@/ui/Input";
import { ListGroup, ListRow } from "@/ui/ListRow";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { runStatus } from "@/ui/status";
import { RelativeTime } from "@/ui/Time";
import { NewRunDialog } from "./NewRunDialog";

type Filter = "all" | "attention" | "active" | "ended";
const ENDED = "__ended__";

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

function RunCard({ run, to }: { run: PipelineRunRecord; to: string }) {
  return (
    <Link
      to={to}
      className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface p-3 transition-colors outline-none hover:border-border-strong focus-visible:ring-2 focus-visible:ring-focus"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="line-clamp-2 text-body font-medium">{run.title}</span>
      </div>
      {run.statusSummary && (
        <p className="line-clamp-2 text-small text-fg-muted">{run.statusSummary}</p>
      )}
      <div className="flex items-center justify-between gap-2 text-caption text-fg-faint">
        <StatusBadge look={runStatus(run.status)} />
        <span className="truncate">
          {run.externalKey ? `${run.externalKey} · ` : ""}
          <RelativeTime at={run.updatedAt} />
        </span>
      </div>
    </Link>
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
  if (pipelines.length < 2) return <>{current.name}</>;
  return (
    <DropdownMenu
      align="start"
      trigger={
        <button
          type="button"
          className="flex max-w-full cursor-pointer items-center gap-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <span className="truncate">{current.name}</span>
          <ChevronDown className="size-4 shrink-0 text-fg-faint" />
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

function Board({
  projectId,
  pipeline,
  version,
  versionPicker,
}: {
  projectId: string;
  pipeline: PipelineSummary;
  version: number;
  versionPicker: ReactNode;
}) {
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

  return (
    <>
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        {versionPicker}
        <div className="relative lg:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-faint" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search runs"
            aria-label="Search runs"
            className="pl-9"
          />
        </div>
        <SegmentedControl
          label="Run filter"
          value={filter}
          onValueChange={setFilter}
          items={[
            { value: "all", label: "All", count: counted.length },
            { value: "attention", label: "Needs you", count: count("attention") },
            { value: "active", label: "Active", count: count("active") },
            { value: "ended", label: "Ended", count: count("ended") },
          ]}
        />
      </div>

      {runsQuery.isPending ? (
        <Loading />
      ) : shown.length === 0 ? (
        <EmptyState title={runs.length === 0 ? "No runs yet" : "No matching runs"} />
      ) : isDesktop ? (
        <div className="-mx-6 flex min-h-0 gap-4 overflow-x-auto px-6 pb-2">
          {[...nodes.map((n) => ({ id: n.id, name: n.name })), { id: ENDED, name: "Ended" }].map(
            (lane) => {
              const laneRuns = shown.filter(
                (r) => (isFlowOpen(r.status) ? r.currentNodeId : ENDED) === lane.id,
              );
              return (
                <section key={lane.id} className="flex w-72 shrink-0 flex-col gap-2">
                  <SectionLabel>
                    {lane.name} · {laneRuns.length}
                  </SectionLabel>
                  {laneRuns.map((run) => (
                    <RunCard key={run.runId} run={run} to={runPath(run)} />
                  ))}
                </section>
              );
            },
          )}
        </div>
      ) : (
        <ListGroup>
          {shown.map((run) => (
            <ListRow
              key={run.runId}
              to={runPath(run)}
              leading={<StatusDot look={runStatus(run.status)} />}
              title={run.title}
              meta={[
                isFlowOpen(run.status) ? nodeName(run.currentNodeId) : runStatus(run.status).label,
                run.statusSummary,
              ]
                .filter((part, index, parts) => part && parts.indexOf(part) === index)
                .join(" · ")}
              trailing={<RelativeTime at={run.updatedAt} />}
            />
          ))}
        </ListGroup>
      )}
      {runsQuery.hasNextPage && (
        <div ref={sentinel} className="flex justify-center py-4">
          {runsQuery.isFetchingNextPage && <Spinner />}
        </div>
      )}
    </>
  );
}

export function PipelinesPage() {
  const project = useCurrentProject();
  const isDesktop = useIsDesktop();
  const { pipelineId } = useParams<{ pipelineId?: string }>();
  const [params, setParams] = useSearchParams();
  const { data: pipelines, isPending } = usePipelines(project.projectId);
  const [starting, setStarting] = useState(false);

  if (isPending) return <Loading className="flex-1" />;
  if (!pipelines || pipelines.length === 0) {
    return (
      <Page>
        <PageHeader title="Pipelines" leading={<ProjectDrawerButton />} />
        <EmptyState
          className="flex-1"
          icon={<GitBranch />}
          title="No pipelines"
          description="Define one under the project's pipelines/ directory."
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

  return (
    <Page>
      <PageHeader
        title={
          <PipelinePicker pipelines={pipelines} current={pipeline} projectId={project.projectId} />
        }
        subtitle={pipeline.description}
        leading={<ProjectDrawerButton />}
        actions={
          <>
            {isDesktop ? (
              <Button
                variant="primary"
                icon={<Plus />}
                disabled={!pipeline.enabled}
                onClick={() => setStarting(true)}
              >
                New run
              </Button>
            ) : (
              <IconButton
                label="New run"
                icon={<Plus />}
                variant="primary"
                disabled={!pipeline.enabled}
                onClick={() => setStarting(true)}
              />
            )}
          </>
        }
      />
      <PageBody width="full" className="flex flex-col gap-3">
        <Board
          key={`${pipeline.id}:${version}`}
          projectId={project.projectId}
          pipeline={pipeline}
          version={version}
          versionPicker={
            versions.length > 1 && (
              <Select
                aria-label="Version"
                value={String(version)}
                className="lg:w-40"
                onChange={(e) => {
                  const next = new URLSearchParams(params);
                  if (Number(e.target.value) === pipeline.currentVersion) next.delete("version");
                  else next.set("version", e.target.value);
                  setParams(next, { replace: true });
                }}
              >
                {versions.map((v) => (
                  <option key={v} value={v}>
                    v{v}
                    {v === pipeline.currentVersion ? " (current)" : ""}
                  </option>
                ))}
              </Select>
            )
          }
        />
      </PageBody>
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
