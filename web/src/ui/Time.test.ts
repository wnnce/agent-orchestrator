import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { formatCountdown, formatTimeAgo } from "@/lib/formatters";
import { LiveCountdown, LiveDuration, RelativeTime } from "./Time";

const startedAt = "2026-01-01T00:00:00Z";
const finishedAt = "2026-01-01T00:01:01Z";

test("fixed durations, including zero, take precedence over timestamps", () => {
  expect(
    renderToStaticMarkup(
      createElement(LiveDuration, { startedAt, finishedAt, durationMs: 0, running: true }),
    ),
  ).toBe('<span class="tabular-nums">0ms</span>');
  expect(renderToStaticMarkup(createElement(LiveDuration, { startedAt, finishedAt }))).toContain(
    ">1m 1s<",
  );
});

test.each([
  {},
  { startedAt },
  { finishedAt },
  { startedAt: "invalid", running: true },
  { startedAt, finishedAt: "invalid", running: true },
  { startedAt: finishedAt, finishedAt: startedAt },
])("unavailable duration renders a placeholder (%j)", (props) => {
  expect(renderToStaticMarkup(createElement(LiveDuration, props))).toContain(">-<");
});

test("a live duration clamps a start in the future to zero", () => {
  const future = new Date(Date.now() + 60_000).toISOString();
  expect(
    renderToStaticMarkup(createElement(LiveDuration, { startedAt: future, running: true })),
  ).toContain(">0ms<");
});

test("countdowns use seconds or minutes and become due only at the deadline", () => {
  expect(formatCountdown(61_000, "seconds")).toBe("in 1m 1s");
  expect(formatCountdown(100, "seconds")).toBe("in 1s");
  expect(formatCountdown(0, "seconds")).toBe("due now");
  expect(formatCountdown(3_600_001, "minutes")).toBe("in 1h 1m");
  expect(formatCountdown(1, "minutes")).toBe("in 1m");
  expect(formatCountdown(0, "minutes")).toBe("due now");
  expect(renderToStaticMarkup(createElement(LiveCountdown, { targetAt: startedAt }))).toContain(
    ">due now<",
  );
  expect(renderToStaticMarkup(createElement(LiveCountdown, { targetAt: "invalid" }))).toContain(
    ">-<",
  );
});

test("relative time uses the supplied reference time and handles invalid timestamps", () => {
  const start = Date.parse(startedAt);
  expect(formatTimeAgo(startedAt, start + 4_999)).toBe("just now");
  expect(formatTimeAgo(startedAt, start + 5_000)).toBe("5s ago");
  expect(formatTimeAgo(startedAt, start + 59_999)).toBe("59s ago");
  expect(formatTimeAgo(startedAt, start + 60_000)).toBe("1m ago");
  expect(formatTimeAgo(startedAt, start + 3_600_000)).toBe("1h ago");
  expect(formatTimeAgo(startedAt, start + 86_400_000)).toBe("1d ago");
  expect(renderToStaticMarkup(createElement(RelativeTime, { at: "invalid" }))).toContain(">-<");
});
