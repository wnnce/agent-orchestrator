import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** A label, the control, a hint and an error, laid out the same everywhere. */
export function Field({
  label,
  hint,
  error,
  required,
  htmlFor,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | undefined;
  required?: boolean;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-small font-medium text-fg">
        {label}
        {required && <span className="ml-0.5 text-danger-text">*</span>}
      </label>
      {children}
      {error ? (
        <p className="text-caption break-words text-danger-text">{error}</p>
      ) : hint ? (
        <p className="text-caption break-words whitespace-pre-line text-fg-muted">{hint}</p>
      ) : null}
    </div>
  );
}
