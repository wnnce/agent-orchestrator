import { ChevronRight } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type ReactNode, useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { transition } from "@/lib/motion";
import { CopyButton } from "./CopyButton";

/**
 * Compact collapsible card: crisp single-line height (~28px) when collapsed so dense tool
 * timelines stay tight, expanding smoothly for detailed inspection.
 */
export function Collapsible({
  icon,
  title,
  trailing,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  children,
  className,
  headerClassName,
  bodyClassName,
}: {
  icon?: ReactNode;
  title: ReactNode;
  trailing?: ReactNode | ((open: boolean) => ReactNode);
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
  className?: string;
  headerClassName?: string;
  bodyClassName?: string;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const open = controlledOpen ?? uncontrolledOpen;
  const toggle = () => {
    const next = !open;
    setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  return (
    <div
      className={cn("overflow-hidden rounded-sm border border-border-subtle bg-surface", className)}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className={cn(
          "flex min-h-7 w-full cursor-pointer items-center gap-1.5 px-2.5 py-1 text-left text-caption text-fg-muted transition-colors outline-none select-none hover:bg-surface-hover/50 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset",
          headerClassName,
        )}
      >
        <ChevronRight
          className={cn(
            "size-3 shrink-0 text-fg-faint transition-transform duration-150",
            open && "rotate-90 text-fg-muted",
          )}
        />
        {icon && <span className="shrink-0 [&_svg]:size-3.5">{icon}</span>}
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {typeof trailing === "function" ? trailing(open) : trailing}
      </button>
      <AnimatePresence initial={false}>
        {open && children && (
          <m.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={transition.collapse}
            className="overflow-hidden"
          >
            <div className={cn("border-t border-border-subtle px-3 py-2.5", bodyClassName)}>
              {children}
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Collapsible formatted JSON block with one-click copy, used across inspector panels. */
export function JsonCollapsible({
  title,
  value,
  hideWhenEmpty = true,
}: {
  title: string;
  value: unknown;
  hideWhenEmpty?: boolean;
}) {
  const { t } = useI18n();
  if (
    hideWhenEmpty &&
    (value === null ||
      value === undefined ||
      (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0))
  ) {
    return null;
  }
  const text = JSON.stringify(value, null, 2);
  return (
    <Collapsible title={<span className="font-mono text-caption">{title}</span>}>
      <div className="relative">
        <div className="absolute top-0 right-0">
          <CopyButton text={text} label={t("ui.copyItem", { name: title.toLowerCase() })} />
        </div>
        <pre className="max-h-72 overflow-auto pr-8 font-mono text-caption whitespace-pre-wrap text-fg-muted select-text">
          {text}
        </pre>
      </div>
    </Collapsible>
  );
}
