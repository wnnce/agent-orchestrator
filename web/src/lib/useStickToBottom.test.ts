import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStickToBottom } from "./useStickToBottom";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  observed = new Set<Element>();
  constructor(private readonly cb: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }
  observe(target: Element) {
    this.observed.add(target);
  }
  unobserve(target: Element) {
    this.observed.delete(target);
  }
  disconnect() {
    this.observed.clear();
  }
  trigger() {
    this.cb([], this as unknown as ResizeObserver);
  }
}

interface ScrollMetrics {
  scrollHeight: number;
  clientHeight: number;
}

function setMetrics(el: HTMLElement, metrics: ScrollMetrics) {
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    get: () => metrics.scrollHeight,
  });
  Object.defineProperty(el, "clientHeight", {
    configurable: true,
    get: () => metrics.clientHeight,
  });
}

function LateMountHarness({
  showList,
  metrics,
  onScroller,
  onAway,
  onScrollToBottom,
}: {
  showList: boolean;
  metrics: ScrollMetrics;
  onScroller: (el: HTMLDivElement | null) => void;
  onAway?: (away: boolean) => void;
  onScrollToBottom?: (fn: (behavior?: ScrollBehavior) => void) => void;
}) {
  const { scrollRef, contentRef, away, scrollToBottom } = useStickToBottom<
    HTMLDivElement,
    HTMLDivElement
  >();
  onAway?.(away);
  onScrollToBottom?.(scrollToBottom);
  if (!showList) return createElement("div", { "data-empty": "true" });
  return createElement(
    "div",
    {
      ref: (node: HTMLDivElement | null) => {
        if (node) setMetrics(node, metrics);
        onScroller(node);
        scrollRef(node);
      },
      "data-away": String(away),
    },
    createElement("div", { ref: contentRef }),
  );
}

describe("useStickToBottom", () => {
  let originalRO: typeof globalThis.ResizeObserver;
  let previousActEnvironment: boolean | undefined;
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    GlobalRegistrator.register();
    previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    originalRO = globalThis.ResizeObserver;
    FakeResizeObserver.instances = [];
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    try {
      act(() => root.unmount());
      container.remove();
    } finally {
      globalThis.ResizeObserver = originalRO;
      globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
      await GlobalRegistrator.unregister();
    }
  });

  test("attaches observer when scroll container mounts after an initial empty state", () => {
    let scrollerEl: HTMLDivElement | null = null;
    const metrics: ScrollMetrics = { scrollHeight: 400, clientHeight: 200 };

    act(() =>
      root.render(
        createElement(LateMountHarness, {
          showList: false,
          metrics,
          onScroller: (el) => {
            scrollerEl = el;
          },
        }),
      ),
    );
    expect(FakeResizeObserver.instances).toHaveLength(0);

    // Transition from empty greeting to real chat list (like sending the first message).
    act(() =>
      root.render(
        createElement(LateMountHarness, {
          showList: true,
          metrics,
          onScroller: (el) => {
            scrollerEl = el;
          },
        }),
      ),
    );
    expect(FakeResizeObserver.instances).toHaveLength(1);
    expect(scrollerEl!.scrollTop).toBe(400);

    // Streaming grows content; ResizeObserver keeps it pinned to bottom.
    metrics.scrollHeight = 760;
    act(() => FakeResizeObserver.instances[0]!.trigger());
    expect(scrollerEl!.scrollTop).toBe(760);
  });

  test("unpins only when user scrolls up and stays pinned through smooth scrollToBottom", () => {
    let scrollerEl!: HTMLDivElement;
    let latestAway = false;
    let triggerScrollToBottom!: (behavior?: ScrollBehavior) => void;
    const metrics: ScrollMetrics = { scrollHeight: 1000, clientHeight: 300 };

    act(() =>
      root.render(
        createElement(LateMountHarness, {
          showList: true,
          metrics,
          onScroller: (node) => {
            if (!node) return;
            node.scrollTo = ((opts?: ScrollToOptions) => {
              // Simulate first smooth-scroll animation frame (still far from bottom).
              node.scrollTop = Math.min(opts?.top ?? 0, 450);
              node.dispatchEvent(new Event("scroll"));
            }) as typeof node.scrollTo;
            scrollerEl = node;
          },
          onAway: (away) => {
            latestAway = away;
          },
          onScrollToBottom: (fn) => {
            triggerScrollToBottom = fn;
          },
        }),
      ),
    );
    expect(scrollerEl.scrollTop).toBe(1000);
    expect(latestAway).toBe(false);

    // Large streaming chunk arrives before ResizeObserver runs: scroll event does not unpin.
    metrics.scrollHeight = 1400;
    act(() => {
      scrollerEl.dispatchEvent(new Event("scroll"));
    });
    expect(latestAway).toBe(false);
    act(() => FakeResizeObserver.instances[0]!.trigger());
    expect(scrollerEl.scrollTop).toBe(1400);

    // User scrolls up: unpins and stays put while new messages stream in.
    act(() => {
      scrollerEl.scrollTop = 300;
      scrollerEl.dispatchEvent(new Event("scroll"));
    });
    expect(latestAway).toBe(true);
    metrics.scrollHeight = 1700;
    act(() => FakeResizeObserver.instances[0]!.trigger());
    expect(scrollerEl.scrollTop).toBe(300);

    // Clicking "Latest" starts smooth scroll; intermediate downward scroll frame must stay pinned.
    act(() => triggerScrollToBottom("smooth"));
    expect(latestAway).toBe(false);
    metrics.scrollHeight = 1900;
    act(() => FakeResizeObserver.instances[0]!.trigger());
    expect(scrollerEl.scrollTop).toBe(1900);
  });
});
