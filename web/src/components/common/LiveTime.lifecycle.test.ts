import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LiveCountdown, LiveDuration } from "./LiveTime";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const start = Date.parse("2026-01-01T00:00:00Z");
const at = (elapsedMs: number) => new Date(start + elapsedMs).toISOString();

let container: HTMLElement;
let root: Root;
let schedule: ReturnType<typeof spyOn<typeof globalThis, "setInterval">>;
let cancel: ReturnType<typeof spyOn<typeof globalThis, "clearInterval">>;
let previousActEnvironment: boolean | undefined;

beforeEach(() => {
  GlobalRegistrator.register();
  previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  setSystemTime(new Date(start));
  container = document.createElement("div");
  root = createRoot(container);
  schedule = spyOn(globalThis, "setInterval");
  cancel = spyOn(globalThis, "clearInterval");
});

afterEach(async () => {
  try {
    act(() => root.unmount());
  } finally {
    schedule.mockRestore();
    cancel.mockRestore();
    setSystemTime(undefined);
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    await GlobalRegistrator.unregister();
  }
});

function tick(elapsedMs: number, intervalIndex = 0) {
  act(() => {
    setSystemTime(new Date(start + elapsedMs));
    const [callback] = schedule.mock.calls[intervalIndex];
    callback();
  });
}

test("a countdown releases the clock at its deadline and resubscribes for a new target", () => {
  act(() => root.render(createElement(LiveCountdown, { targetAt: at(2_000) })));
  expect(container.textContent).toBe("in 2s");
  expect(schedule).toHaveBeenCalledTimes(1);
  expect(schedule.mock.calls[0][1]).toBe(1_000);

  tick(1_000);
  expect(container.textContent).toBe("in 1s");
  expect(cancel).not.toHaveBeenCalled();

  tick(2_000);
  expect(container.textContent).toBe("due now");
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledWith(schedule.mock.results[0].value);

  act(() => root.render(createElement(LiveCountdown, { targetAt: at(5_000) })));
  expect(container.textContent).toBe("in 3s");
  expect(schedule).toHaveBeenCalledTimes(2);

  tick(3_000, 1);
  expect(container.textContent).toBe("in 2s");
  expect(cancel).toHaveBeenCalledTimes(1);
});

test.each([{ finishedAt: at(2_000) }, { durationMs: 2_000 }])(
  "live duration releases the clock when its duration becomes fixed (%j)",
  (terminalTiming) => {
    const timing = { startedAt: at(0), running: true };
    act(() => root.render(createElement(LiveDuration, timing)));
    expect(container.textContent).toBe("0ms");
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(schedule.mock.calls[0][1]).toBe(1_000);

    tick(1_000);
    expect(container.textContent).toBe("1s");
    expect(cancel).not.toHaveBeenCalled();

    act(() => root.render(createElement(LiveDuration, { ...timing, ...terminalTiming })));
    expect(container.textContent).toBe("2s");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith(schedule.mock.results[0].value);
    expect(schedule).toHaveBeenCalledTimes(1);
  },
);
