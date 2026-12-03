import type { ReactNode } from "react";
import { useSearchParams } from "react-router";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { Drawer } from "@/ui/Drawer";
import { ResizablePane } from "./ResizablePane";

/**
 * Whether the phone panel `name` is open. It lives in the URL (`?panel=name`), so the back button
 * closes it.
 */
export function usePanel(name: string): [boolean, (open: boolean) => void] {
  const [params, setParams] = useSearchParams();
  const open = params.get("panel") === name;
  const setOpen = (next: boolean) => {
    if (next === open) return;
    const updated = new URLSearchParams(params);
    if (next) updated.set("panel", name);
    else updated.delete("panel");
    setParams(updated, { replace: !next });
  };
  return [open, setOpen];
}

/**
 * Secondary detail beside the main content on desktop (collapsible & resizable), and a bottom
 * drawer on phones that the page opens with `usePanel(name)`.
 */
export function ResponsivePanel({
  name,
  title,
  desktopOpen = true,
  defaultWidth = 360,
  minWidth = 280,
  maxWidth = 560,
  children,
  className,
}: {
  name: string;
  title: ReactNode;
  desktopOpen?: boolean;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  children: ReactNode;
  className?: string;
}) {
  const isDesktop = useIsDesktop();
  const [open, setOpen] = usePanel(name);

  if (isDesktop) {
    return (
      <ResizablePane
        side="right"
        storageKey={`panel:${name}:w`}
        defaultWidth={defaultWidth}
        minWidth={minWidth}
        maxWidth={maxWidth}
        open={desktopOpen}
        label={typeof title === "string" ? title : undefined}
        className={className}
      >
        {children}
      </ResizablePane>
    );
  }
  return (
    <Drawer open={open} onOpenChange={setOpen} title={title} className="h-[88dvh]">
      <div className="flex h-full min-h-0 flex-col">{children}</div>
    </Drawer>
  );
}
