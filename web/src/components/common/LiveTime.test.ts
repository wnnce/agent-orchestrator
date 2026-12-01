import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { formatCountdown, formatTimeAgo } from "../../utils/formatters";
import { LiveCountdown, LiveDuration, RelativeTime } from "./LiveTime";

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

test("countdowns keep the existing units and become due only at the deadline", () => {
  expect(formatCountdown(61_000, "seconds")).toBe("in 1m 1s");
  expect(formatCountdown(100, "seconds")).toBe("in 1s");
  expect(formatCountdown(0, "seconds")).toBe("due now");
  expect(formatCountdown(3_600_001, "minutes")).toBe("1h 1m 后");
  expect(formatCountdown(1, "minutes")).toBe("1m 后");
  expect(formatCountdown(0, "minutes")).toBe("即将触发");
  expect(renderToStaticMarkup(createElement(LiveCountdown, { targetAt: startedAt }))).toContain(
    ">due now<",
  );
  expect(renderToStaticMarkup(createElement(LiveCountdown, { targetAt: "invalid" }))).toContain(
    ">-<",
  );
});

test("relative time uses the supplied reference time and handles invalid timestamps", () => {
  const start = Date.parse(startedAt);
  expect(formatTimeAgo(startedAt, start + 4_999)).toBe("刚刚");
  expect(formatTimeAgo(startedAt, start + 5_000)).toBe("5 秒前");
  expect(formatTimeAgo(startedAt, start + 59_999)).toBe("59 秒前");
  expect(formatTimeAgo(startedAt, start + 60_000)).toBe("1 分钟前");
  expect(formatTimeAgo(startedAt, start + 3_600_000)).toBe("1 小时前");
  expect(formatTimeAgo(startedAt, start + 86_400_000)).toBe("1 天前");
  expect(renderToStaticMarkup(createElement(RelativeTime, { at: "invalid" }))).toContain(">-<");
});
