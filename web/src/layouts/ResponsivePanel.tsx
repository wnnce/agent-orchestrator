import type { ReactNode } from "react";
import { useSearchParams } from "react-router";
import { cn } from "@/lib/cn";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { Drawer } from "@/ui/Drawer";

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
 * Secondary detail beside the main content on desktop, and a bottom drawer on phones that the
 * page opens with `usePanel(name)`.
 */
export function ResponsivePanel({
  name,
  title,
  desktopOpen = true,
  children,
  className,
}: {
  name: string;
  title: ReactNode;
  desktopOpen?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const isDesktop = useIsDesktop();
  const [open, setOpen] = usePanel(name);

  if (isDesktop) {
    if (!desktopOpen) return null;
    return (
      <aside
        aria-label={typeof title === "string" ? title : undefined}
        className={cn(
          "flex w-96 shrink-0 animate-fade-in flex-col border-l border-border-subtle bg-surface",
          className,
        )}
      >
        {children}
      </aside>
    );
  }
  return (
    <Drawer open={open} onOpenChange={setOpen} title={title} className="h-[88dvh]">
      <div className="flex h-full min-h-0 flex-col">{children}</div>
    </Drawer>
  );
}
