import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "@/lib/cn";
import { buttonVariants } from "@/ui/Button";

/**
 * A page's header: on phones a sticky bar with back or the project switcher, the title and up to
 * two actions; on desktop a toolbar row under the app's top bar.
 */
export function PageHeader({
  title,
  subtitle,
  back,
  leading,
  actions,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Where the back arrow goes; detail pages have one. */
  back?: string;
  /** Shown on phones in place of a back arrow, e.g. the project switcher. */
  leading?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "sticky top-0 z-20 shrink-0 border-b border-border-subtle bg-canvas/90 pt-safe backdrop-blur-md lg:static lg:bg-canvas lg:pt-0 lg:backdrop-blur-none",
        className,
      )}
    >
      <div className="flex min-h-14 items-center gap-2 px-2 lg:px-6">
        {back ? (
          <Link
            to={back}
            aria-label="Back"
            className={cn(buttonVariants({ variant: "ghost" }), "size-control shrink-0 px-0")}
          >
            <ArrowLeft />
          </Link>
        ) : (
          leading && <div className="shrink-0 lg:hidden">{leading}</div>
        )}
        <div className={cn("min-w-0 flex-1", !back && !leading && "pl-2 lg:pl-0")}>
          <h1 className="truncate text-title font-semibold text-fg lg:text-heading">{title}</h1>
          {subtitle && <div className="truncate text-small text-fg-muted">{subtitle}</div>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      </div>
    </header>
  );
}

/** A page's scrolling body. */
export function PageBody({
  children,
  className,
  width = "wide",
}: {
  children: ReactNode;
  className?: string;
  width?: "narrow" | "wide" | "full";
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div
        className={cn(
          "mx-auto w-full px-4 py-4 pb-8 lg:px-6 lg:py-6",
          width === "narrow" && "max-w-3xl",
          width === "wide" && "max-w-6xl",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** The frame of a routed page: header and body stacked in the available height. */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-0 min-w-0 flex-1 animate-page-in flex-col", className)}>
      {children}
    </div>
  );
}
