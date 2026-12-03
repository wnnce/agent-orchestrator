import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** Label and value pairs, one per row. */
export function KeyValue({
  items,
  className,
}: {
  items: readonly (readonly [label: string, value: ReactNode])[];
  className?: string;
}) {
  return (
    <dl className={cn("flex flex-col divide-y divide-border-subtle text-small", className)}>
      {items.map(([label, value]) => (
        <div
          key={label}
          className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0"
        >
          <dt className="shrink-0 text-fg-muted">{label}</dt>
          <dd className="min-w-0 text-right break-words text-fg">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
