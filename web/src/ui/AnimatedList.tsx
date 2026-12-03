import { AnimatePresence, LayoutGroup, m } from "motion/react";
import { type ReactNode, useId } from "react";
import { cn } from "@/lib/cn";
import { EASE_OUT } from "@/lib/motion";

const ITEM_TRANSITION = {
  opacity: { duration: 0.16, ease: EASE_OUT },
  y: { duration: 0.2, ease: EASE_OUT },
  layout: { duration: 0.24, ease: EASE_OUT },
} as const;

export interface AnimatedListProps<T> {
  items: readonly T[];
  getKey: (item: T) => string;
  renderItem: (item: T, index: number) => ReactNode;
  /** Semantic container tag: `ol` / `ul` wrap each entry in `li`, `div` wraps in `div`. */
  as?: "ol" | "ul" | "div";
  /** Disable FLIP position animations above this count so very long lists stay snappy. */
  layoutLimit?: number;
  /** Animate items on initial mount (defaults to false so only inserts, removals, and reorders animate). */
  animateOnMount?: boolean;
  className?: string;
  itemClassName?: string;
}

/**
 * Animated list container (React/Motion counterpart to Vue's `<TransitionGroup>`):
 * smoothly animates live insertions, removals (`popLayout`), and reorders (`layout="position"`).
 */
export function AnimatedList<T>({
  items,
  getKey,
  renderItem,
  as = "div",
  layoutLimit = 40,
  animateOnMount = false,
  className,
  itemClassName,
}: AnimatedListProps<T>) {
  const id = useId();
  const Container = as;
  const Item = as === "div" ? m.div : m.li;
  const layout = items.length <= layoutLimit ? "position" : false;

  return (
    <LayoutGroup id={id}>
      <Container className={cn("relative", className)}>
        <AnimatePresence initial={animateOnMount} mode="popLayout">
          {items.map((item, index) => (
            <Item
              key={getKey(item)}
              layout={layout}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={ITEM_TRANSITION}
              className={itemClassName}
            >
              {renderItem(item, index)}
            </Item>
          ))}
        </AnimatePresence>
      </Container>
    </LayoutGroup>
  );
}
