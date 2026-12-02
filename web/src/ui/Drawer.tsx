import type { ReactNode } from "react";
import { Drawer as V } from "vaul";
import { cn } from "@/lib/cn";

/** A draggable bottom sheet for phones: panels, pickers and secondary detail. */
export function Drawer({
  open,
  onOpenChange,
  title,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <V.Root open={open} onOpenChange={onOpenChange}>
      <V.Portal>
        <V.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <V.Content
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-xl border border-border-subtle bg-surface pb-safe outline-none",
            className,
          )}
        >
          <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border" />
          <V.Title className="px-5 pt-3 pb-2 text-title font-semibold text-fg">{title}</V.Title>
          <V.Description className="sr-only">{title}</V.Description>
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        </V.Content>
      </V.Portal>
    </V.Root>
  );
}
