import { useEffect, useState } from "react";
import { useNow } from "../../hooks/useNow";
import { formatCountdown, formatDuration, formatTimeAgo } from "../../utils/formatters";

interface TimeTextProps {
  className?: string;
  title?: string;
}

interface LiveDurationProps extends TimeTextProps {
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  running?: boolean;
}

export function LiveDuration({
  startedAt,
  finishedAt,
  durationMs,
  running = false,
  ...textProps
}: LiveDurationProps) {
  const start = Date.parse(startedAt ?? "");
  if (Number.isFinite(durationMs)) {
    return <TimeText {...textProps}>{formatDuration(durationMs)}</TimeText>;
  }
  if (finishedAt !== undefined) {
    const elapsed = Date.parse(finishedAt) - start;
    return <TimeText {...textProps}>{formatDuration(elapsed)}</TimeText>;
  }
  if (running && Number.isFinite(start)) {
    return <ElapsedTime {...textProps} start={start} />;
  }
  return <TimeText {...textProps}>-</TimeText>;
}

function ElapsedTime({ start, ...textProps }: TimeTextProps & { start: number }) {
  const now = useNow(1_000) ?? Date.now();
  return <TimeText {...textProps}>{formatDuration(Math.max(0, now - start))}</TimeText>;
}

interface LiveCountdownProps extends TimeTextProps {
  targetAt?: string;
  unit?: "seconds" | "minutes";
}

export function LiveCountdown({ targetAt, ...props }: LiveCountdownProps) {
  const target = Date.parse(targetAt ?? "");
  if (!Number.isFinite(target)) return <TimeText {...props}>-</TimeText>;
  return <Countdown key={target} target={target} {...props} />;
}

function Countdown({
  target,
  unit = "seconds",
  ...textProps
}: TimeTextProps & { target: number; unit?: LiveCountdownProps["unit"] }) {
  const [expired, setExpired] = useState(() => target <= Date.now());
  const now = useNow(1_000, !expired) ?? Date.now();
  const remainingMs = expired ? 0 : target - now;

  useEffect(() => {
    if (remainingMs <= 0 && !expired) setExpired(true);
  }, [remainingMs, expired]);

  return <TimeText {...textProps}>{formatCountdown(remainingMs, unit)}</TimeText>;
}

export function RelativeTime({ at, ...textProps }: TimeTextProps & { at?: string }) {
  const now = useNow(30_000, Number.isFinite(Date.parse(at ?? ""))) ?? Date.now();
  return <TimeText {...textProps}>{formatTimeAgo(at, now)}</TimeText>;
}

function TimeText({ className, title, children }: TimeTextProps & { children: string }) {
  return (
    <span className={className ? `tabular-nums ${className}` : "tabular-nums"} title={title}>
      {children}
    </span>
  );
}
