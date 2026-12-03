import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

const fieldBase =
  "w-full rounded-sm border border-border bg-surface text-fg outline-none transition-colors placeholder:text-fg-faint hover:border-border-strong focus-visible:border-border-strong focus-visible:ring-2 focus-visible:ring-focus/25 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-danger-line";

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
