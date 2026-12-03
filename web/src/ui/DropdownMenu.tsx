import { DropdownMenu as M } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/** A menu of actions behind a trigger, e.g. the `⋯` of a row or page. */
export function DropdownMenu({
  trigger,
  items,
  align = "end",
  side = "bottom",
}: {
  trigger: ReactNode;
  items: (MenuItem | "separator")[];
  align?: "start" | "end";
  side?: "top" | "right" | "bottom" | "left";
}) {
  return (
    <M.Root>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content
          align={align}
          side={side}
          sideOffset={6}
          className="z-50 min-w-44 overflow-hidden rounded-md border border-border-subtle bg-surface p-1 shadow-lg data-[state=closed]:animate-fade-out data-[state=open]:animate-zoom-in"
        >
          {items.map((item, index) =>
            item === "separator" ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity
              <M.Separator key={`sep-${index}`} className="my-1 h-px bg-border-subtle" />
            ) : (
              <M.Item
                key={item.label}
                disabled={item.disabled}
                onSelect={item.onSelect}
                className={cn(
                  "flex h-control cursor-pointer items-center gap-2 rounded-sm px-2.5 text-small outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-surface-hover [&_svg]:size-3.5",
                  item.danger ? "text-danger-text" : "text-fg",
                )}
              >
                {item.icon}
                {item.label}
              </M.Item>
            ),
          )}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
