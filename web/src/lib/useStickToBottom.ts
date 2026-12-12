import { useCallback, useEffect, useRef, useState } from "react";

const PIN_THRESHOLD_PX = 80;

/**
 * Keeps a scroll container pinned to its bottom while its content grows, as long as the reader
 * has not scrolled up. Uses callback refs so late-mounting containers (e.g. transitioning out of
 * an empty greeting state) always attach their listeners and observers.
 */
export function useStickToBottom<S extends HTMLElement, C extends HTMLElement>() {
  const [scroller, setScroller] = useState<S | null>(null);
  const [content, setContent] = useState<C | null>(null);
  const pinned = useRef(true);
  const scrollingToBottom = useRef(false);
  const lastScrollTop = useRef(0);
  const [away, setAway] = useState(false);

  const scrollRef = useCallback((node: S | null) => {
    setScroller(node);
  }, []);

  const contentRef = useCallback((node: C | null) => {
    setContent(node);
  }, []);

  useEffect(() => {
    if (!scroller || !content) return;

    const pinNow = () => {
      scroller.scrollTop = scroller.scrollHeight;
      lastScrollTop.current = scroller.scrollTop;
    };

    if (pinned.current) {
      pinNow();
    } else {
      lastScrollTop.current = scroller.scrollTop;
    }

    const onScroll = () => {
      const top = scroller.scrollTop;
      const distance = scroller.scrollHeight - top - scroller.clientHeight;
      const movedUp = top < lastScrollTop.current - 1;
      lastScrollTop.current = top;

      if (distance <= PIN_THRESHOLD_PX) {
        pinned.current = true;
        scrollingToBottom.current = false;
        setAway(false);
        return;
      }

      if (movedUp) {
        pinned.current = false;
        scrollingToBottom.current = false;
        setAway(true);
        return;
      }

      if (!scrollingToBottom.current && !pinned.current) {
        setAway(true);
      }
    };

    const observer = new ResizeObserver(() => {
      if (pinned.current) pinNow();
    });

    scroller.addEventListener("scroll", onScroll, { passive: true });
    observer.observe(content);
    observer.observe(scroller);

    return () => {
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [scroller, content]);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      pinned.current = true;
      setAway(false);
      if (!scroller) return;
      if (behavior === "smooth") {
        scrollingToBottom.current = true;
        scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
      } else {
        scrollingToBottom.current = false;
        scroller.scrollTop = scroller.scrollHeight;
        lastScrollTop.current = scroller.scrollTop;
      }
    },
    [scroller],
  );

  return { scrollRef, contentRef, away, scrollToBottom };
}
