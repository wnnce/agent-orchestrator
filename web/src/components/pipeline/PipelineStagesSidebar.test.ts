import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PipelineNodeRunRecord, PipelineNodeSnapshot } from "../../types";
import { PipelineStagesSidebar } from "./PipelineStagesSidebar";

const timestamp = "2026-01-01T00:00:00Z";
const nodes: PipelineNodeSnapshot[] = ["Review", "Build", "Publish"].map((name) => ({
  id: name.toLowerCase(),
  name,
  executor: "ts",
  gate: "auto",
  allowPrev: false,
  prevTargets: [],
  maxLoops: 0,
  allowFinish: false,
}));

function attempt(nodeId: string, number: number, sequence: number): PipelineNodeRunRecord {
  return {
    nodeId,
    nodeRunId: `${nodeId}-${number}`,
    runId: "run",
    projectId: "project",
    pipelineId: "pipeline",
    attempt: number,
    sequence,
    executorType: "ts",
    status: "completed",
    inputContext: {},
    stepState: { steps: {}, waits: {} },
    pollCount: 0,
    reminderSent: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

const nodeRuns = [attempt("build", 2, 3), attempt("review", 1, 1), attempt("build", 1, 2)];

let container: HTMLElement;
let root: Root;
let previousActEnvironment: boolean | undefined;

beforeEach(() => {
  GlobalRegistrator.register();
  previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(async () => {
  try {
    act(() => root.unmount());
  } finally {
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    await GlobalRegistrator.unregister();
  }
});

function render(overrides: Partial<ComponentProps<typeof PipelineStagesSidebar>> = {}) {
  act(() =>
    root.render(
      createElement(PipelineStagesSidebar, {
        nodes,
        nodeRuns,
        runStatus: "running",
        currentNodeId: "build",
        isOverviewSelected: false,
        sseConnected: true,
        runTiming: { startedAt: timestamp, running: false },
        onSelectOverview: () => {},
        onSelectNodeRun: () => {},
        onSelectUnreachedNode: () => {},
        ...overrides,
      }),
    ),
  );
}

function stage(name: string) {
  const label = container.querySelector(`[title="${name} (${name.toLowerCase()})"]`);
  if (!label) throw new Error(`Missing stage ${name}`);
  const row = label.closest("li")!;
  return {
    navigate: label.closest("button")!,
    toggle: row.querySelector<HTMLButtonElement>("button[aria-expanded]"),
    attempts: [...row.querySelectorAll<HTMLButtonElement>("ul button")],
  };
}

test("shows stages in snapshot order and defaults to expanding only stages with history", () => {
  render();

  const labels = container.querySelectorAll('ul[aria-label="执行阶段"] > li > div [title$=")"]');
  expect([...labels].map((label) => label.textContent)).toEqual(["Review", "Build", "Publish"]);
  expect(stage("Publish").toggle).toBeNull();
  expect(stage("Review").toggle?.getAttribute("aria-expanded")).toBe("false");
  expect(stage("Review").attempts).toHaveLength(0);
  expect(stage("Build").toggle?.getAttribute("aria-expanded")).toBe("true");
  expect(stage("Build").attempts.map((button) => button.textContent)).toEqual(["#1-", "#2-"]);
});

test("toggles each stage independently and keeps navigation on the selected attempt", () => {
  const onSelectNodeRun = mock();
  const onSelectUnreachedNode = mock();
  const onSelectOverview = mock();
  render({
    onSelectNodeRun,
    onSelectUnreachedNode,
    onSelectOverview,
    selectedNodeRunId: "build-1",
  });

  expect(stage("Build").attempts[0]?.getAttribute("aria-current")).toBe("true");
  act(() => stage("Build").toggle!.click());
  expect(stage("Build").toggle?.getAttribute("aria-expanded")).toBe("false");
  expect(stage("Build").attempts).toHaveLength(0);
  expect(stage("Build").navigate.getAttribute("aria-current")).toBe("true");
  expect(onSelectNodeRun).not.toHaveBeenCalled();

  act(() => stage("Review").toggle!.click());
  expect(stage("Review").toggle?.getAttribute("aria-expanded")).toBe("true");
  expect(stage("Review").attempts).toHaveLength(1);
  expect(stage("Build").attempts).toHaveLength(0);
  act(() => stage("Review").attempts[0]!.click());
  act(() => stage("Build").navigate.click());
  act(() => stage("Build").toggle!.click());
  act(() => stage("Build").attempts[0]!.click());
  expect(onSelectNodeRun.mock.calls).toEqual([["review-1"], ["build-2"], ["build-1"]]);
  expect(stage("Review").toggle?.getAttribute("aria-expanded")).toBe("true");

  act(() => stage("Publish").navigate.click());
  expect(onSelectUnreachedNode).toHaveBeenCalledWith("publish");
  const end = [...container.querySelectorAll("button")].find((button) =>
    button.textContent?.startsWith("04End"),
  );
  act(() => end!.click());
  expect(onSelectOverview).toHaveBeenCalledTimes(1);
});

test("refreshing an active run keeps manual expansion choices and shows new attempts on reopening", () => {
  render({ activeNodeRunId: "build-2", selectedNodeRunId: "build-2" });
  act(() => stage("Build").toggle!.click());
  act(() => stage("Review").toggle!.click());

  const retry = { ...attempt("build", 3, 4), status: "running" as const };
  render({
    nodeRuns: [...nodeRuns, retry],
    activeNodeRunId: retry.nodeRunId,
    selectedNodeRunId: retry.nodeRunId,
  });
  expect(stage("Build").toggle?.getAttribute("aria-expanded")).toBe("false");
  expect(stage("Build").attempts).toHaveLength(0);
  expect(stage("Build").navigate.getAttribute("aria-current")).toBe("true");
  expect(stage("Review").toggle?.getAttribute("aria-expanded")).toBe("true");
  act(() => stage("Build").toggle!.click());
  expect(stage("Build").attempts.map((button) => button.textContent)).toEqual([
    "#1-",
    "#2-",
    "#3active-",
  ]);
  expect(stage("Build").attempts[2]?.getAttribute("aria-current")).toBe("true");
});
