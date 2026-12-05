import { Check, ChevronDown } from "lucide-react";
import { Select as S } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface SelectOption {
  value: string;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

export interface SelectProps {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  variant?: "outline" | "ghost";
  size?: "sm" | "md";
  align?: "start" | "center" | "end";
  disabled?: boolean;
  className?: string;
  contentClassName?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
}

/** Radix Select reserves "" for the unselected placeholder state. */
const EMPTY_SENTINEL = "\u0000__empty__";

/** Styled single-choice dropdown backed by Radix Select. */
export function Select({
  id,
  value,
  onValueChange,
  options,
  placeholder,
  variant = "outline",
  size = "md",
  align = "start",
  disabled,
  className,
  contentClassName,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
}: SelectProps) {
  const hasEmptyOption = options.some((o) => o.value === "");
  const encode = (v: string) => (v === "" && hasEmptyOption ? EMPTY_SENTINEL : v);
  const decode = (v: string) => (v === EMPTY_SENTINEL ? "" : v);

  return (
    <S.Root
      value={encode(value)}
      onValueChange={(next) => onValueChange(decode(next))}
      disabled={disabled}
    >
      <S.Trigger
        id={id}
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid}
        className={cn(
          "group inline-flex cursor-pointer items-center justify-between gap-1.5 rounded-md transition-[border-color,box-shadow,background-color] duration-150 outline-none focus-visible:ring-3 focus-visible:ring-focus/10 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-danger-line data-placeholder:text-fg-faint dark:focus-visible:ring-focus/15",
          variant === "ghost"
            ? "border border-transparent bg-transparent text-fg-muted hover:bg-surface-hover hover:text-fg data-[state=open]:bg-surface-hover data-[state=open]:text-fg"
            : "border border-border bg-surface-elevated text-fg hover:border-border-strong/70 focus-visible:border-border-strong",
          size === "sm"
            ? variant === "ghost"
              ? "h-7 px-2 text-caption"
              : "h-8 px-2.5 text-caption"
            : variant === "ghost"
              ? "h-control px-3 text-small"
              : "h-control w-full px-3 text-small",
          className,
        )}
      >
        <span className="truncate">
          <S.Value placeholder={placeholder} />
        </span>
        <S.Icon asChild>
          <ChevronDown className="size-3.5 shrink-0 text-fg-faint transition-transform group-data-[state=open]:rotate-180" />
        </S.Icon>
      </S.Trigger>

      <S.Portal>
        <S.Content
          position="popper"
          align={align}
          sideOffset={6}
          className={cn(
            "z-50 max-h-72 min-w-(--radix-select-trigger-width) overflow-hidden rounded-md border border-border-subtle bg-surface shadow-lg data-[state=closed]:animate-fade-out data-[state=open]:animate-zoom-in",
            contentClassName,
          )}
        >
          <S.Viewport className="p-1">
            {options.map((option) => (
              <S.Item
                key={option.value || EMPTY_SENTINEL}
                value={encode(option.value)}
                disabled={option.disabled}
                className={cn(
                  "relative flex cursor-pointer items-center justify-between gap-3 rounded-sm pr-7 pl-2.5 text-fg outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-surface-hover",
                  size === "sm" ? "min-h-7 py-1 text-caption" : "min-h-8 py-1.5 text-small",
                )}
              >
                <S.ItemText>{option.label}</S.ItemText>
                {option.hint && (
                  <span className="ml-auto font-mono text-micro text-fg-faint">{option.hint}</span>
                )}
                <S.ItemIndicator className="absolute right-2 inline-flex items-center justify-center text-fg">
                  <Check className="size-3.5" />
                </S.ItemIndicator>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
