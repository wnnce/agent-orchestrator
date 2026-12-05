import { useEffect, useState } from "react";
import { formatCountdown, formatDateTime, formatDuration, formatTimeAgo } from "@/lib/formatters";
import { useLocale } from "@/lib/i18n";
import { usePreferences } from "@/lib/preferences";
import { useNow } from "@/lib/useNow";

interface TimeTextProps {
  className?: string;
  title?: string;
}

function TimeText({ className, title, children }: TimeTextProps & { children: string }) {
  return (
    <span className={className ? `tabular-nums ${className}` : "tabular-nums"} title={title}>
      {children}
    </span>
  );
}

/** A duration: fixed once known, ticking every second while running. */
export function LiveDuration({
  startedAt,
  finishedAt,
  durationMs,
  running = false,
  ...textProps
}: TimeTextProps & {
  startedAt?: string | undefined;
  finishedAt?: string | undefined;
  durationMs?: number | undefined;
  running?: boolean;
}) {
  const start = Date.parse(startedAt ?? "");
  if (Number.isFinite(durationMs)) {
    return <TimeText {...textProps}>{formatDuration(durationMs)}</TimeText>;
  }
  if (finishedAt !== undefined) {
    return <TimeText {...textProps}>{formatDuration(Date.parse(finishedAt) - start)}</TimeText>;
  }
  if (running && Number.isFinite(start)) return <ElapsedTime {...textProps} start={start} />;
  return <TimeText {...textProps}>-</TimeText>;
}

function ElapsedTime({ start, ...textProps }: TimeTextProps & { start: number }) {
  const now = useNow(1_000) ?? Date.now();
  return <TimeText {...textProps}>{formatDuration(Math.max(0, now - start))}</TimeText>;
}

export function LiveCountdown({
  targetAt,
  ...props
}: TimeTextProps & { targetAt?: string | undefined; unit?: "seconds" | "minutes" }) {
  const target = Date.parse(targetAt ?? "");
  if (!Number.isFinite(target)) return <TimeText {...props}>-</TimeText>;
  return <Countdown key={target} target={target} {...props} />;
}

function Countdown({
  target,
  unit = "seconds",
  ...textProps
}: TimeTextProps & { target: number; unit?: "seconds" | "minutes" }) {
  useLocale();
  const [expired, setExpired] = useState(() => target <= Date.now());
  const now = useNow(1_000, !expired) ?? Date.now();
  const remainingMs = expired ? 0 : target - now;

  useEffect(() => {
    if (remainingMs <= 0 && !expired) setExpired(true);
  }, [remainingMs, expired]);

  return <TimeText {...textProps}>{formatCountdown(remainingMs, unit)}</TimeText>;
}

/** "5m ago" (or exact timestamp when preferred), refreshed every 30s; the other format is in title. */
export function RelativeTime({ at, ...textProps }: TimeTextProps & { at?: string | undefined }) {
  useLocale();
  const { preferences } = usePreferences();
  const valid = Number.isFinite(Date.parse(at ?? ""));
  const isAbsolute = preferences.timeDisplay === "absolute";
  const now = useNow(30_000, valid && !isAbsolute) ?? Date.now();
  const exact = formatDateTime(at);
  if (!valid) return <TimeText {...textProps}>-</TimeText>;
  if (isAbsolute) {
    return (
      <TimeText title={formatTimeAgo(at, now)} {...textProps}>
        {exact}
      </TimeText>
    );
  }
  return (
    <TimeText title={exact} {...textProps}>
      {formatTimeAgo(at, now)}
    </TimeText>
  );
}
