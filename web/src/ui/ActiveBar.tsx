import { m } from "motion/react";
import { transition } from "@/lib/motion";

/** Gliding 2px vertical active indicator for borderless sidebar navigation lists. */
export function ActiveBar({ layoutId }: { layoutId: string }) {
  return (
    <m.span
      layoutId={layoutId}
      transition={transition.spring}
      className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-fg"
    />
  );
}
