import { RotateCcw } from "lucide-react";
import type { PipelineCleanupRecord } from "@/api/types";
import { formatDateTime } from "@/lib/formatters";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { useRetryCleanups } from "@/queries/pipelines";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { SectionLabel } from "@/ui/Card";
import { LiveCountdown } from "@/ui/Time";

const STATUS = {
  pending: { labelKey: "status.pending", tone: "accent" },
  done: { labelKey: "jobs.filterDone", tone: "success" },
  failed: { labelKey: "status.failed", tone: "danger" },
} as const satisfies Record<
  string,
  { labelKey: MessageKey; tone: "accent" | "success" | "danger" }
>;

/** Work registered to run after the run ends, e.g. closing a branch. */
export function CleanupsSection({
  runId,
  cleanups,
}: {
  runId: string;
  cleanups: PipelineCleanupRecord[];
}) {
  const { t } = useI18n();
  const retry = useRetryCleanups(runId);
  if (cleanups.length === 0) return null;
  const failed = cleanups.some((c) => c.status === "failed");
  return (
    <section className="flex flex-col gap-2.5 border-b border-border-subtle pb-5">
      <div className="flex items-center justify-between">
        <SectionLabel className="px-0">{t("pipelines.cleanups")}</SectionLabel>
        {failed && (
          <Button
            size="sm"
            icon={<RotateCcw />}
            loading={retry.isPending}
            onClick={() => retry.mutate()}
          >
            {t("pipelines.retryFailed")}
          </Button>
        )}
      </div>
      <div className="divide-y divide-border-subtle">
        {cleanups.map((cleanup) => (
          <details key={cleanup.key} className="group py-2.5 first:pt-0 last:pb-0">
            <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1 truncate text-body font-medium">
                {cleanup.cleanupName}
              </span>
              {cleanup.status === "pending" && cleanup.nextAttemptAt && (
                <LiveCountdown
                  className="text-small text-fg-muted"
                  targetAt={cleanup.nextAttemptAt}
                />
              )}
              <Badge tone={STATUS[cleanup.status].tone}>{t(STATUS[cleanup.status].labelKey)}</Badge>
            </summary>
            <div className="mt-2 flex flex-col gap-1 text-small text-fg-muted">
              <span>
                {cleanup.attempts === 1
                  ? t("pipelines.cleanupMetaOne", {
                      count: cleanup.attempts,
                      by: cleanup.registeredBy,
                    })
                  : t("pipelines.cleanupMetaMany", {
                      count: cleanup.attempts,
                      by: cleanup.registeredBy,
                    })}
              </span>
              {cleanup.lastError && <span className="text-danger-text">{cleanup.lastError}</span>}
              {cleanup.logs.map((log, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: log lines are append-only
                <span key={i} className="font-mono text-caption">
                  {formatDateTime(log.createdAt).slice(6)} {log.level.toUpperCase()} {log.message}
                </span>
              ))}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
