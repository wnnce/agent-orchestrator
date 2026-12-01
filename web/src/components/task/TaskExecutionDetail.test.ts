import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskExecutionRecord } from "../../types";
import { TaskExecutionDetail } from "./TaskExecutionDetail";

const execution: TaskExecutionRecord = {
  executionId: "execution",
  projectId: "project",
  taskId: "task",
  taskKey: "task",
  taskType: "ts",
  status: "success",
  startedAt: "2026-01-01T00:00:00Z",
};

test.each([
  ["0ms", { durationMs: 0 }],
  ["1m 1s", { finishedAt: "2026-01-01T00:01:01Z" }],
  ["-", {}],
] as const)("task audit records show a static duration of %s", (label, timing) => {
  const markup = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(TaskExecutionDetail, { execution: { ...execution, ...timing } }),
    ),
  );

  expect(markup).toContain(`<span class="tabular-nums">${label}</span>`);
});
