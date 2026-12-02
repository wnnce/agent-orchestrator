import { LayoutGroup, m } from "motion/react";
import { Tabs as T } from "radix-ui";
import { type ReactNode, useId } from "react";
import { cn } from "@/lib/cn";
import { transition } from "@/lib/motion";

export interface TabItem<V extends string> {
  value: V;
  label: ReactNode;
  count?: number;
}

/** Underlined tabs over panels; the content goes in `TabPanel`s. */
export function Tabs<V extends string>({
  value,
  onValueChange,
  items,
  children,
  className,
  listClassName,
}: {
  value: V;
  onValueChange: (value: V) => void;
  items: TabItem<V>[];
  children: ReactNode;
  className?: string;
  listClassName?: string;
}) {
  const id = useId();
  return (
    <T.Root
      value={value}
      onValueChange={(next) => onValueChange(next as V)}
      className={cn("flex min-h-0 flex-col", className)}
    >
      <LayoutGroup id={id}>
        <T.List
          className={cn(
            "flex shrink-0 [scrollbar-width:none] gap-1 overflow-x-auto border-b border-border-subtle px-2",
            listClassName,
          )}
        >
          {items.map((item) => (
            <T.Trigger
              key={item.value}
              value={item.value}
              className="relative flex h-control shrink-0 cursor-pointer items-center gap-1.5 px-3 text-small font-medium text-fg-muted outline-none hover:text-fg focus-visible:text-fg data-[state=active]:text-fg"
            >
              {item.label}
              {item.count !== undefined && (
                <span className="rounded-full bg-muted px-1.5 text-caption text-fg-muted tabular-nums">
                  {item.count}
                </span>
              )}
              {item.value === value && (
                <m.span
                  layoutId="tab-indicator"
                  transition={transition.spring}
                  className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent"
                />
              )}
            </T.Trigger>
          ))}
        </T.List>
      </LayoutGroup>
      {children}
    </T.Root>
  );
}

export function TabPanel({
  value,
  children,
  className,
}: {
  value: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <T.Content
      value={value}
      className={cn("min-h-0 flex-1 overflow-y-auto outline-none", className)}
    >
      {children}
    </T.Content>
  );
}
