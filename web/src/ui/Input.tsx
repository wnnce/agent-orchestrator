import { Search, X } from "lucide-react";
import { type ComponentProps, useRef } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";

const fieldBase =
  "w-full rounded-md border border-border bg-surface-elevated text-fg outline-none transition-[border-color,box-shadow,background-color] duration-150 placeholder:text-fg-faint hover:border-border-strong/70 focus-visible:border-border-strong focus-visible:ring-3 focus-visible:ring-focus/10 dark:focus-visible:ring-focus/15 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-danger-line";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(fieldBase, "h-control px-3", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(fieldBase, "field-sizing-content min-h-24 resize-y px-3 py-2", className)}
      {...props}
    />
  );
}

export interface SearchInputProps extends Omit<
  ComponentProps<"input">,
  "size" | "value" | "onChange"
> {
  value: string;
  onValueChange: (value: string) => void;
  size?: "sm" | "md";
  inputClassName?: string;
}

/**
 * Unified search / filter box used across headers and sidebars: recessed surface at rest that
 * lifts on focus, with a leading search icon and a one-click clear button when non-empty.
 */
export function SearchInput({
  value,
  onValueChange,
  size = "md",
  className,
  inputClassName,
  ...props
}: SearchInputProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  const compact = size === "sm";

  return (
    <div className={cn("relative", className)}>
      <Search
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-1/2 -translate-y-1/2 text-fg-faint",
          compact ? "left-2.5 size-3" : "left-2.5 size-3.5",
        )}
      />
      <input
        ref={ref}
        type="text"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        className={cn(
          fieldBase,
          "border-border-subtle bg-surface hover:border-border focus-visible:bg-surface-elevated",
          compact ? "h-control-sm pl-7.5 text-caption" : "h-control pl-8 text-small",
          value ? (compact ? "pr-6.5" : "pr-7.5") : "pr-3",
          inputClassName,
        )}
        {...props}
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onValueChange("");
            ref.current?.focus();
          }}
          aria-label={t("ui.clearSearch")}
          className={cn(
            "absolute top-1/2 -translate-y-1/2 cursor-pointer rounded-xs p-0.5 text-fg-faint transition-colors outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus/20",
            compact ? "right-1.5" : "right-2",
          )}
        >
          <X className={compact ? "size-3" : "size-3.5"} />
        </button>
      )}
    </div>
  );
}
