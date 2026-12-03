import type { ProjectMetrics } from "@/api/types";

export interface ModelRankItem {
  model: string;
  totalTokens: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  turnCount: number;
  cacheHitRate: number | null;
  /** Width ratio (0..1) relative to the top model's token usage. */
  ratio: number;
}

export interface MetricsView {
  days: string[];
  tokens: {
    cachedInput: number[];
    input: number[];
    output: number[];
    cacheHit: number[];
  };
  outcomes: {
    taskSuccess: number[];
    pipelineCompleted: number[];
    failed: number[];
  };
  modelRanking: ModelRankItem[];
}

const MAX_RANKED_MODELS = 8;
const MIN_VISIBLE_RATIO = 0.015;

/** Shapes raw project metrics into ready-to-render chart series and model rankings. */
export function buildMetricsView(metrics: ProjectMetrics): MetricsView {
  const days: string[] = [];
  const cachedInput: number[] = [];
  const input: number[] = [];
  const output: number[] = [];
  const cacheHit: number[] = [];
  const taskSuccess: number[] = [];
  const pipelineCompleted: number[] = [];
  const failed: number[] = [];

  for (const point of metrics.daily) {
    days.push(point.date.slice(5));
    cachedInput.push(point.cacheReadTokens);
    input.push(point.inputTokens + point.cacheWriteTokens);
    output.push(point.outputTokens);
    cacheHit.push(point.cacheHitRate ?? 0);
    taskSuccess.push(point.taskSuccess);
    pipelineCompleted.push(point.pipelineCompleted);
    failed.push(point.taskFailed + point.pipelineFailed);
  }

  const ranked = metrics.byModel
    .toSorted((a, b) => b.totalTokens - a.totalTokens)
    .slice(0, MAX_RANKED_MODELS);
  const maxTokens = ranked[0]?.totalTokens ?? 0;

  const modelRanking: ModelRankItem[] = ranked.map((item) => ({
    model: item.model,
    totalTokens: item.totalTokens,
    inputTokens: item.inputTokens + item.cacheWriteTokens,
    cacheReadTokens: item.cacheReadTokens,
    outputTokens: item.outputTokens,
    turnCount: item.turnCount,
    cacheHitRate: item.cacheHitRate,
    ratio:
      maxTokens > 0 && item.totalTokens > 0
        ? Math.max(item.totalTokens / maxTokens, MIN_VISIBLE_RATIO)
        : 0,
  }));

  return {
    days,
    tokens: { cachedInput, input, output, cacheHit },
    outcomes: { taskSuccess, pipelineCompleted, failed },
    modelRanking,
  };
}
