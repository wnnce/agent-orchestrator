import { type BarSeriesOption, BarChart, type LineSeriesOption, LineChart } from "echarts/charts";
import {
  type GridComponentOption,
  GridComponent,
  type LegendComponentOption,
  LegendComponent,
  type TooltipComponentOption,
  TooltipComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import { useTheme } from "@/lib/theme";

echarts.use([
  BarChart,
  LineChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  CanvasRenderer,
]);

export type ChartOption = echarts.ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | LegendComponentOption
>;

/** Reads a color scale step's current value (e.g. `indigo-9`), so charts follow the theme. */
export function scaleColor(step: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${step}`).trim();
}

/** An ECharts canvas that fills its width and redraws when its size or the theme changes. */
export function Chart({
  option,
  className,
}: {
  option: (theme: "light" | "dark") => ChartOption;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const { resolved } = useTheme();

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const instance = echarts.init(element, undefined, { renderer: "canvas" });
    chart.current = instance;
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption(option(resolved), { notMerge: true, lazyUpdate: true });
  }, [option, resolved]);

  return <div ref={ref} className={cn("h-56 w-full", className)} />;
}
