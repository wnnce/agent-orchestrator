import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import type { StatusLook } from "./status";

export const badgeVariants = cva(
  "inline-flex max-w-full shrink-0 items-center gap-1.5 truncate rounded-sm border px-1.5 py-0.5 text-micro font-medium",
  {
    variants: {
      tone: {
        accent: "border-accent-line/50 bg-accent-soft text-accent-text",
        warning: "border-warning-line/50 bg-warning-soft text-warning-text",
        success: "border-success-line/50 bg-success-soft text-success-text",
        danger: "border-danger-line/50 bg-danger-soft text-danger-text",
        purple: "border-purple-line/50 bg-purple-soft text-purple-text",
        neutral: "border-border bg-muted text-fg-muted",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export function Badge({
  tone,
  className,
  ...props
}: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

const DOT = {
  accent: "bg-accent-solid",
  warning: "bg-warning-solid",
  success: "bg-success-solid",
  danger: "bg-danger-solid",
  purple: "bg-purple-solid",
  neutral: "bg-neutral-solid",
} as const;

export function StatusDot({ look, className }: { look: StatusLook; className?: string }) {
  const { t } = useI18n();
  return (
    <span
      role="img"
      aria-label={t(look.labelKey)}
      className={cn("relative inline-flex size-2 shrink-0 rounded-full", DOT[look.tone], className)}
    >
      {look.live && (
        <span
          className={cn("absolute inset-0 animate-ping rounded-full opacity-60", DOT[look.tone])}
        />
      )}
    </span>
  );
}

/** The one way a status is shown: a dot and its label in the status's tone. */
export function StatusBadge({ look, className }: { look: StatusLook; className?: string }) {
  const { t } = useI18n();
  return (
    <Badge tone={look.tone} className={className}>
      <StatusDot look={look} className="size-1.5" />
      {t(look.labelKey)}
    </Badge>
  );
}
