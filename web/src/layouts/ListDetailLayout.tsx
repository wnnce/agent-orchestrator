import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A list beside its selected item. Phones show one of the two, chosen by the route; desktop shows
 * both. `showDetail` is whether the route names an item.
 */
export function ListDetailLayout({
  list,
  detail,
  showDetail,
  listClassName,
}: {
  list: ReactNode;
  detail: ReactNode;
  showDetail: boolean;
  listClassName?: string;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col lg:flex lg:max-w-sm lg:flex-none lg:basis-80 lg:border-r lg:border-border-subtle xl:basis-96",
          showDetail ? "hidden" : "flex",
          listClassName,
        )}
      >
        {list}
      </div>
      <div
        className={cn("min-h-0 min-w-0 flex-1 flex-col", showDetail ? "flex" : "hidden lg:flex")}
      >
        {detail}
      </div>
    </div>
  );
}
