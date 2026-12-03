import { ChevronRight, Search, WrapText } from "lucide-react";
import { useDeferredValue, useState } from "react";
import type { LogLevel } from "@/api/types";
import { cn } from "@/lib/cn";
import { useInView } from "@/lib/useInView";
import { CopyButton } from "./CopyButton";
import { EmptyState, Spinner } from "./EmptyState";
import { IconButton } from "./IconButton";
import { Input } from "./Input";
import { SegmentedControl } from "./SegmentedControl";

export interface LogEntry {
  key: string;
  level: LogLevel;
  message: string;
  fields?: Record<string, unknown> | undefined;
  createdAt: string;
}

export type LogLevelFilter = "all" | LogLevel;

const LEVEL_STYLE: Record<LogLevel, { tag: string; row: string }> = {
  debug: { tag: "text-fg-faint", row: "" },
  info: { tag: "text-fg-muted", row: "" },
  warn: { tag: "text-warning-text", row: "bg-warning-soft/50" },
  error: { tag: "text-danger-text", row: "bg-danger-soft/50" },
};

const pad2 = (n: number) => String(n).padStart(2, "0");

function timeOf(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

function LogRow({ entry, wrap }: { entry: LogEntry; wrap: boolean }) {
  const [open, setOpen] = useState(false);
  const fields = entry.fields && Object.keys(entry.fields).length > 0 ? entry.fields : undefined;
  const style = LEVEL_STYLE[entry.level];
  return (
    <div
      className={cn(
        "px-3 py-1 transition-colors offscreen-skip hover:bg-surface-hover/60",
        style.row,
      )}
    >
      <button
        type="button"
        disabled={!fields}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-start gap-2.5 text-left font-mono enabled:cursor-pointer"
      >
        <span className="shrink-0 pt-0.5 text-micro text-fg-faint tabular-nums">
          {timeOf(entry.createdAt)}
        </span>
        <span className={cn("w-10 shrink-0 pt-0.5 text-micro font-medium uppercase", style.tag)}>
          {entry.level}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 text-caption leading-relaxed text-fg select-text",
            wrap ? "break-words whitespace-pre-wrap" : "truncate",
          )}
        >
          {entry.message}
        </span>
        {fields && (
          <ChevronRight
            className={cn(
              "mt-0.5 size-3.5 shrink-0 text-fg-faint transition-transform",
              open && "rotate-90",
            )}
          />
        )}
      </button>
      {open && fields && (
        <pre className="mt-1.5 overflow-x-auto rounded-sm border border-border-subtle bg-surface px-2.5 py-2 font-mono text-caption text-fg-muted select-text">
          {JSON.stringify(fields, null, 2)}
        </pre>
      )}
    </div>
  );
}

/** Terminal-like log stream with level filter, search, wrapping and paging. */
export function LogView({
  entries,
  level,
  onLevelChange,
  loading,
  hasMore,
  loadingMore,
  onLoadMore,
  emptyText = "No logs yet",
  className,
}: {
  entries: LogEntry[];
  level?: LogLevelFilter;
  onLevelChange?: (level: LogLevelFilter) => void;
  loading?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  emptyText?: string;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [wrap, setWrap] = useState(true);
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());
  const sentinel = useInView<HTMLDivElement>(
    () => onLoadMore?.(),
    Boolean(hasMore && !loadingMore),
  );

  const shown = deferredQuery
    ? entries.filter((e) => e.message.toLowerCase().includes(deferredQuery))
    : entries;
  const plain = shown.map((e) => `${e.createdAt} ${e.level.toUpperCase()} ${e.message}`).join("\n");

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-subtle px-3 py-1.5">
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-faint" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter logs…"
            className="h-control-sm pl-8 text-caption"
            aria-label="Search logs"
          />
        </div>
        {onLevelChange && (
          <SegmentedControl
            label="Log level"
            value={level ?? "all"}
            onValueChange={onLevelChange}
            items={[
              { value: "all", label: "All" },
              { value: "info", label: "Info" },
              { value: "warn", label: "Warn" },
              { value: "error", label: "Error" },
            ]}
          />
        )}
        <div className="flex items-center gap-0.5">
          <IconButton
            label={wrap ? "Don't wrap lines" : "Wrap lines"}
            icon={<WrapText />}
            size="sm"
            className={cn(wrap && "text-fg")}
            onClick={() => setWrap((v) => !v)}
          />
          <CopyButton text={plain} label="Copy logs" />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        ) : shown.length === 0 ? (
          <EmptyState title={entries.length === 0 ? emptyText : "No matching lines"} />
        ) : (
          <div className="py-1.5">
            {shown.map((entry) => (
              <LogRow key={entry.key} entry={entry} wrap={wrap} />
            ))}
          </div>
        )}
        {hasMore && (
          <div ref={sentinel} className="flex justify-center py-3">
            {loadingMore && <Spinner />}
          </div>
        )}
      </div>
    </div>
  );
}
