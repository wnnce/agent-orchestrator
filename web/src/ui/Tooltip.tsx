import { Tooltip as T } from "radix-ui";
import type { ReactNode } from "react";

export const TooltipProvider = T.Provider;

/** A hint on hover; touch screens never show it, so it must never hold anything essential. */
export function Tooltip({
  content,
  side = "bottom",
  children,
}: {
  content: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  children: ReactNode;
}) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          className="z-60 rounded-sm bg-fg px-2 py-1 text-caption text-canvas data-[state=closed]:animate-fade-out data-[state=delayed-open]:animate-fade-in pointer-coarse:hidden"
        >
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
