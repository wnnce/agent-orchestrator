import { ChevronRight } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";

/** Rows grouped on one surface with hairline separators. */
export function ListGroup({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "divide-y divide-border-subtle overflow-hidden rounded-md border border-border-subtle bg-surface",
        className,
      )}
      {...props}
    />
  );
}

export interface ListRowProps {
  leading?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
  /** Buttons or a menu; they stay clickable on a row that links somewhere. */
  actions?: ReactNode;
  to?: string;
  onClick?: () => void;
  active?: boolean;
  chevron?: boolean;
  className?: string;
}

/** The standard row: status on the left, title and metadata, and time or an arrow on the right. */
export function ListRow({
  leading,
  title,
  meta,
  trailing,
  actions,
  to,
  onClick,
  active,
  chevron = Boolean(to) && !actions,
  className,
}: ListRowProps) {
  const { t } = useI18n();
  const interactive = Boolean(to || onClick);
  const hit =
    "absolute inset-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset";
  return (
    <div
      className={cn(
        "group relative flex min-h-12 w-full items-center gap-3 px-3.5 py-2 text-left lg:min-h-10 lg:py-1.5",
        interactive && "transition-colors hover:bg-surface-hover has-[>a:active]:bg-surface-active",
        active && "bg-surface-elevated hover:bg-surface-elevated",
        className,
      )}
    >
      {to ? (
        <Link to={to} className={hit} aria-current={active ? "page" : undefined}>
          <span className="sr-only">{typeof title === "string" ? title : t("common.open")}</span>
        </Link>
      ) : onClick ? (
        <button type="button" onClick={onClick} className={hit}>
          <span className="sr-only">{typeof title === "string" ? title : t("common.open")}</span>
        </button>
      ) : null}
      {leading && (
        <div className="pointer-events-none flex shrink-0 items-center self-start pt-1.5">
          {leading}
        </div>
      )}
      <div className="pointer-events-none min-w-0 flex-1">
        <div className="truncate text-body font-medium text-fg">{title}</div>
        {meta && <div className="mt-0.5 truncate text-small text-fg-muted">{meta}</div>}
      </div>
      {trailing && (
        <div className="pointer-events-none flex shrink-0 items-center gap-2 text-small text-fg-muted">
          {trailing}
        </div>
      )}
      {actions && <div className="relative flex shrink-0 items-center">{actions}</div>}
      {chevron && <ChevronRight className="pointer-events-none size-4 shrink-0 text-fg-faint" />}
    </div>
  );
}
