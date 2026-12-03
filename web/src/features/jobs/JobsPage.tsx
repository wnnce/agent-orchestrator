import { Hash, MessagesSquare, Timer, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { ScheduledJobRecord } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectLead } from "@/app/ProjectSwitcher";
import { ListDetailLayout } from "@/layouts/ListDetailLayout";
import { Page, PageHeader, PageSubbar } from "@/layouts/Page";
import { cn } from "@/lib/cn";
import { formatDateTime, shortId } from "@/lib/formatters";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { JOB_STATUS, useCancelJob, useJobs } from "@/queries/jobs";
import { useCurrentProject } from "@/queries/projects";
import { StatusBadge } from "@/ui/Badge";
import { Button, buttonVariants } from "@/ui/Button";
import { Card, SectionLabel } from "@/ui/Card";
import { confirm } from "@/ui/confirm";
import { Dialog } from "@/ui/Dialog";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { KeyValue } from "@/ui/KeyValue";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { jobStatus } from "@/ui/status";
import { LiveCountdown, RelativeTime } from "@/ui/Time";

type Filter = "all" | "pending" | "completed" | "cancelled";
const FILTER_STATUS: Record<Filter, number | undefined> = {
  all: undefined,
  pending: JOB_STATUS.pending,
  completed: JOB_STATUS.completed,
  cancelled: JOB_STATUS.cancelled,
};

function JobDetailBody({
  job,
  projectId,
  onCancelled,
  showActions = true,
}: {
  job: ScheduledJobRecord;
  projectId: string;
  onCancelled?: () => void;
  showActions?: boolean;
}) {
  const cancel = useCancelJob(projectId);
  const pending = job.status === JOB_STATUS.pending;

  return (
    <div className="flex flex-col gap-4">
      {showActions && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
          <div className="min-w-0">
            <h2 className="truncate text-title font-semibold text-fg">{job.name}</h2>
            <span className="font-mono text-micro text-fg-faint">{job.jobId}</span>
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
              "Triggers",
              pending ? (
                <LiveCountdown key="t" targetAt={job.triggerAt} unit="minutes" />
              ) : (
                formatDateTime(job.triggerAt)
              ),
            ],
            ["Scheduled at", formatDateTime(job.triggerAt)],
            ["Delay", `${job.delayMinutes} min`],
            [
              "Session",
              <Link
                key="ses"
                to={paths.session(projectId, job.sessionId)}
                className="font-mono text-fg underline decoration-border-strong underline-offset-2 hover:text-accent-text"
              >
                {shortId(job.sessionId, 12)}
              </Link>,
            ],
          ]}
        />
      </Card>

      <section className="flex flex-col gap-2">
        <SectionLabel>Prompt</SectionLabel>
        <div className="rounded-md border border-border-subtle bg-surface p-3.5 font-mono text-small whitespace-pre-wrap text-fg select-text">
          {job.prompt}
        </div>
      </section>

      {job.resultSummary && (
        <section className="flex flex-col gap-2">
          <SectionLabel>Result</SectionLabel>
          <div className="rounded-md border border-border-subtle bg-surface p-3.5 text-body whitespace-pre-wrap text-fg-muted select-text">
            {job.resultSummary}
          </div>
        </section>
      )}
    </div>
  );
}

function JobDialog({
  job,
  projectId,
  onClose,
}: {
  job: ScheduledJobRecord;
  projectId: string;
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
      <JobDetailBody job={job} projectId={projectId} onCancelled={onClose} showActions={false} />
    </Dialog>
  );
}

function JobCard({
  job,
  active,
  onSelect,
}: {
  job: ScheduledJobRecord;
  active: boolean;
  onSelect: () => void;
}) {
  const pending = job.status === JOB_STATUS.pending;
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex w-full cursor-pointer flex-col gap-2 rounded-md border p-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus",
        active
          ? "border-border-strong bg-surface-elevated"
          : "border-border-subtle bg-surface hover:border-border-strong hover:bg-surface-hover",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="line-clamp-1 text-body font-medium text-fg">{job.name}</span>
        <StatusBadge look={jobStatus(job.status)} />
      </div>
      <p className="line-clamp-2 text-small text-fg-muted">{job.prompt}</p>
      <div className="flex items-center justify-between gap-2 pt-0.5 font-mono text-micro text-fg-faint">
        <span className="inline-flex items-center gap-1 truncate">
          <Hash className="size-2.5 shrink-0" />
          {shortId(job.sessionId)}
        </span>
        <span className="shrink-0 tabular-nums">
          {pending ? (
            <LiveCountdown targetAt={job.triggerAt} unit="minutes" />
          ) : (
            <RelativeTime at={job.triggerAt} />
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
  const [filter, setFilter] = useState<Filter>("pending");
  const { data: jobs = [], isPending } = useJobs(project.projectId, FILTER_STATUS[filter]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState<ScheduledJobRecord | null>(null);

  const selectedJob = jobs.find((j) => j.jobId === selectedId) ?? (isDesktop ? jobs[0] : undefined);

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
        { value: "pending", label: "Pending" },
        { value: "completed", label: "Done" },
        { value: "cancelled", label: "Cancelled" },
        { value: "all", label: "All" },
      ]}
    />
  );

  const listPane = (
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 pb-8">
      {isPending ? (
        <Loading />
      ) : jobs.length === 0 ? (
        <EmptyState
          icon={<Timer />}
          title="No jobs"
          description="Agents schedule these to wake their sessions up later."
        />
      ) : (
        jobs.map((job) => (
          <JobCard
            key={job.jobId}
            job={job}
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
        meta={<span className="font-mono text-micro tabular-nums">{jobs.length}</span>}
        toolbar={filterControl}
      />
      <PageSubbar>{filterControl}</PageSubbar>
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
                  onCancelled={() => setSelectedId(null)}
                />
              </div>
            </div>
          ) : (
            <EmptyState
              className="flex-1"
              icon={<Timer />}
              title="Select a scheduled job"
              description="Inspect its trigger time, prompt and target session."
            />
          )
        }
      />
      {mobileOpen && (
        <JobDialog
          job={mobileOpen}
          projectId={project.projectId}
          onClose={() => setMobileOpen(null)}
        />
      )}
    </Page>
  );
}
