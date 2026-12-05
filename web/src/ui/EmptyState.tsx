import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 px-6 py-12 text-center",
        className,
      )}
    >
      {icon && (
        <div className="mb-1 flex size-12 items-center justify-center rounded-xl bg-muted text-fg-muted [&_svg]:size-5">
          {icon}
        </div>
      )}
      <p className="text-body font-medium text-fg">{title}</p>
      {description && <p className="max-w-sm text-small text-fg-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <Loader2
      aria-label={t("common.loading")}
      className={cn("size-4 animate-spin text-fg-muted", className)}
    />
  );
}

/** A centered spinner for a region still loading its first data. */
export function Loading({ label, className }: { label?: string; className?: string }) {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        "flex flex-1 items-center justify-center gap-2 py-12 text-small text-fg-muted",
        className,
      )}
    >
      <Spinner />
      {label ?? t("common.loading")}
    </div>
  );
}
