import { AlertTriangle, BookOpen, EyeOff, SearchX } from "lucide-react";
import { useState } from "react";
import { PageBody } from "@/layouts/Page";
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
  const [days, setDays] = useState<Days>("30");
  const { data: metrics, isPending } = useMemoryMetrics(projectId, Number(days));

  if (isPending) return <Loading className="flex-1" label="Loading memory insights" />;
  if (!metrics) return <EmptyState className="flex-1" title="No metrics available" />;

  const { lookup, writes, health } = metrics;
  const totalReads = lookup.reads;
  const pathHint =
    totalReads > 0
      ? `Search ${lookup.readsBy.search} · Browse ${lookup.readsBy.browse} · Direct ${lookup.readsBy.direct}`
      : "No reads in period";

  return (
    <PageBody width="wide">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-title font-semibold text-fg">Memory insights</h2>
            <p className="text-small text-fg-muted">
              Agent lookup behavior, write volume, and memory pool health over the last {days} days.
            </p>
          </div>
          <SegmentedControl
            label="Metrics period"
            value={days}
            onValueChange={setDays}
            className="w-auto"
            items={[
              { value: "7", label: "7d" },
              { value: "30", label: "30d" },
              { value: "90", label: "90d" },
            ]}
          />
        </div>

        <section className="flex flex-col gap-2">
          <SectionLabel>Pool & Usage</SectionLabel>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="Active memories"
              value={health.memories.active}
              hint={`${health.memories.archived} archived · ${health.categories} cat · ${health.keywords} kw`}
            />
            <StatCard
              label="Turns using memory"
              value={lookup.turns}
              hint={`${lookup.searches} searches · ${lookup.browses.root + lookup.browses.category + lookup.browses.keyword} browses`}
            />
            <StatCard label="Reads" value={lookup.reads} hint={pathHint} />
            <StatCard
              label="Search adoption"
              value={formatRate(lookup.searchAdoptionRate)}
              hint={`Zero-result rate: ${formatRate(lookup.zeroResultRate)}`}
            />
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <SectionLabel>Writes & Hygiene</SectionLabel>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Created" value={writes.created} />
            <StatCard label="Updated" value={writes.updated} />
            <StatCard label="Forgotten" value={writes.forgotten} />
            <StatCard
              label="Single-memory keywords"
              value={formatRate(health.singleMemoryKeywordRate)}
              hint={`Duplicate suspects: ${formatRate(writes.duplicateSuspectRate)}`}
            />
          </div>
        </section>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="flex flex-col gap-2">
            <SectionLabel>
              Recent zero-result searches ({lookup.recentZeroResultQueries.length})
            </SectionLabel>
            {lookup.recentZeroResultQueries.length === 0 ? (
              <Card padding="sm" className="flex items-center gap-2 text-small text-fg-muted">
                <SearchX className="size-4 text-fg-faint" />
                No zero-result searches in the last {days} days.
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
            <SectionLabel>Noisy memories ({health.noisy.length})</SectionLabel>
            {health.noisy.length === 0 ? (
              <Card padding="sm" className="flex items-center gap-2 text-small text-fg-muted">
                <AlertTriangle className="size-4 text-fg-faint" />
                No memories matched ≥5 searches without being read.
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
                        {m.found} hits, 0 reads
                      </Badge>
                    }
                  />
                ))}
              </ListGroup>
            )}
          </section>
        </div>

        <section className="flex flex-col gap-2">
          <SectionLabel>Dormant memories ({health.dormant.length})</SectionLabel>
          {health.dormant.length === 0 ? (
            <Card padding="sm" className="flex items-center gap-2 text-small text-fg-muted">
              <EyeOff className="size-4 text-fg-faint" />
              Every active memory was browsed, found, or read in the last {days} days.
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
