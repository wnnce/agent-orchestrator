import { Maximize2, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { Dialog as D } from "radix-ui";
import { type ReactNode, useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { IconButton } from "./IconButton";

const STEPS = [0.5, 0.75, 1, 1.5, 2, 3];

/**
 * Shows a diagram or image inline with native scrolling, and full screen with zoom steps. Panning
 * is the browser's own scroll, which works the same with a mouse, a trackpad and a finger.
 */
export function ZoomableCanvas({
  children,
  label,
  className,
}: {
  children: ReactNode;
  label: string;
  className?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(2);
  const scale = STEPS[step] ?? 1;

  return (
    <div className={cn("group relative", className)}>
      <div className="flex max-h-96 justify-center overflow-auto p-3">{children}</div>
      <IconButton
        label={t("ui.fullScreen")}
        icon={<Maximize2 />}
        size="sm"
        variant="secondary"
        className="absolute top-2 right-2 hover-reveal"
        onClick={() => setOpen(true)}
      />
      <D.Root open={open} onOpenChange={setOpen}>
        <D.Portal>
          <D.Content className="fixed inset-0 z-50 flex flex-col bg-canvas pt-safe pb-safe outline-none data-[state=open]:animate-fade-in">
            <div className="flex h-14 shrink-0 items-center gap-1 border-b border-border-subtle px-2">
              <D.Title className="min-w-0 flex-1 truncate px-2 text-body font-medium">
                {label}
              </D.Title>
              <D.Description className="sr-only">{label}</D.Description>
              <IconButton
                label={t("ui.zoomOut")}
                icon={<ZoomOut />}
                disabled={step === 0}
                onClick={() => setStep((s) => s - 1)}
              />
              <span className="w-12 text-center text-small text-fg-muted tabular-nums">
                {Math.round(scale * 100)}%
              </span>
              <IconButton
                label={t("ui.zoomIn")}
                icon={<ZoomIn />}
                disabled={step === STEPS.length - 1}
                onClick={() => setStep((s) => s + 1)}
              />
              <IconButton
                label={t("ui.resetZoom")}
                icon={<RotateCcw />}
                onClick={() => setStep(2)}
              />
              <D.Close asChild>
                <IconButton label={t("common.close")} icon={<X />} />
              </D.Close>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <div
                className="flex min-h-full min-w-full origin-top-left items-center justify-center p-6"
                style={{ zoom: scale }}
              >
                {children}
              </div>
            </div>
          </D.Content>
        </D.Portal>
      </D.Root>
    </div>
  );
}
