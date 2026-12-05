import { Braces, Clock, MessagesSquare, Timer, X } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link } from "react-router";
import type { ScheduledJobRecord } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectLead } from "@/app/ProjectSwitcher";
import { sessionTitle } from "@/features/sessions/sessionInfo";
import { ListDetailLayout } from "@/layouts/ListDetailLayout";
import { Page, PageHeader, PageSubbar } from "@/layouts/Page";
import { cn } from "@/lib/cn";
import { formatDateTime, shortId } from "@/lib/formatters";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { JOB_STATUS, useCancelJob, useJobs } from "@/queries/jobs";
import { useCurrentProject } from "@/queries/projects";
import { useSessions } from "@/queries/sessions";
import { StatusBadge } from "@/ui/Badge";
import { Button, buttonVariants } from "@/ui/Button";
import { Card, cardVariants, SectionLabel } from "@/ui/Card";
import { Collapsible } from "@/ui/Collapsible";
import { confirm } from "@/ui/confirm";
import { CopyButton } from "@/ui/CopyButton";
import { Dialog } from "@/ui/Dialog";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { SearchInput } from "@/ui/Input";
import { KeyValue } from "@/ui/KeyValue";
import { Markdown } from "@/ui/Markdown";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { jobStatus } from "@/ui/status";
import { LiveCountdown, RelativeTime } from "@/ui/Time";
import { type JobFilter, jobFilterGroup, matchesJob, sortJobs } from "./jobModel";

function JobDetailBody({
  job,
  projectId,
  sessionName,
  onCancelled,
  showActions = true,
}: {
  job: ScheduledJobRecord;
  projectId: string;
  sessionName?: string | undefined;
  onCancelled?: () => void;
  showActions?: boolean;
}) {
  const cancel = useCancelJob(projectId);
  const pending = job.status === JOB_STATUS.pending;
  const metadataEntries = Object.entries(job.metadata ?? {});

  return (
    <div className="flex flex-col gap-5">
      {showActions && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge look={jobStatus(job.status)} />
              <span className="inline-flex items-center gap-1 font-mono text-micro text-fg-faint">
                {job.jobId}
              </span>
              <CopyButton text={job.jobId} label="Copy job ID" />
            </div>
            <h2 className="mt-1.5 text-heading font-semibold tracking-tight text-fg">{job.name}</h2>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              to={paths.session(projectId, job.sessionId)}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              <MessagesSquare />
              Open session
            </Link>
            {pending && (
              <Button
                variant="danger"
                size="sm"
                icon={<X />}
                loading={cancel.isPending}
                onClick={async () => {
                  if (
                    await confirm({
                      title: `Cancel “${job.name}”?`,
                      description: "The session will not be woken up for this scheduled job.",
                      confirmLabel: "Cancel job",
                      danger: true,
                    })
                  ) {
                    cancel.mutate(job.jobId, { onSuccess: onCancelled });
                  }
                }}
              >
                Cancel job
              </Button>
            )}
          </div>
        </div>
      )}

      <Card>
        <KeyValue
          items={[
            ["Status", <StatusBadge key="s" look={jobStatus(job.status)} />],
            [
              pending ? "Triggers in" : "Trigger time",
              pending ? (
                <span key="t" className="inline-flex items-center gap-2">
                  <LiveCountdown targetAt={job.triggerAt} unit="minutes" />
                  <span className="text-fg-faint">({formatDateTime(job.triggerAt)})</span>
                </span>
              ) : (
                formatDateTime(job.triggerAt)
              ),
            ],
            ["Created at", formatDateTime(job.createdAt)],
            ...(job.finishedAt ? ([["Finished at", formatDateTime(job.finishedAt)]] as const) : []),
            ["Delay", `${job.delayMinutes} min`],
            [
              "Session",
              <Link
                key="ses"
                to={paths.session(projectId, job.sessionId)}
                className="inline-flex items-center gap-1.5 text-fg underline decoration-border-strong underline-offset-2 hover:text-accent-text"
              >
                <span className="truncate">{sessionName ?? shortId(job.sessionId, 12)}</span>
                {sessionName && (
                  <span className="font-mono text-micro text-fg-faint">
                    ({shortId(job.sessionId)})
                  </span>
                )}
              </Link>,
            ],
          ]}
        />
      </Card>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <SectionLabel>Prompt</SectionLabel>
          <CopyButton text={job.prompt} label="Copy prompt" />
        </div>
        <div className="rounded-md border border-border-subtle bg-surface p-3.5 font-mono text-small whitespace-pre-wrap text-fg select-text">
          {job.prompt}
        </div>
      </section>

      {job.resultSummary && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <SectionLabel>Result</SectionLabel>
            <CopyButton text={job.resultSummary} label="Copy result" />
          </div>
          <Card className="bg-surface">
            <Markdown content={job.resultSummary} />
          </Card>
        </section>
      )}

      {metadataEntries.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionLabel>Metadata</SectionLabel>
          <Collapsible
            icon={<Braces className="size-3 text-fg-faint" />}
            title={`${metadataEntries.length} ${metadataEntries.length === 1 ? "field" : "fields"}`}
          >
            <pre className="max-h-60 overflow-auto p-3 font-mono text-caption text-fg-muted select-text">
              {JSON.stringify(job.metadata, null, 2)}
            </pre>
          </Collapsible>
        </section>
      )}
    </div>
  );
}

function JobDialog({
  job,
  projectId,
  sessionName,
  onClose,
}: {
  job: ScheduledJobRecord;
  projectId: string;
  sessionName?: string | undefined;
  onClose: () => void;
}) {
  const cancel = useCancelJob(projectId);
  const pending = job.status === JOB_STATUS.pending;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={job.name}
      footer={
        <>
          <Link
            to={paths.session(projectId, job.sessionId)}
            className={buttonVariants({ variant: "secondary" })}
          >
            <MessagesSquare />
            Open session
          </Link>
          {pending && (
            <Button
              variant="danger"
              icon={<X />}
              loading={cancel.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: `Cancel “${job.name}”?`,
                    confirmLabel: "Cancel job",
                    danger: true,
                  })
                ) {
                  cancel.mutate(job.jobId, { onSuccess: onClose });
                }
              }}
            >
              Cancel job
            </Button>
          )}
        </>
      }
    >
      <JobDetailBody
        job={job}
        projectId={projectId}
        sessionName={sessionName}
        onCancelled={onClose}
        showActions={false}
      />
    </Dialog>
  );
}

function JobCard({
  job,
  sessionName,
  active,
  onSelect,
}: {
  job: ScheduledJobRecord;
  sessionName?: string | undefined;
  active: boolean;
  onSelect: () => void;
}) {
  const pending = job.status === JOB_STATUS.pending;
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        cardVariants({ interactive: true, selected: active, padding: "sm" }),
        "flex w-full flex-col gap-2 text-left",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="line-clamp-1 text-body font-medium text-fg">{job.name}</span>
        <StatusBadge look={jobStatus(job.status)} />
      </div>
      <p className="line-clamp-2 text-small text-fg-muted">{job.prompt}</p>
      <div className="flex items-center justify-between gap-2 pt-0.5 text-micro text-fg-faint">
        <span className="inline-flex min-w-0 items-center gap-1 truncate">
          <MessagesSquare className="size-2.5 shrink-0" />
          <span className="truncate">{sessionName ?? shortId(job.sessionId)}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 font-mono tabular-nums">
          <Clock className="size-2.5" />
          {pending ? (
            <LiveCountdown targetAt={job.triggerAt} unit="minutes" />
          ) : (
            <RelativeTime at={job.finishedAt ?? job.triggerAt} />
          )}
        </span>
      </div>
    </button>
  );
}

/** Wake-ups agents scheduled for their sessions. */
export function JobsPage() {
  const project = useCurrentProject();
  const isDesktop = useIsDesktop();
  const [filter, setFilter] = useState<JobFilter>("all");
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim().toLowerCase());
  const { data: allJobs = [], isPending } = useJobs(project.projectId);
  const { data: sessions } = useSessions(project.projectId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState<ScheduledJobRecord | null>(null);

  const sessionNames = new Map<string, string>(
    (sessions ?? []).map((s) => [s.sessionId, sessionTitle(s)]),
  );

  const sorted = sortJobs(allJobs);
  const searched = sorted.filter((job) => matchesJob(job, search, sessionNames.get(job.sessionId)));
  const countOf = (group: Exclude<JobFilter, "all">) =>
    searched.filter((j) => jobFilterGroup(j.status) === group).length;
  const visible =
    filter === "all" ? searched : searched.filter((j) => jobFilterGroup(j.status) === filter);

  const selectedJob =
    visible.find((j) => j.jobId === selectedId) ?? (isDesktop ? visible[0] : undefined);

  const searchInput = (className?: string) => (
    <SearchInput
      value={query}
      onValueChange={setQuery}
      placeholder="Filter jobs…"
      aria-label="Search scheduled jobs"
      className={className}
    />
  );

  const filterControl = (
    <SegmentedControl
      label="Job status"
      value={filter}
      onValueChange={(next) => {
        setFilter(next);
        setSelectedId(null);
      }}
      className="lg:w-auto"
      items={[
        { value: "all", label: "All", count: searched.length },
        { value: "active", label: "Active", count: countOf("active") },
        { value: "completed", label: "Done", count: countOf("completed") },
        { value: "cancelled", label: "Ended", count: countOf("cancelled") },
      ]}
    />
  );

  const listPane = (
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 pb-8">
      {visible.length === 0 ? (
        <EmptyState
          icon={<Timer />}
          title={search ? "No matching jobs" : "No jobs in this filter"}
          description={
            search
              ? "Try a different search term or switch status filters."
              : "Switch to All to inspect other scheduled wake-ups."
          }
          action={
            <Button
              size="sm"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Show all
            </Button>
          }
        />
      ) : (
        visible.map((job) => (
          <JobCard
            key={job.jobId}
            job={job}
            sessionName={sessionNames.get(job.sessionId)}
            active={isDesktop && selectedJob?.jobId === job.jobId}
            onSelect={() => {
              if (isDesktop) setSelectedId(job.jobId);
              else setMobileOpen(job);
            }}
          />
        ))
      )}
    </div>
  );

  return (
    <Page>
      <PageHeader
        leading={<ProjectLead />}
        title="Scheduled jobs"
        meta={<span className="font-mono text-micro tabular-nums">{visible.length}</span>}
        toolbar={
          <>
            {filterControl}
            {searchInput("w-44 xl:w-56")}
          </>
        }
      />
      <PageSubbar>
        {searchInput()}
        {filterControl}
      </PageSubbar>

      {isPending ? (
        <Loading className="flex-1" label="Loading scheduled jobs" />
      ) : allJobs.length === 0 ? (
        <EmptyState
          className="flex-1"
          icon={<Timer />}
          title="No scheduled jobs yet"
          description="When an agent schedules a delayed wake-up for a session, its countdown, prompt, and result will appear here."
        />
      ) : (
        <ListDetailLayout
          showDetail={false}
          storageKey="jobsList:w"
          defaultWidth={380}
          minWidth={300}
          maxWidth={540}
          list={listPane}
          detail={
            selectedJob ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-5">
                <div className="mx-auto max-w-3xl">
                  <JobDetailBody
                    key={selectedJob.jobId}
                    job={selectedJob}
                    projectId={project.projectId}
                    sessionName={sessionNames.get(selectedJob.sessionId)}
                    onCancelled={() => setSelectedId(null)}
                  />
                </div>
              </div>
            ) : (
              <EmptyState
                className="flex-1"
                icon={<Timer />}
                title="Select a scheduled job"
                description="Inspect its trigger time, prompt, result, and target session."
              />
            )
          }
        />
      )}

      {mobileOpen && (
        <JobDialog
          job={mobileOpen}
          projectId={project.projectId}
          sessionName={sessionNames.get(mobileOpen.sessionId)}
          onClose={() => setMobileOpen(null)}
        />
      )}
    </Page>
  );
}
