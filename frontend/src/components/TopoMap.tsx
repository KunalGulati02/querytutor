import { useEffect, useId, useMemo, useRef, useState } from "react";
import { generateTopoContours, shouldAnimateTopoMap } from "./topoGenerator";

export type TopoMapVariant = "hero" | "card" | "thumbnail" | "loading";

export interface TopoPointMarker {
  id: string;
  x: number;
  y: number;
}

export interface TopoMapProps {
  seed: string | number;
  width?: number;
  height?: number;
  density?: number;
  scale?: number;
  showMarker?: boolean;
  markerPosition?: { x: number; y: number };
  completedMarkers?: TopoPointMarker[];
  animated?: boolean;
  variant?: TopoMapVariant;
  ariaLabel?: string;
  className?: string;
}

// Ensure at most one TopoMap instance animates at a time.
let activeAnimatorId: string | null = null;
const lockListeners = new Set<() => void>();

function notifyLockChange() {
  lockListeners.forEach((cb) => cb());
}

export function TopoMap({
  seed,
  width = 480,
  height = 200,
  density = 12,
  scale = 1,
  showMarker = false,
  markerPosition = { x: 0.72, y: 0.42 },
  completedMarkers,
  animated = false,
  variant = "card",
  ariaLabel,
  className = "",
}: TopoMapProps) {
  const instanceId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [isDocHidden, setIsDocHidden] = useState(
    typeof document !== "undefined" ? document.hidden : false
  );
  const [hasLock, setHasLock] = useState(false);

  const allowAnimation =
    animated && (variant === "loading" || variant === "hero");

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setIsDocHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      ([entry]) => setIsVisible(entry.isIntersecting),
      { threshold: 0.05 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const syncLock = () => {
      if (!allowAnimation || !isVisible || isDocHidden || prefersReducedMotion) {
        if (activeAnimatorId === instanceId) {
          activeAnimatorId = null;
          notifyLockChange();
        }
        setHasLock(false);
        return;
      }
      if (activeAnimatorId === null || activeAnimatorId === instanceId) {
        activeAnimatorId = instanceId;
        setHasLock(true);
      } else {
        setHasLock(false);
      }
    };

    lockListeners.add(syncLock);
    syncLock();
    return () => {
      lockListeners.delete(syncLock);
      if (activeAnimatorId === instanceId) {
        activeAnimatorId = null;
        notifyLockChange();
      }
    };
  }, [allowAnimation, instanceId, isDocHidden, isVisible, prefersReducedMotion]);

  const contours = useMemo(
    () => generateTopoContours({ seed, width, height, density, scale }),
    [seed, width, height, density, scale]
  );

  const isAnimating = shouldAnimateTopoMap(
    allowAnimation,
    prefersReducedMotion,
    isVisible,
    isDocHidden,
    hasLock
  );

  const markerX = Math.max(12, Math.min(width - 12, markerPosition.x * width));
  const markerY = Math.max(12, Math.min(height - 12, markerPosition.y * height));
  const isDecorative = !ariaLabel;

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden ${className}`}
      style={{ backgroundColor: "var(--color-topo-paper)" }}
      aria-hidden={isDecorative ? true : undefined}
      role={isDecorative ? undefined : "img"}
      aria-label={ariaLabel}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid slice"
        className={`block h-full w-full overflow-hidden ${isAnimating ? "topo-animated" : ""}`}
      >
        <g fill="none" stroke="var(--color-topo-ink)" strokeLinecap="round">
          {contours.map((c) => (
            <path
              key={c.levelIndex}
              d={c.d}
              strokeWidth={c.isMajor ? 1.45 : 0.7}
              strokeOpacity={c.isMajor ? 0.34 : 0.16}
            />
          ))}
        </g>

        {completedMarkers?.map((pt) => {
          const cx = Math.max(10, Math.min(width - 10, pt.x * width));
          const cy = Math.max(10, Math.min(height - 10, pt.y * height));
          return (
            <circle
              key={pt.id}
              cx={cx}
              cy={cy}
              r={4}
              fill="var(--color-accent)"
              stroke="var(--color-topo-paper)"
              strokeWidth={1.5}
              data-topo-completed={pt.id}
            />
          );
        })}

        {showMarker && (
          <g data-topo-current="true">
            <circle
              cx={markerX}
              cy={markerY}
              r={9}
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth={1.5}
              strokeOpacity={0.55}
            />
            <circle cx={markerX} cy={markerY} r={4} fill="var(--color-accent)" />
          </g>
        )}
      </svg>
    </div>
  );
}
