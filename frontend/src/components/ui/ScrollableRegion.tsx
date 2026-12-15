import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

interface ScrollableRegionProps {
  ariaLabel: string;
  fadeSurface?: "card" | "low";
  maxHeightClassName?: string;
  className?: string;
  children: ReactNode;
}

export function ScrollableRegion({
  ariaLabel,
  fadeSurface = "card",
  maxHeightClassName = "max-h-64",
  className = "",
  children,
}: ScrollableRegionProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [hasMoreRight, setHasMoreRight] = useState(false);

  const syncOverflow = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const more = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
    setHasMoreRight(more);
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

  const fadeVar = fadeSurface === "low" ? "--color-surface-low" : "--color-surface-card";

  return (
    <div className={`relative w-full max-w-full min-w-0 ${className}`}>
      <div
        ref={scrollRef}
        tabIndex={0}
        role="region"
        aria-label={ariaLabel}
        onScroll={syncOverflow}
        className={`w-full max-w-full overflow-x-auto overflow-y-auto ${maxHeightClassName} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset`}
      >
        {children}
      </div>
      {hasMoreRight && (
        <div
          aria-hidden="true"
          data-scroll-fade="right"
          className="pointer-events-none absolute inset-y-0 right-0 w-6"
          style={{
            background: `linear-gradient(to left, var(${fadeVar}), transparent)`,
            boxShadow: "-6px 0 10px -6px var(--color-border)",
          }}
        />
      )}
    </div>
  );
}
