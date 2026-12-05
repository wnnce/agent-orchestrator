import { AlertTriangle, BookOpen, EyeOff, SearchX } from "lucide-react";
import { useState } from "react";
import { PageBody } from "@/layouts/Page";
import { useI18n } from "@/lib/i18n";
import { useMemoryMetrics } from "@/queries/memory";
import { Badge } from "@/ui/Badge";
import { Card, SectionLabel } from "@/ui/Card";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { ListGroup, ListRow } from "@/ui/ListRow";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { RelativeTime } from "@/ui/Time";
import { formatRate } from "./memoryModel";

type Days = "7" | "30" | "90";

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string | undefined;
}) {
  return (
    <Card padding="sm" className="flex flex-col gap-1">
      <span className="font-mono text-micro tracking-wide text-fg-faint uppercase">{label}</span>
      <span className="font-mono text-heading font-semibold text-fg tabular-nums">{value}</span>
      {hint && <span className="text-caption text-fg-muted">{hint}</span>}
    </Card>
  );
}

export function MemoryMetricsView({
  projectId,
  onOpenMemory,
}: {
  projectId: string;
  onOpenMemory: (hash: string) => void;
}) {
  const { t } = useI18n();
  const [days, setDays] = useState<Days>("30");
  const { data: metrics, isPending } = useMemoryMetrics(projectId, Number(days));

  if (isPending) return <Loading className="flex-1" label={t("memory.loadingInsights")} />;
  if (!metrics) return <EmptyState className="flex-1" title={t("memory.noMetrics")} />;

  const { lookup, writes, health } = metrics;
  const totalReads = lookup.reads;
  const pathHint =
    totalReads > 0
      ? t("memory.readBreakdown", {
          search: lookup.readsBy.search,
          browse: lookup.readsBy.browse,
          direct: lookup.readsBy.direct,
        })
      : t("memory.noReadsInPeriod");

  return (
    <PageBody width="wide">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-title font-semibold text-fg">{t("memory.insightsTitle")}</h2>
            <p className="text-small text-fg-muted">{t("memory.insightsSubtitle", { days })}</p>
          </div>
          <SegmentedControl
            label={t("memory.metricsPeriodAria")}
            value={days}
            onValueChange={setDays}
            className="w-auto"
            items={[
              { value: "7", label: t("overview.rangeDays", { count: 7 }) },
              { value: "30", label: t("overview.rangeDays", { count: 30 }) },
              { value: "90", label: t("overview.rangeDays", { count: 90 }) },
            ]}
          />
        </div>

        <section className="flex flex-col gap-2">
          <SectionLabel>{t("memory.poolAndUsage")}</SectionLabel>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label={t("memory.activeMemories")}
              value={health.memories.active}
              hint={t("memory.poolBreakdown", {
                archived: health.memories.archived,
                categories: health.categories,
                keywords: health.keywords,
              })}
            />
            <StatCard
              label={t("memory.turnsUsingMemory")}
              value={lookup.turns}
              hint={t("memory.lookupBreakdown", {
                searches: lookup.searches,
                browses: lookup.browses.root + lookup.browses.category + lookup.browses.keyword,
              })}
            />
            <StatCard label={t("memory.reads")} value={lookup.reads} hint={pathHint} />
            <StatCard
              label={t("memory.searchAdoption")}
              value={formatRate(lookup.searchAdoptionRate)}
              hint={t("memory.zeroResultRateHint", { rate: formatRate(lookup.zeroResultRate) })}
            />
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <SectionLabel>{t("memory.writesAndHygiene")}</SectionLabel>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label={t("status.created")} value={writes.created} />
            <StatCard label={t("status.updated")} value={writes.updated} />
            <StatCard label={t("memory.forgotten")} value={writes.forgotten} />
            <StatCard
              label={t("memory.singleMemoryKeywords")}
              value={formatRate(health.singleMemoryKeywordRate)}
              hint={t("memory.duplicateSuspectsHint", {
                rate: formatRate(writes.duplicateSuspectRate),
              })}
            />
          </div>
        </section>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="flex flex-col gap-2">
            <SectionLabel>
              {t("memory.recentZeroResults", { count: lookup.recentZeroResultQueries.length })}
            </SectionLabel>
            {lookup.recentZeroResultQueries.length === 0 ? (
              <Card padding="sm" className="flex items-center gap-2 text-small text-fg-muted">
                <SearchX className="size-4 text-fg-faint" />
                {t("memory.noZeroResults", { days })}
              </Card>
            ) : (
              <Card padding="sm" className="flex flex-wrap gap-1.5">
                {lookup.recentZeroResultQueries.map((q) => (
                  <Badge key={q} tone="neutral" className="font-mono">
                    {q}
                  </Badge>
                ))}
              </Card>
            )}
          </section>

          <section className="flex flex-col gap-2">
            <SectionLabel>{t("memory.noisyMemories", { count: health.noisy.length })}</SectionLabel>
            {health.noisy.length === 0 ? (
              <Card padding="sm" className="flex items-center gap-2 text-small text-fg-muted">
                <AlertTriangle className="size-4 text-fg-faint" />
                {t("memory.noNoisyMemories")}
              </Card>
            ) : (
              <ListGroup>
                {health.noisy.map((m) => (
                  <ListRow
                    key={m.hash}
                    onClick={() => onOpenMemory(m.hash)}
                    title={m.title}
                    meta={
                      <span className="font-mono text-micro text-fg-faint">
                        {m.hash} · {m.keywords.join(", ")}
                      </span>
                    }
                    trailing={
                      <Badge tone="warning" className="font-mono">
                        {t("memory.noisyHits", { count: m.found })}
                      </Badge>
                    }
                  />
                ))}
              </ListGroup>
            )}
          </section>
        </div>

        <section className="flex flex-col gap-2">
          <SectionLabel>
            {t("memory.dormantMemories", { count: health.dormant.length })}
          </SectionLabel>
          {health.dormant.length === 0 ? (
            <Card padding="sm" className="flex items-center gap-2 text-small text-fg-muted">
              <EyeOff className="size-4 text-fg-faint" />
              {t("memory.noDormantMemories", { days })}
            </Card>
          ) : (
            <ListGroup>
              {health.dormant.map((m) => (
                <ListRow
                  key={m.hash}
                  onClick={() => onOpenMemory(m.hash)}
                  leading={<BookOpen className="size-3.5 text-fg-faint" />}
                  title={m.title}
                  meta={
                    <span className="font-mono text-micro text-fg-faint">
                      {m.hash} · {m.keywords.join(", ")}
                    </span>
                  }
                  trailing={
                    <RelativeTime
                      at={m.updatedAt}
                      className="font-mono text-micro text-fg-faint tabular-nums"
                    />
                  }
                />
              ))}
            </ListGroup>
          )}
        </section>
      </div>
    </PageBody>
  );
}
