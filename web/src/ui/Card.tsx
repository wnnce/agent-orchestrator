import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

export type CardPadding = "none" | "sm" | "md";

const CARD_PADDING: Record<CardPadding, string> = {
  none: "",
  sm: "p-3",
  md: "p-4",
};

export function Card({
  padding = "md",
  className,
  ...props
}: ComponentProps<"div"> & { padding?: CardPadding }) {
  return (
    <div
      className={cn(
        "rounded-md border border-border-subtle bg-surface",
        CARD_PADDING[padding],
        className,
      )}
      {...props}
    />
  );
}

/** A card's title row with optional trailing actions. */
export function CardHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start justify-between gap-3 px-4 pt-4", className)}>
      <div className="min-w-0">
        <h3 className="text-title font-semibold text-fg">{title}</h3>
        {description && <p className="mt-0.5 text-small text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </div>
  );
}

/** A small uppercase heading over a group of rows or fields. */
export function SectionLabel({ className, ...props }: ComponentProps<"h4">) {
  return (
    <h4
      className={cn(
        "px-1 text-caption font-semibold tracking-wide text-fg-muted uppercase",
        className,
      )}
      {...props}
    />
  );
}
