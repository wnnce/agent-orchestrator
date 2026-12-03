import { describe, expect, test } from "bun:test";
import type { ProjectMetrics } from "@/api/types";
import { buildMetricsView } from "./metricsModel";

function sampleMetrics(): ProjectMetrics {
  return {
    range: "7d",
    days: 2,
    tz: "UTC",
    since: "2026-12-01T00:00:00Z",
    generatedAt: "2026-12-03T00:00:00Z",
    summary: {
      turnCount: 3,
      inputTokens: 100,
      cacheReadTokens: 900,
      cacheWriteTokens: 50,
      outputTokens: 200,
      reasoningTokens: 0,
      totalTokens: 1250,
      cacheHitRate: 90,
      taskSuccess: 2,
      taskFailed: 1,
      taskTotal: 3,
      taskSuccessRate: 66.7,
      pipelineCompleted: 1,
      pipelineFailed: 1,
      pipelineTotal: 2,
    },
    daily: [
      {
        date: "2026-12-01",
        turnCount: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
        cacheHitRate: null,
        taskSuccess: 0,
        taskFailed: 0,
        pipelineCompleted: 0,
        pipelineFailed: 0,
      },
      {
        date: "2026-12-02",
        turnCount: 3,
        inputTokens: 100,
        cacheReadTokens: 900,
        cacheWriteTokens: 50,
        outputTokens: 200,
        reasoningTokens: 0,
        totalTokens: 1250,
        cacheHitRate: 90,
        taskSuccess: 2,
        taskFailed: 1,
        pipelineCompleted: 1,
        pipelineFailed: 1,
      },
    ],
    byModel: [
      {
        model: "small-model",
        turnCount: 1,
        inputTokens: 10,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 15,
        reasoningTokens: 0,
        totalTokens: 25,
        cacheHitRate: 0,
      },
      {
        model: "top-model",
        turnCount: 2,
        inputTokens: 90,
        cacheReadTokens: 900,
        cacheWriteTokens: 50,
        outputTokens: 185,
        reasoningTokens: 0,
        totalTokens: 1225,
        cacheHitRate: 90.9,
      },
    ],
    bySource: [],
  };
}

describe("buildMetricsView", () => {
  test("fills empty days with zero for cacheHit and aggregates daily series", () => {
    const view = buildMetricsView(sampleMetrics());
    expect(view.days).toEqual(["12-01", "12-02"]);
    expect(view.tokens).toEqual({
      cachedInput: [0, 900],
      input: [0, 150],
      output: [0, 200],
      cacheHit: [0, 90],
    });
    expect(view.outcomes).toEqual({
      taskSuccess: [0, 2],
      pipelineCompleted: [0, 1],
      failed: [0, 2],
    });
  });

  test("ranks models descending with top model at 100% ratio", () => {
    const view = buildMetricsView(sampleMetrics());
    expect(view.modelRanking.map((m) => m.model)).toEqual(["top-model", "small-model"]);
    expect(view.modelRanking[0]!.ratio).toBe(1);
    expect(view.modelRanking[1]!.ratio).toBeCloseTo(25 / 1225, 5);
  });
});
