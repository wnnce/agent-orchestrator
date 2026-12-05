import { X } from "lucide-react";
import { Dialog as D } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { IconButton } from "./IconButton";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons, right-aligned on desktop and full width on phones. */
  footer?: ReactNode;
  className?: string;
}

/**
 * A modal: a bottom sheet on phones, a centered panel on desktop. Focus, Escape and scroll
 * locking come from Radix.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: DialogProps) {
  const { t } = useI18n();
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-overlay data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in" />
        <D.Content
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-xl border border-border-subtle bg-surface pb-safe shadow-xl outline-none",
            "data-[state=closed]:animate-slide-down data-[state=open]:animate-slide-up",
            "lg:inset-x-auto lg:top-1/2 lg:bottom-auto lg:left-1/2 lg:max-h-[85dvh] lg:w-full lg:max-w-lg lg:-translate-x-1/2 lg:-translate-y-1/2 lg:rounded-lg lg:pb-0",
            "lg:data-[state=closed]:animate-zoom-out lg:data-[state=open]:animate-zoom-in",
            className,
          )}
        >
          <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border lg:hidden" />
          <div className="flex items-start justify-between gap-3 px-5 pt-3 lg:pt-5">
            <div className="min-w-0">
              <D.Title className="text-title font-semibold text-fg">{title}</D.Title>
              {description ? (
                <D.Description className="mt-1 text-small text-fg-muted">
                  {description}
                </D.Description>
              ) : (
                <D.Description className="sr-only">{title}</D.Description>
              )}
            </div>
            <D.Close asChild>
              <IconButton
                label={t("common.close")}
                icon={<X />}
                size="sm"
                tooltip={false}
                className="-mr-2"
              />
            </D.Close>
          </div>
          {children && <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>}
          {footer && (
            <div className="flex flex-col-reverse gap-2 border-t border-border-subtle px-5 py-3 lg:flex-row lg:justify-end [&>*]:w-full lg:[&>*]:w-auto">
              {footer}
            </div>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
