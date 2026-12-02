import { MessagesSquare, Timer, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { ScheduledJobRecord } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectDrawerButton } from "@/app/ProjectSwitcher";
import { Page, PageBody, PageHeader } from "@/layouts/Page";
import { formatDateTime, shortId } from "@/lib/formatters";
import { JOB_STATUS, useCancelJob, useJobs } from "@/queries/jobs";
import { useCurrentProject } from "@/queries/projects";
import { StatusBadge, StatusDot } from "@/ui/Badge";
import { Button, buttonVariants } from "@/ui/Button";
import { confirm } from "@/ui/confirm";
import { Dialog } from "@/ui/Dialog";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { KeyValue } from "@/ui/KeyValue";
import { ListGroup, ListRow } from "@/ui/ListRow";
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
      <div className="flex flex-col gap-4">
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
            ["At", formatDateTime(job.triggerAt)],
            ["Delay", `${job.delayMinutes} min`],
            [
              "Session",
              <span key="ses" className="font-mono">
                {shortId(job.sessionId, 12)}
              </span>,
            ],
            [
              "Job",
              <span key="job" className="font-mono break-all">
                {job.jobId}
              </span>,
            ],
          ]}
        />
        <section className="flex flex-col gap-2">
          <h4 className="text-small font-semibold text-fg-muted">Prompt</h4>
          <p className="rounded-md bg-muted p-3 text-body whitespace-pre-wrap select-text">
            {job.prompt}
          </p>
        </section>
        {job.resultSummary && (
          <section className="flex flex-col gap-2">
            <h4 className="text-small font-semibold text-fg-muted">Result</h4>
            <p className="text-body whitespace-pre-wrap text-fg-muted">{job.resultSummary}</p>
          </section>
        )}
      </div>
    </Dialog>
  );
}

/** Wake-ups agents scheduled for their sessions. */
export function JobsPage() {
  const project = useCurrentProject();
  const [filter, setFilter] = useState<Filter>("pending");
  const { data: jobs, isPending } = useJobs(project.projectId, FILTER_STATUS[filter]);
  const [open, setOpen] = useState<ScheduledJobRecord | null>(null);

  return (
    <Page>
      <PageHeader title="Scheduled jobs" leading={<ProjectDrawerButton />} />
      <PageBody width="narrow" className="flex flex-col gap-3">
        <SegmentedControl
          label="Job status"
          value={filter}
          onValueChange={setFilter}
          items={[
            { value: "pending", label: "Pending" },
            { value: "completed", label: "Completed" },
            { value: "cancelled", label: "Cancelled" },
            { value: "all", label: "All" },
          ]}
        />
        {isPending ? (
          <Loading />
        ) : !jobs || jobs.length === 0 ? (
          <EmptyState
            icon={<Timer />}
            title="No jobs"
            description="Agents schedule these to wake their sessions up later."
          />
        ) : (
          <ListGroup>
            {jobs.map((job) => (
              <ListRow
                key={job.jobId}
                onClick={() => setOpen(job)}
                leading={<StatusDot look={jobStatus(job.status)} />}
                title={job.name}
                meta={job.prompt}
                trailing={
                  job.status === JOB_STATUS.pending ? (
                    <LiveCountdown targetAt={job.triggerAt} unit="minutes" />
                  ) : (
                    <RelativeTime at={job.triggerAt} />
                  )
                }
                chevron
              />
            ))}
          </ListGroup>
        )}
      </PageBody>
      {open && <JobDialog job={open} projectId={project.projectId} onClose={() => setOpen(null)} />}
    </Page>
  );
}
