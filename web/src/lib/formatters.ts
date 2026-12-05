import { t } from "./i18n";

export interface TokenUsage {
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

export function formatTokenCount(count?: number | null): string {
  if (count === undefined || count === null || !Number.isFinite(count)) return "0";
  const abs = Math.abs(count);
  if (abs >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(Math.trunc(count));
}

/** Share of input tokens served from cache, in percent, or null without input. */
export function cacheHitRate(usage: TokenUsage): number | null {
  const totalInput = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  if (totalInput <= 0) return null;
  return Math.round((usage.cacheReadTokens / totalInput) * 100);
}

export function formatDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "-";
  if (ms < 1000) return `${ms}ms`;
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ${sec % 60}s`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

export function formatDateTime(iso?: string | null): string {
  const time = Date.parse(iso ?? "");
  if (!Number.isFinite(time)) return "-";
  const d = new Date(time);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatTimeAgo(iso: string | undefined, now: number): string {
  const time = Date.parse(iso ?? "");
  if (!Number.isFinite(time)) return "-";
  const sec = Math.floor((now - time) / 1000);
  if (sec < 5) return t("time.justNow");
  if (sec < 60) return t("time.secondsAgo", { count: sec });
  const min = Math.floor(sec / 60);
  if (min < 60) return t("time.minutesAgo", { count: min });
  const hours = Math.floor(min / 60);
  if (hours < 24) return t("time.hoursAgo", { count: hours });
  return t("time.daysAgo", { count: Math.floor(hours / 24) });
}

export function formatCountdown(remainingMs: number, unit: "seconds" | "minutes"): string {
  if (remainingMs <= 0) return t("time.dueNow");
  if (unit === "minutes") {
    const minutes = Math.ceil(remainingMs / 60_000);
    if (minutes < 60) return t("time.inMinutes", { minutes });
    const rest = minutes % 60;
    return rest > 0
      ? t("time.inHoursMinutes", { hours: Math.floor(minutes / 60), minutes: rest })
      : t("time.inHours", { hours: minutes / 60 });
  }
  const seconds = Math.max(1, Math.round(remainingMs / 1000));
  if (seconds < 60) return t("time.inSeconds", { seconds });
  const rest = seconds % 60;
  return rest > 0
    ? t("time.inMinutesSeconds", { minutes: Math.floor(seconds / 60), seconds: rest })
    : t("time.inMinutes", { minutes: seconds / 60 });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function shortId(id: string, length = 8): string {
  const underscore = id.indexOf("_");
  const body = underscore >= 0 ? id.slice(underscore + 1) : id;
  return body.slice(0, length);
}
