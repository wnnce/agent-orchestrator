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
import { useI18n } from "@/lib/i18n";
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
  const { t } = useI18n();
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
              <CopyButton text={job.jobId} label={t("jobs.copyJobId")} />
            </div>
            <h2 className="mt-1.5 text-heading font-semibold tracking-tight text-fg">{job.name}</h2>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              to={paths.session(projectId, job.sessionId)}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              <MessagesSquare />
              {t("jobs.openSession")}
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
                      title: t("jobs.cancelConfirmTitle", { name: job.name }),
                      description: t("jobs.cancelConfirmDescription"),
                      confirmLabel: t("jobs.cancelJob"),
                      danger: true,
                    })
                  ) {
                    cancel.mutate(job.jobId, { onSuccess: onCancelled });
                  }
                }}
              >
                {t("jobs.cancelJob")}
              </Button>
            )}
          </div>
        </div>
      )}

      <Card>
        <KeyValue
          items={[
            [t("common.status"), <StatusBadge key="s" look={jobStatus(job.status)} />],
            [
              pending ? t("jobs.triggersIn") : t("jobs.triggerTime"),
              pending ? (
                <span key="t" className="inline-flex items-center gap-2">
                  <LiveCountdown targetAt={job.triggerAt} unit="minutes" />
                  <span className="text-fg-faint">({formatDateTime(job.triggerAt)})</span>
                </span>
              ) : (
                formatDateTime(job.triggerAt)
              ),
            ],
            [t("jobs.createdAt"), formatDateTime(job.createdAt)],
            ...(job.finishedAt
              ? ([[t("jobs.finishedAt"), formatDateTime(job.finishedAt)]] as const)
              : []),
            [t("jobs.delay"), t("jobs.delayMinutes", { count: job.delayMinutes })],
            [
              t("jobs.session"),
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
          <SectionLabel>{t("jobs.prompt")}</SectionLabel>
          <CopyButton text={job.prompt} label={t("jobs.copyPrompt")} />
        </div>
        <div className="rounded-md border border-border-subtle bg-surface p-3.5 font-mono text-small whitespace-pre-wrap text-fg select-text">
          {job.prompt}
        </div>
      </section>

      {job.resultSummary && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <SectionLabel>{t("jobs.result")}</SectionLabel>
            <CopyButton text={job.resultSummary} label={t("jobs.copyResult")} />
          </div>
          <Card className="bg-surface">
            <Markdown content={job.resultSummary} />
          </Card>
        </section>
      )}

      {metadataEntries.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionLabel>{t("jobs.metadata")}</SectionLabel>
          <Collapsible
            icon={<Braces className="size-3 text-fg-faint" />}
            title={
              metadataEntries.length === 1
                ? t("jobs.fieldCountOne", { count: metadataEntries.length })
                : t("jobs.fieldCountMany", { count: metadataEntries.length })
            }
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
  const { t } = useI18n();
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
            {t("jobs.openSession")}
          </Link>
          {pending && (
            <Button
              variant="danger"
              icon={<X />}
              loading={cancel.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: t("jobs.cancelConfirmTitle", { name: job.name }),
                    confirmLabel: t("jobs.cancelJob"),
                    danger: true,
                  })
                ) {
                  cancel.mutate(job.jobId, { onSuccess: onClose });
                }
              }}
            >
              {t("jobs.cancelJob")}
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
  const { t } = useI18n();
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
      placeholder={t("jobs.filterPlaceholder")}
      aria-label={t("jobs.searchAria")}
      className={className}
    />
  );

  const filterControl = (
    <SegmentedControl
      label={t("jobs.statusFilterAria")}
      value={filter}
      onValueChange={(next) => {
        setFilter(next);
        setSelectedId(null);
      }}
      className="lg:w-auto"
      items={[
        { value: "all", label: t("common.all"), count: searched.length },
        { value: "active", label: t("common.active"), count: countOf("active") },
        { value: "completed", label: t("jobs.filterDone"), count: countOf("completed") },
        { value: "cancelled", label: t("jobs.filterEnded"), count: countOf("cancelled") },
      ]}
    />
  );

  const listPane = (
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 pb-8">
      {visible.length === 0 ? (
        <EmptyState
          icon={<Timer />}
          title={search ? t("jobs.noMatching") : t("jobs.noInFilter")}
          description={search ? t("jobs.noMatchingDescription") : t("jobs.noInFilterDescription")}
          action={
            <Button
              size="sm"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              {t("jobs.showAll")}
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
        title={t("jobs.title")}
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
        <Loading className="flex-1" label={t("jobs.loading")} />
      ) : allJobs.length === 0 ? (
        <EmptyState
          className="flex-1"
          icon={<Timer />}
          title={t("jobs.emptyTitle")}
          description={t("jobs.emptyDescription")}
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
                title={t("jobs.selectTitle")}
                description={t("jobs.selectDescription")}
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
