import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from "react";

interface ScrollableRegionProps {
  ariaLabel: string;
  fadeSurface?: "card" | "low";
  maxHeightClassName?: string;
  scrollHint?: string | false;
  className?: string;
  children: ReactNode;
}

const KEY_SCROLL_STEP_PX = 48;

export interface ScrollableElementLike {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}

export function clampScrollLeft(el: ScrollableElementLike, next: number): number {
  const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
  return Math.max(0, Math.min(maxScroll, next));
}

export function applyScrollableWheel(
  el: ScrollableElementLike,
  event: { deltaX: number; deltaY: number; shiftKey: boolean; preventDefault?: () => void },
): boolean {
  if (el.scrollWidth <= el.clientWidth) return false;
  if (event.shiftKey && event.deltaY !== 0) {
    event.preventDefault?.();
    el.scrollLeft = clampScrollLeft(el, el.scrollLeft + event.deltaY);
    return true;
  }
  if (event.deltaX !== 0) {
    event.preventDefault?.();
    el.scrollLeft = clampScrollLeft(el, el.scrollLeft + event.deltaX);
    return true;
  }
  return false;
}

export function applyScrollableKeyDown(
  el: ScrollableElementLike,
  event: { key: string; preventDefault?: () => void },
): boolean {
  if (el.scrollWidth <= el.clientWidth) return false;
  if (event.key === "ArrowRight") {
    event.preventDefault?.();
    el.scrollLeft = clampScrollLeft(el, el.scrollLeft + KEY_SCROLL_STEP_PX);
    return true;
  }
  if (event.key === "ArrowLeft") {
    event.preventDefault?.();
    el.scrollLeft = clampScrollLeft(el, el.scrollLeft - KEY_SCROLL_STEP_PX);
    return true;
  }
  return false;
}

export function computeDraggedScrollLeft(
  el: ScrollableElementLike,
  startScrollLeft: number,
  startX: number,
  currentX: number,
): number {
  return clampScrollLeft(el, startScrollLeft - (currentX - startX));
}

export function ScrollableRegion({
  ariaLabel,
  fadeSurface = "card",
  maxHeightClassName = "max-h-64",
  scrollHint = "Scroll for more columns",
  className = "",
  children,
}: ScrollableRegionProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
  }>({ active: false, startX: 0, startScrollLeft: 0 });
  const [overflowsX, setOverflowsX] = useState(false);
  const [hasMoreRight, setHasMoreRight] = useState(false);
  const [hasScrolled, setHasScrolled] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const syncOverflow = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const isOverflowing = el.scrollWidth - el.clientWidth > 2;
    const moreRight = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
    setOverflowsX(isOverflowing);
    setHasMoreRight(moreRight);
    if (el.scrollLeft > 0) {
      setHasScrolled(true);
    }
  }, []);

  useEffect(() => {
    syncOverflow();
    const el = scrollRef.current;
    if (!el) return;
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", syncOverflow);
      return () => window.removeEventListener("resize", syncOverflow);
    }
    const ro = new ResizeObserver(() => syncOverflow());
    ro.observe(el);
    if (el.firstElementChild) {
      ro.observe(el.firstElementChild);
    }
    return () => ro.disconnect();
  }, [syncOverflow, children]);

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      const state = dragStateRef.current;
      const el = scrollRef.current;
      if (!state.active || !el) return;
      el.scrollLeft = computeDraggedScrollLeft(
        el,
        state.startScrollLeft,
        state.startX,
        event.clientX,
      );
      syncOverflow();
    };

    const handleMouseUp = () => {
      if (!dragStateRef.current.active) return;
      dragStateRef.current.active = false;
      setIsDragging(false);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [syncOverflow]);

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    if (applyScrollableWheel(el, event)) {
      syncOverflow();
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    if (applyScrollableKeyDown(el, event)) {
      syncOverflow();
    }
  };

  const handleMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;

    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, textarea, select")) return;

    // Leave native scrollbar thumb/track clicks to the browser.
    const rect = el.getBoundingClientRect();
    const onHorizontalScrollbar = rect.width > 0 && el.clientHeight > 0 && event.clientY - rect.top >= el.clientHeight;
    const onVerticalScrollbar = rect.height > 0 && el.clientWidth > 0 && event.clientX - rect.left >= el.clientWidth;
    if (onHorizontalScrollbar || onVerticalScrollbar) return;

    dragStateRef.current = {
      active: true,
      startX: event.clientX,
      startScrollLeft: el.scrollLeft,
    };
    setIsDragging(true);
  };

  const fadeVar = fadeSurface === "low" ? "--color-surface-low" : "--color-surface-card";
  const showHintBanner = Boolean(scrollHint) && overflowsX && !hasScrolled;

  return (
    <div className={`w-full max-w-full min-w-0 flex flex-col ${className}`}>
      <div className="relative w-full max-w-full min-w-0">
        <div
          ref={scrollRef}
          tabIndex={0}
          role="region"
          aria-label={ariaLabel}
          onScroll={syncOverflow}
          onWheel={handleWheel}
          onKeyDown={handleKeyDown}
          onMouseDown={handleMouseDown}
          className={`qt-scroll-region touch-pan-x touch-pan-y w-full max-w-full overflow-x-auto overflow-y-auto ${maxHeightClassName} ${
            overflowsX ? (isDragging ? "cursor-grabbing select-none" : "cursor-grab") : ""
          } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset`}
        >
          {children}
        </div>
        {hasMoreRight && (
          <div
            aria-hidden="true"
            data-scroll-fade="right"
            className="qt-scroll-fade-right pointer-events-none absolute top-0 right-0 w-6"
            style={{
              background: `linear-gradient(to left, var(${fadeVar}), transparent)`,
              boxShadow: "-6px 0 10px -6px var(--color-border)",
            }}
          />
        )}
      </div>
      {showHintBanner && (
        <div
          data-scroll-hint="true"
          className="border-t border-border bg-surface-low px-2 py-1 font-mono text-label-sm text-ink-subtle"
        >
          {scrollHint}
        </div>
      )}
    </div>
  );
}
