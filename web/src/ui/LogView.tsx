import { ChevronRight, Search, WrapText } from "lucide-react";
import { useDeferredValue, useState } from "react";
import type { LogLevel } from "@/api/types";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/formatters";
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
  warn: { tag: "text-warning-text", row: "bg-warning-soft/60" },
  error: { tag: "text-danger-text", row: "bg-danger-soft/60" },
};

function timeOf(iso: string): string {
  return formatDateTime(iso).slice(6);
}

function LogRow({ entry, wrap }: { entry: LogEntry; wrap: boolean }) {
  const [open, setOpen] = useState(false);
  const fields = entry.fields && Object.keys(entry.fields).length > 0 ? entry.fields : undefined;
  const style = LEVEL_STYLE[entry.level];
  return (
    <div className={cn("border-b border-border-subtle px-3 py-1.5 offscreen-skip", style.row)}>
      <button
        type="button"
        disabled={!fields}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-start gap-2 text-left font-mono text-small enabled:cursor-pointer"
      >
        <span className="shrink-0 text-fg-faint tabular-nums">{timeOf(entry.createdAt)}</span>
        <span className={cn("w-10 shrink-0 font-semibold uppercase", style.tag)}>
          {entry.level}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 text-fg select-text",
            wrap ? "break-words whitespace-pre-wrap" : "truncate",
          )}
        >
          {entry.message}
        </span>
        {fields && (
          <ChevronRight
            className={cn(
              "mt-0.5 size-4 shrink-0 text-fg-faint transition-transform",
              open && "rotate-90",
            )}
          />
        )}
      </button>
      {open && fields && (
        <pre className="mt-1.5 overflow-x-auto rounded-sm bg-muted p-2 font-mono text-caption text-fg-muted select-text">
          {JSON.stringify(fields, null, 2)}
        </pre>
      )}
    </div>
  );
}

/** Log lines with a level filter, search, wrapping and paging; the list scrolls in its parent. */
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
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-subtle p-2">
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-faint" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search logs"
            className="h-control-sm pl-9"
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
        <IconButton
          label={wrap ? "Don't wrap lines" : "Wrap lines"}
          icon={<WrapText />}
          size="sm"
          className={cn(wrap && "text-accent-text")}
          onClick={() => setWrap((v) => !v)}
        />
        <CopyButton text={plain} label="Copy logs" />
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        ) : shown.length === 0 ? (
          <EmptyState title={entries.length === 0 ? emptyText : "No matching lines"} />
        ) : (
          shown.map((entry) => <LogRow key={entry.key} entry={entry} wrap={wrap} />)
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
