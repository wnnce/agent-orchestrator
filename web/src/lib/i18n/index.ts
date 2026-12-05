import { useSyncExternalStore } from "react";
import { readStored, writeStored } from "../storage";
import { en, type MessageKey } from "./en";
import { zh } from "./zh";

export type { MessageKey };
export type Locale = "en" | "zh";
export type MessageParams = Record<string, string | number>;

export const LOCALE_KEY = "locale";
export const SUPPORTED_LOCALES: readonly Locale[] = ["en", "zh"];

const MESSAGES: Record<Locale, Record<MessageKey, string>> = { en, zh };

function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "zh";
}

export function detectBrowserLocale(): Locale {
  if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
    if (navigator.language.toLowerCase().startsWith("zh")) return "zh";
  }
  return "en";
}

function readInitialLocale(): Locale {
  const stored = readStored<unknown>(LOCALE_KEY, null);
  if (isLocale(stored)) return stored;
  return detectBrowserLocale();
}

function applyDocumentLang(locale: Locale): void {
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = locale;
  }
}

let currentLocale: Locale = readInitialLocale();
applyDocumentLang(currentLocale);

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
    if (event.key !== null && event.key !== `ao:${LOCALE_KEY}`) return;
    currentLocale = readInitialLocale();
    applyDocumentLang(currentLocale);
    notify();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(next: Locale): void {
  if (!isLocale(next)) return;
  currentLocale = next;
  writeStored(LOCALE_KEY, next);
  applyDocumentLang(next);
  notify();
}

/** Reloads locale from storage / navigator (useful in tests). */
export function reloadLocale(): Locale {
  currentLocale = readInitialLocale();
  applyDocumentLang(currentLocale);
  notify();
  return currentLocale;
}

export function tFor(locale: Locale, key: MessageKey, params?: MessageParams): string {
  const template = MESSAGES[locale][key] ?? MESSAGES.en[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

export function t(key: MessageKey, params?: MessageParams): string {
  return tFor(currentLocale, key, params);
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocale, () => "en");
}

export function useI18n(): {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: MessageKey, params?: MessageParams) => string;
} {
  const locale = useLocale();
  return {
    locale,
    setLocale,
    t: (key: MessageKey, params?: MessageParams) => tFor(locale, key, params),
  };
}
