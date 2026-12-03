import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * Theme names from `styles/tokens.css`. tailwind-merge only knows Tailwind's default scales, so
 * without these `text-body` would count as a text color and drop `text-fg` (and the reverse).
 */
export const FONT_SIZES = ["micro", "caption", "small", "body", "title", "heading", "display"];
export const SPACINGS = ["control", "control-sm"];

const twMerge = extendTailwindMerge({
  extend: { theme: { text: FONT_SIZES, spacing: SPACINGS } },
});

/** Joins class names; later Tailwind classes override conflicting earlier ones. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
