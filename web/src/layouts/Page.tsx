import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { buttonVariants } from "@/ui/Button";

/**
 * The single dynamic header bar inside the main workspace (48px on desktop, flush with the left
 * rail's top logo cell). Pages compose it freely with a leading switcher or back button, title,
 * inline metadata, desktop toolbar controls, and actions.
 */
export function PageHeader({
  title,
  meta,
  back,
  leading,
  toolbar,
  actions,
  className,
}: {
  title: ReactNode;
  /** Compact inline metadata beside the title (status badge, count, version, summary). */
  meta?: ReactNode;
  /** Back navigation for detail views; replaces `leading`. */
  back?: string;
  /** Leading control such as `<ProjectLead />` on top-level views. */
  leading?: ReactNode;
  /** Desktop-only controls embedded directly in the bar (search, filters, segmented controls). */
  toolbar?: ReactNode;
  /** Primary actions and panel toggles aligned to the right. */
  actions?: ReactNode;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <header
      className={cn(
        "sticky top-0 z-20 shrink-0 border-b border-border-subtle bg-canvas/95 pt-safe backdrop-blur-md lg:static lg:bg-canvas lg:pt-0 lg:backdrop-blur-none",
        className,
      )}
    >
      <div className="flex h-12 items-center gap-2 px-3 lg:gap-2.5 lg:px-4">
        {back ? (
          <Link
            to={back}
            aria-label={t("common.back")}
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "size-control-sm px-0")}
          >
            <ArrowLeft />
          </Link>
        ) : (
          leading && <div className="shrink-0">{leading}</div>
        )}

        <div className="flex min-w-0 flex-1 items-center gap-2">
          <h1 className="truncate text-title font-semibold tracking-tight text-fg lg:text-body">
            {title}
          </h1>
          {meta && (
            <div className="hidden min-w-0 items-center gap-2 truncate text-caption text-fg-muted sm:flex">
              {meta}
            </div>
          )}
        </div>

        {toolbar && <div className="hidden shrink-0 items-center gap-2 lg:flex">{toolbar}</div>}
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </div>
    </header>
  );
}

/** Mobile-only secondary filter/search strip rendered below `PageHeader`. */
export function PageSubbar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "flex shrink-0 flex-col gap-2 border-b border-border-subtle bg-canvas px-3.5 py-2.5 lg:hidden",
        className,
      )}
    >
      {children}
    </div>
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
          "mx-auto w-full px-3.5 py-3.5 pb-8 lg:px-5 lg:py-4",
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
