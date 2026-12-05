import { useSyncExternalStore } from "react";
import { readStored, writeStored } from "./storage";

export type SendKey = "enter" | "mod-enter";
export type TimeDisplay = "relative" | "absolute";

export interface Preferences {
  sendKey: SendKey;
  timeDisplay: TimeDisplay;
  expandReasoning: boolean;
}

export const PREFERENCES_KEY = "preferences";

export const DEFAULT_PREFERENCES: Preferences = {
  sendKey: "enter",
  timeDisplay: "relative",
  expandReasoning: false,
};

function sanitize(raw: unknown): Preferences {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFERENCES };
  const record = raw as Record<string, unknown>;
  return {
    sendKey:
      record.sendKey === "enter" || record.sendKey === "mod-enter"
        ? record.sendKey
        : DEFAULT_PREFERENCES.sendKey,
    timeDisplay:
      record.timeDisplay === "relative" || record.timeDisplay === "absolute"
        ? record.timeDisplay
        : DEFAULT_PREFERENCES.timeDisplay,
    expandReasoning:
      typeof record.expandReasoning === "boolean"
        ? record.expandReasoning
        : DEFAULT_PREFERENCES.expandReasoning,
  };
}

let current: Preferences = sanitize(readStored<unknown>(PREFERENCES_KEY, null));
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window === "undefined") {
    return () => listeners.delete(listener);
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== `ao:${PREFERENCES_KEY}`) return;
    current = sanitize(readStored<unknown>(PREFERENCES_KEY, null));
    notify();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function getPreferences(): Preferences {
  return current;
}

/** Reloads preferences from localStorage (used when storage changes externally or in tests). */
export function reloadPreferences(): Preferences {
  current = sanitize(readStored<unknown>(PREFERENCES_KEY, null));
  notify();
  return current;
}

export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
  const next = sanitize({ ...current, [key]: value });
  current = next;
  writeStored(PREFERENCES_KEY, next);
  notify();
}

export function resetPreferences(): void {
  current = { ...DEFAULT_PREFERENCES };
  writeStored(PREFERENCES_KEY, current);
  notify();
}

export function usePreferences(): {
  preferences: Preferences;
  setPreference: typeof setPreference;
  resetPreferences: typeof resetPreferences;
} {
  const preferences = useSyncExternalStore(subscribe, getPreferences, () => DEFAULT_PREFERENCES);
  return { preferences, setPreference, resetPreferences };
}
