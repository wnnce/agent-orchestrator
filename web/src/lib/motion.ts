/** Motion presets; the CSS counterparts live in `styles/animations.css`. */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

export const transition = {
  fast: { duration: 0.12, ease: EASE_OUT },
  base: { duration: 0.18, ease: EASE_OUT },
  slow: { duration: 0.24, ease: EASE_OUT },
  spring: { type: "spring", stiffness: 520, damping: 36, mass: 0.8 },
} as const;
