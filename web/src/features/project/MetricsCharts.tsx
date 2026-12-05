import { m } from "motion/react";
import { formatTokenCount } from "@/lib/formatters";
import { useI18n } from "@/lib/i18n";
import { transition } from "@/lib/motion";
import { Card, CardHeader } from "@/ui/Card";
import { Chart, type ChartOption, scaleColor } from "@/ui/Chart";
import { EmptyState } from "@/ui/EmptyState";
import type { MetricsView, ModelRankItem } from "./metricsModel";

function base(): Pick<ChartOption, "grid" | "tooltip" | "legend" | "textStyle"> {
  const text = scaleColor("ao-fg-muted");
  return {
    grid: { left: 8, right: 8, top: 36, bottom: 4, containLabel: true },
    tooltip: {
      trigger: "axis",
      axisPointer: {
        type: "line",
        lineStyle: { color: scaleColor("ao-border-strong"), width: 1, type: "dashed" },
      },
      backgroundColor: scaleColor("ao-surface-elevated"),
      borderColor: scaleColor("ao-border"),
      textStyle: { color: scaleColor("ao-fg"), fontSize: 12 },
    },
    legend: {
      top: 0,
      left: 0,
      icon: "circle",
      itemWidth: 7,
      itemHeight: 7,
      itemGap: 14,
      textStyle: { color: text, fontSize: 11 },
    },
    textStyle: { fontFamily: "inherit" },
  };
}

function axisStyle() {
  return {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: scaleColor("ao-fg-faint"), fontSize: 11 },
    splitLine: { lineStyle: { color: scaleColor("ao-border-subtle"), type: "dashed" as const } },
  };
}

function lineSeries({
  name,
  data,
  color,
  yAxisIndex,
}: {
  name: string;
  data: number[];
  color: string;
  yAxisIndex?: number;
}) {
  return {
    name,
    type: "line" as const,
    ...(yAxisIndex !== undefined ? { yAxisIndex } : {}),
    smooth: 0.25,
    showSymbol: false,
    symbol: "circle",
    symbolSize: 5,
    data,
    lineStyle: { color, width: 1.75 },
    itemStyle: { color },
    areaStyle: { color, opacity: 0.08 },
  };
}

const compact = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);

function ModelRanking({ items }: { items: readonly ModelRankItem[] }) {
  const { t } = useI18n();
  if (items.length === 0) {
    return (
      <EmptyState
        title={t("overview.noModelUsage")}
        description={t("overview.noModelUsageDescription")}
        className="py-10"
      />
    );
  }

  return (
    <div className="flex flex-col gap-3.5 px-4 pt-3 pb-4">
      {items.map((item) => {
        const cache =
          item.cacheHitRate !== null
            ? t("overview.modelCachePart", { rate: Math.round(item.cacheHitRate) })
            : "";
        const tooltip = t("overview.modelTooltip", {
          input: formatTokenCount(item.inputTokens),
          cached: formatTokenCount(item.cacheReadTokens),
          output: formatTokenCount(item.outputTokens),
          cache,
        });
        return (
          <div key={item.model} title={tooltip} className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate font-mono text-caption text-fg">{item.model}</span>
              <span className="shrink-0 font-mono text-caption tabular-nums">
                <span className="font-medium text-fg">{formatTokenCount(item.totalTokens)}</span>
                <span className="text-micro text-fg-faint">
                  {" "}
                  ·{" "}
                  {item.turnCount === 1
                    ? t("overview.turnCountOne", { count: item.turnCount })
                    : t("overview.turnsCount", { count: item.turnCount })}
                </span>
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <m.div
                initial={{ scaleX: 0 }}
                animate={{ scaleX: item.ratio }}
                transition={transition.slow}
                style={{ transformOrigin: "left" }}
                className="h-full rounded-full bg-accent"
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function MetricsCharts({ view }: { view: MetricsView }) {
  const { t } = useI18n();
  const tokens = (): ChartOption => ({
    ...base(),
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: view.days,
      ...axisStyle(),
      splitLine: { show: false },
    },
    yAxis: [
      {
        type: "value",
        ...axisStyle(),
        axisLabel: { ...axisStyle().axisLabel, formatter: compact },
      },
      {
        type: "value",
        max: 100,
        ...axisStyle(),
        splitLine: { show: false },
        axisLabel: { ...axisStyle().axisLabel, formatter: "{value}%" },
      },
    ],
    series: [
      lineSeries({
        name: t("overview.cachedInput"),
        data: view.tokens.cachedInput,
        color: scaleColor("blue-9"),
      }),
      lineSeries({
        name: t("overview.input"),
        data: view.tokens.input,
        color: scaleColor("indigo-9"),
      }),
      lineSeries({
        name: t("overview.output"),
        data: view.tokens.output,
        color: scaleColor("amber-9"),
      }),
      lineSeries({
        name: t("overview.cacheHit"),
        data: view.tokens.cacheHit,
        color: scaleColor("green-9"),
        yAxisIndex: 1,
      }),
    ],
  });

  const outcomes = (): ChartOption => ({
    ...base(),
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: view.days,
      ...axisStyle(),
      splitLine: { show: false },
    },
    yAxis: { type: "value", minInterval: 1, ...axisStyle() },
    series: [
      lineSeries({
        name: t("overview.tasksSucceeded"),
        data: view.outcomes.taskSuccess,
        color: scaleColor("green-9"),
      }),
      lineSeries({
        name: t("overview.runsCompleted"),
        data: view.outcomes.pipelineCompleted,
        color: scaleColor("indigo-9"),
      }),
      lineSeries({
        name: t("status.failed"),
        data: view.outcomes.failed,
        color: scaleColor("red-9"),
      }),
    ],
  });

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card padding="none" className="md:col-span-2">
        <CardHeader
          title={t("overview.tokens")}
          description={t("overview.tokensChartDescription")}
        />
        <Chart option={tokens} className="h-64 px-2 pb-2" />
      </Card>
      <Card padding="none">
        <CardHeader
          title={t("overview.outcomes")}
          description={t("overview.outcomesChartDescription")}
        />
        <Chart option={outcomes} className="px-2 pb-2" />
      </Card>
      <Card padding="none">
        <CardHeader
          title={t("overview.byModel")}
          description={t("overview.byModelChartDescription")}
        />
        <ModelRanking items={view.modelRanking} />
      </Card>
    </div>
  );
}
