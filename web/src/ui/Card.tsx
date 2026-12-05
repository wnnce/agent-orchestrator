import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

export type CardPadding = "none" | "sm" | "md";

/**
 * Shared surface, hover, selected, and focus-visible styles for cards across the app.
 * Interactive cards tint slightly on hover/selection instead of bleaching to canvas white,
 * and use a soft inset focus ring so scrolling lists never clip it.
 */
export const cardVariants = cva("rounded-md border", {
  variants: {
    padding: {
      none: "",
      sm: "p-3",
      md: "p-4",
    },
    interactive: {
      false: "border-border-subtle bg-surface",
      true: "cursor-pointer transition-colors duration-150 outline-none focus-visible:border-border-strong focus-visible:ring-2 focus-visible:ring-focus/20 focus-visible:ring-inset",
    },
    selected: {
      false: "",
      true: "",
    },
  },
  compoundVariants: [
    {
      interactive: true,
      selected: false,
      className: "border-border-subtle bg-surface hover:border-border hover:bg-surface-hover",
    },
    {
      interactive: true,
      selected: true,
      className: "border-border-strong/60 bg-surface-hover",
    },
  ],
  defaultVariants: {
    padding: "md",
    interactive: false,
    selected: false,
  },
});

export interface CardProps extends ComponentProps<"div">, VariantProps<typeof cardVariants> {}

export function Card({ padding, interactive, selected, className, ...props }: CardProps) {
  return (
    <div className={cn(cardVariants({ padding, interactive, selected }), className)} {...props} />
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
