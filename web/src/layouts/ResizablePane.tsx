import { AnimatePresence, m } from "motion/react";
import { type ReactNode, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { transition } from "@/lib/motion";
import { readStored, writeStored } from "@/lib/storage";

export interface ResizablePaneProps {
  side: "left" | "right";
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  open?: boolean;
  label?: string;
  className?: string;
  children: ReactNode;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Desktop collapsible & pointer-resizable side pane. Persists width in localStorage and
 * animates smoothly when opened or closed.
 */
export function ResizablePane({
  side,
  storageKey,
  defaultWidth,
  minWidth,
  maxWidth,
  open = true,
  label,
  className,
  children,
}: ResizablePaneProps) {
  const { t } = useI18n();
  const [width, setWidth] = useState(() =>
    clamp(readStored(storageKey, defaultWidth), minWidth, maxWidth),
  );
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ x: number; width: number } | null>(null);
  const widthRef = useRef(width);

  const commitWidth = (next: number, persist = false) => {
    const clamped = clamp(next, minWidth, maxWidth);
    widthRef.current = clamped;
    setWidth(clamped);
    if (persist) writeStored(storageKey, clamped);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLHRElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    startRef.current = { x: e.clientX, width: widthRef.current };
    setDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLHRElement>) => {
    const start = startRef.current;
    if (!start) return;
    const delta = side === "left" ? e.clientX - start.x : start.x - e.clientX;
    commitWidth(Math.round(start.width + delta));
  };

  const endDrag = (e: React.PointerEvent<HTMLHRElement>) => {
    if (!startRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    startRef.current = null;
    setDragging(false);
    writeStored(storageKey, widthRef.current);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLHRElement>) => {
    const step = e.shiftKey ? 40 : 16;
    const grow = side === "left" ? "ArrowRight" : "ArrowLeft";
    const shrink = side === "left" ? "ArrowLeft" : "ArrowRight";
    if (e.key === grow) {
      e.preventDefault();
      commitWidth(widthRef.current + step, true);
    } else if (e.key === shrink) {
      e.preventDefault();
      commitWidth(widthRef.current - step, true);
    } else if (e.key === "Home") {
      e.preventDefault();
      commitWidth(defaultWidth, true);
    }
  };

  return (
    <AnimatePresence initial={false}>
      {open && (
        <m.aside
          aria-label={label}
          initial={{ width: 0, opacity: 0 }}
          animate={{ width, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={dragging ? { duration: 0 } : transition.collapse}
          className={cn(
            "relative flex shrink-0 flex-col overflow-hidden bg-surface",
            side === "left" ? "border-r border-border-subtle" : "border-l border-border-subtle",
            className,
          )}
        >
          <div style={{ width }} className="flex h-full min-h-0 flex-col">
            {children}
          </div>
          <hr
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={t("ui.resizePane", { label: label ?? t("ui.panel") })}
            aria-valuemin={minWidth}
            aria-valuemax={maxWidth}
            aria-valuenow={width}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={() => commitWidth(defaultWidth, true)}
            onKeyDown={onKeyDown}
            className={cn(
              "absolute inset-y-0 z-10 m-0 h-full w-1.5 cursor-col-resize border-0 bg-transparent transition-colors outline-none",
              side === "left" ? "-right-0.5" : "-left-0.5",
              dragging ? "bg-fg" : "hover:bg-border-strong/60 focus-visible:bg-fg",
            )}
          />
        </m.aside>
      )}
    </AnimatePresence>
  );
}
