import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { ResizablePane } from "./ResizablePane";

/**
 * A list beside its selected item. Phones show one of the two, chosen by the route; desktop shows
 * both with a resizable left pane when `storageKey` is given.
 */
export function ListDetailLayout({
  list,
  detail,
  showDetail,
  listClassName,
  storageKey,
  defaultWidth = 300,
  minWidth = 220,
  maxWidth = 460,
}: {
  list: ReactNode;
  detail: ReactNode;
  showDetail: boolean;
  listClassName?: string;
  storageKey?: string;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
}) {
  const isDesktop = useIsDesktop();
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      {isDesktop && storageKey ? (
        <ResizablePane
          side="left"
          storageKey={storageKey}
          defaultWidth={defaultWidth}
          minWidth={minWidth}
          maxWidth={maxWidth}
          className={cn("bg-canvas", listClassName)}
        >
          {list}
        </ResizablePane>
      ) : (
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col lg:flex lg:max-w-sm lg:flex-none lg:basis-76 lg:border-r lg:border-border-subtle",
            showDetail ? "hidden" : "flex",
            listClassName,
          )}
        >
          {list}
        </div>
      )}
      <div
        className={cn("min-h-0 min-w-0 flex-1 flex-col", showDetail ? "flex" : "hidden lg:flex")}
      >
        {detail}
      </div>
    </div>
  );
}
