import type { ProjectMetrics } from "@/api/types";
import { Card, CardHeader } from "@/ui/Card";
import { Chart, type ChartOption, scaleColor } from "@/ui/Chart";

function base(): Pick<ChartOption, "grid" | "tooltip" | "legend" | "textStyle"> {
  const text = scaleColor("slate-11");
  return {
    grid: { left: 8, right: 8, top: 36, bottom: 4, containLabel: true },
    tooltip: {
      trigger: "axis",
      backgroundColor: scaleColor("slate-2"),
      borderColor: scaleColor("slate-6"),
      textStyle: { color: scaleColor("slate-12"), fontSize: 12 },
    },
    legend: {
      top: 0,
      left: 0,
      icon: "roundRect",
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: text, fontSize: 12 },
    },
    textStyle: { fontFamily: "inherit" },
  };
}

function axisStyle() {
  return {
    axisLine: { lineStyle: { color: scaleColor("slate-6") } },
    axisLabel: { color: scaleColor("slate-10"), fontSize: 11 },
    splitLine: { lineStyle: { color: scaleColor("slate-4") } },
  };
}

const day = (date: string) => date.slice(5);
const compact = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);

export default function MetricsCharts({ metrics }: { metrics: ProjectMetrics }) {
  const days = metrics.daily.map((d) => day(d.date));

  const tokens = (): ChartOption => ({
    ...base(),
    xAxis: { type: "category", data: days, ...axisStyle(), splitLine: { show: false } },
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
      {
        name: "Cached input",
        type: "bar",
        stack: "t",
        data: metrics.daily.map((d) => d.cacheReadTokens),
        itemStyle: { color: scaleColor("indigo-6") },
      },
      {
        name: "Input",
        type: "bar",
        stack: "t",
        data: metrics.daily.map((d) => d.inputTokens + d.cacheWriteTokens),
        itemStyle: { color: scaleColor("indigo-9") },
      },
      {
        name: "Output",
        type: "bar",
        stack: "t",
        data: metrics.daily.map((d) => d.outputTokens),
        itemStyle: { color: scaleColor("amber-9"), borderRadius: [3, 3, 0, 0] },
      },
      {
        name: "Cache hit",
        type: "line",
        yAxisIndex: 1,
        smooth: true,
        symbol: "none",
        data: metrics.daily.map((d) => d.cacheHitRate),
        lineStyle: { color: scaleColor("green-9"), width: 2 },
        itemStyle: { color: scaleColor("green-9") },
      },
    ],
  });

  const outcomes = (): ChartOption => ({
    ...base(),
    xAxis: { type: "category", data: days, ...axisStyle(), splitLine: { show: false } },
    yAxis: { type: "value", minInterval: 1, ...axisStyle() },
    series: [
      {
        name: "Tasks succeeded",
        type: "bar",
        stack: "o",
        data: metrics.daily.map((d) => d.taskSuccess),
        itemStyle: { color: scaleColor("green-9") },
      },
      {
        name: "Runs completed",
        type: "bar",
        stack: "o",
        data: metrics.daily.map((d) => d.pipelineCompleted),
        itemStyle: { color: scaleColor("indigo-9") },
      },
      {
        name: "Failed",
        type: "bar",
        stack: "o",
        data: metrics.daily.map((d) => d.taskFailed + d.pipelineFailed),
        itemStyle: { color: scaleColor("red-9"), borderRadius: [3, 3, 0, 0] },
      },
    ],
  });

  const models = metrics.byModel.toSorted((a, b) => a.totalTokens - b.totalTokens).slice(-6);
  const byModel = (): ChartOption => ({
    ...base(),
    legend: { show: false },
    grid: { left: 8, right: 24, top: 8, bottom: 4, containLabel: true },
    tooltip: { ...base().tooltip, axisPointer: { type: "shadow" } },
    xAxis: {
      type: "value",
      ...axisStyle(),
      axisLabel: { ...axisStyle().axisLabel, formatter: compact },
    },
    yAxis: {
      type: "category",
      data: models.map((m) => m.model),
      ...axisStyle(),
      splitLine: { show: false },
    },
    series: [
      {
        name: "Tokens",
        type: "bar",
        data: models.map((m) => m.totalTokens),
        itemStyle: { color: scaleColor("indigo-9"), borderRadius: [0, 3, 3, 0] },
      },
    ],
  });

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="md:col-span-2">
        <CardHeader
          title="Tokens"
          description="Per day, with the share of input served from cache."
        />
        <Chart option={tokens} className="h-64 px-2 pb-2" />
      </Card>
      <Card>
        <CardHeader title="Outcomes" description="Task executions and pipeline runs per day." />
        <Chart option={outcomes} className="px-2 pb-2" />
      </Card>
      <Card>
        <CardHeader title="By model" description="Total tokens in the range." />
        <Chart option={byModel} className="px-2 pb-2" />
      </Card>
    </div>
  );
}
