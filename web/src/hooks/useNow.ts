import { useSyncExternalStore } from "react";

type ClockInterval = 1_000 | 30_000;
type ClockVisibility = Pick<
  Document,
  "visibilityState" | "addEventListener" | "removeEventListener"
>;

function scheduleTick(tick: () => void, intervalMs: number): () => void {
  const timer = setInterval(tick, intervalMs);
  return () => clearInterval(timer);
}

function createBucket(intervalMs: ClockInterval, schedule: typeof scheduleTick) {
  const listeners = new Set<() => void>();
  let now: number | undefined;
  let stop: (() => void) | undefined;

  function tick() {
    now = Date.now();
    for (const listener of listeners) listener();
  }

  return {
    listeners,
    getSnapshot: () => now,
    tick,
    start() {
      if (stop || listeners.size === 0) return;
      stop = schedule(tick, intervalMs);
      tick();
    },
    pause() {
      stop?.();
      stop = undefined;
    },
    reset() {
      now = undefined;
    },
  };
}

export function createClock(visibility: ClockVisibility | undefined, schedule = scheduleTick) {
  const buckets = { 1_000: createBucket(1_000, schedule), 30_000: createBucket(30_000, schedule) };
  let subscribers = 0;

  function syncVisibility() {
    for (const bucket of Object.values(buckets)) {
      if (visibility?.visibilityState === "hidden") bucket.pause();
      else bucket.start();
    }
  }

  function store(interval: ClockInterval) {
    const bucket = buckets[interval];
    return {
      getSnapshot: bucket.getSnapshot,
      subscribe(listener: () => void): () => void {
        if (subscribers++ === 0) {
          visibility?.addEventListener("visibilitychange", syncVisibility);
        }
        bucket.listeners.add(listener);
        if (bucket.listeners.size === 1) {
          if (visibility?.visibilityState === "hidden") bucket.tick();
          else bucket.start();
        }

        return () => {
          bucket.listeners.delete(listener);
          if (bucket.listeners.size === 0) {
            bucket.pause();
            bucket.reset();
          }
          if (--subscribers === 0) {
            visibility?.removeEventListener("visibilitychange", syncVisibility);
          }
        };
      },
    };
  }

  return { 1_000: store(1_000), 30_000: store(30_000) };
}

const clock = createClock(typeof document === "undefined" ? undefined : document);
const emptySnapshot = () => undefined;
const skipSubscription = () => () => {};

export function useNow(interval: ClockInterval, enabled = true): number | undefined {
  const store = clock[interval];
  return useSyncExternalStore(
    enabled ? store.subscribe : skipSubscription,
    enabled ? store.getSnapshot : emptySnapshot,
    emptySnapshot,
  );
}
