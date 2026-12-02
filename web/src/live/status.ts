import { useSyncExternalStore } from "react";

let connected = false;
const listeners = new Set<() => void>();

/** Whether the project event stream is connected; queries only poll while it is not. */
export function isLiveConnected(): boolean {
  return connected;
}

export function setLiveConnected(next: boolean): void {
  if (connected === next) return;
  connected = next;
  for (const listener of listeners) listener();
}

export function useLiveConnected(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => connected,
    () => false,
  );
}

/** A `refetchInterval` that polls every `ms` only while the event stream is down. */
export function pollWhenOffline(ms: number): () => number | false {
  return () => (connected ? false : ms);
}
