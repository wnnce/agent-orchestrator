/** Motion presets; the CSS counterparts live in `styles/animations.css`. */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

export const transition = {
  fast: { duration: 0.12, ease: EASE_OUT },
  base: { duration: 0.18, ease: EASE_OUT },
  slow: { duration: 0.24, ease: EASE_OUT },
  spring: { type: "spring", stiffness: 520, damping: 36, mass: 0.8 },
  collapse: { duration: 0.2, ease: EASE_OUT },
} as const;

/** Staggered entrance for board cards and list items. */
export function staggerTransition(index: number) {
  return {
    duration: 0.18,
    delay: Math.min(index * 0.025, 0.16),
    ease: EASE_OUT,
  } as const;
}

export const cardPresence = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, scale: 0.97 },
} as const;
