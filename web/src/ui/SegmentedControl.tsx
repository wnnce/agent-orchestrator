import { LayoutGroup, m } from "motion/react";
import { useId } from "react";
import { cn } from "@/lib/cn";
import { transition } from "@/lib/motion";
import type { TabItem } from "./Tabs";

/** A compact single choice, e.g. a status filter on a list. Scrolls sideways when narrow. */
export function SegmentedControl<V extends string>({
  value,
  onValueChange,
  items,
  className,
  label,
}: {
  value: V;
  onValueChange: (value: V) => void;
  items: TabItem<V>[];
  className?: string;
  label: string;
}) {
  const id = useId();
  return (
    <LayoutGroup id={id}>
      <fieldset
        className={cn(
          "flex max-w-full [scrollbar-width:none] gap-0.5 overflow-x-auto rounded-md bg-muted p-0.5",
          className,
        )}
      >
        <legend className="sr-only">{label}</legend>
        {items.map((item) => {
          const selected = item.value === value;
          return (
            <button
              key={item.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onValueChange(item.value)}
              className={cn(
                "relative flex h-control-sm flex-1 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-sm px-3 text-small font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-focus",
                selected ? "text-fg" : "text-fg-muted hover:text-fg",
              )}
            >
              {selected && (
                <m.span
                  layoutId="segment"
                  transition={transition.spring}
                  className="absolute inset-0 rounded-sm bg-surface shadow-sm"
                />
              )}
              <span className="relative">{item.label}</span>
              {item.count !== undefined && (
                <span className="relative text-caption text-fg-faint tabular-nums">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </fieldset>
    </LayoutGroup>
  );
}
