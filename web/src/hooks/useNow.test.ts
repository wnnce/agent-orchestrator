import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { createClock } from "./useNow";

class Visibility extends EventTarget {
  visibilityState: DocumentVisibilityState = "visible";

  change(state: DocumentVisibilityState) {
    this.visibilityState = state;
    this.dispatchEvent(new Event("visibilitychange"));
  }
}

let now: number;
let timers: Map<() => void, number>;

beforeEach(() => {
  now = 100;
  timers = new Map();
  spyOn(Date, "now").mockImplementation(() => now);
});

afterEach(() => {
  spyOn(Date, "now").mockRestore();
});

function schedule(tick: () => void, interval: number): () => void {
  timers.set(tick, interval);
  return () => timers.delete(tick);
}

test("same-frequency subscribers share a snapshot and timer, with independent clock buckets", () => {
  const visibility = new Visibility();
  const add = spyOn(visibility, "addEventListener");
  const remove = spyOn(visibility, "removeEventListener");
  const clock = createClock(visibility, schedule);
  const seconds = clock[1_000];
  const slow = clock[30_000];
  const first: number[] = [];
  const second: number[] = [];
  expect(timers.size).toBe(0);

  const releaseFirst = seconds.subscribe(() => first.push(seconds.getSnapshot()!));
  now = 200;
  const releaseSecond = seconds.subscribe(() => second.push(seconds.getSnapshot()!));
  const releaseSlow = slow.subscribe(() => {});
  expect(add).toHaveBeenCalledTimes(1);
  expect([...timers.values()]).toEqual([1_000, 30_000]);
  expect(seconds.getSnapshot()).toBe(100);
  expect(slow.getSnapshot()).toBe(200);

  now = 1_100;
  const [tickSeconds] = timers.keys();
  tickSeconds();
  expect(first).toEqual([100, 1_100]);
  expect(second).toEqual([1_100]);
  expect(slow.getSnapshot()).toBe(200);

  releaseFirst();
  expect(timers.size).toBe(2);
  releaseSecond();
  expect(timers.size).toBe(1);
  expect(remove).not.toHaveBeenCalled();
  releaseSlow();
  expect(timers.size).toBe(0);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(seconds.getSnapshot()).toBeUndefined();

  now = 3_000;
  const releaseRemount = seconds.subscribe(() => {});
  expect(seconds.getSnapshot()).toBe(3_000);
  releaseRemount();
});

test("hidden tabs can subscribe without timers and visible tabs catch up immediately", () => {
  const visibility = new Visibility();
  visibility.change("hidden");
  const clock = createClock(visibility, schedule);
  const seconds = clock[1_000];
  const slow = clock[30_000];
  const secondsSeen: number[] = [];
  const slowSeen: number[] = [];
  const releaseSeconds = seconds.subscribe(() => secondsSeen.push(seconds.getSnapshot()!));
  expect(seconds.getSnapshot()).toBe(100);
  expect(timers.size).toBe(0);

  now = 10_000;
  visibility.change("visible");
  expect(secondsSeen).toEqual([100, 10_000]);
  const releaseSlow = slow.subscribe(() => slowSeen.push(slow.getSnapshot()!));
  expect(timers.size).toBe(2);

  visibility.change("hidden");
  now = 70_000;
  expect(timers.size).toBe(0);
  expect(seconds.getSnapshot()).toBe(10_000);
  expect(slow.getSnapshot()).toBe(10_000);
  visibility.change("visible");
  visibility.change("visible");
  expect(timers.size).toBe(2);
  expect(secondsSeen).toEqual([100, 10_000, 70_000]);
  expect(slowSeen).toEqual([10_000, 70_000]);

  releaseSeconds();
  releaseSlow();
  expect(timers.size).toBe(0);
});
