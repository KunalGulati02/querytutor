import { useEffect, useRef, useState } from "react";
import Scanner, { type ScannerDirection } from "./Scanner";

export type ScannerBackgroundVariant = "hero" | "card" | "thumbnail" | "loading";

export interface ScannerPointMarker {
  id: string;
  x: number;
  y: number;
}

export interface ScannerBackgroundProps {
  seed?: string | number;
  width?: number;
  height?: number;
  showMarker?: boolean;
  markerPosition?: { x: number; y: number };
  completedMarkers?: ScannerPointMarker[];
  animated?: boolean;
  variant?: ScannerBackgroundVariant;
  scanDirection?: ScannerDirection;
  speed?: number;
  sweepSpeed?: number;
  bandDensity?: number;
  glow?: number;
  opacity?: number;
  ariaLabel?: string;
  className?: string;
}

function hashSeed(input: string | number): number {
  const str = String(input);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function useIsDarkTheme(): boolean {
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document === "undefined") return true;
    return document.documentElement.classList.contains("dark");
  });

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const sync = () => setIsDark(root.classList.contains("dark"));
    sync();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  return isDark;
}

function ThumbnailScannerCanvas({
  seed,
  isDark,
}: {
  seed: string | number;
  isDark: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const styles = getComputedStyle(document.documentElement);
    const c1 = styles.getPropertyValue("--color-shader-1").trim() || "currentColor";
    const c2 = styles.getPropertyValue("--color-shader-2").trim() || "currentColor";
    const c3 = styles.getPropertyValue("--color-shader-3").trim() || "currentColor";
    const bg = styles.getPropertyValue("--color-topo-paper").trim() || "transparent";

    const w = canvas.width;
    const h = canvas.height;
    const hVal = hashSeed(seed);
    const phase = ((hVal % 360) / 360) * Math.PI * 2;
    const sweepCenter = 0.25 + ((hVal >> 8) % 50) / 100;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Sweeping interference bands inspired by the WebGL Scanner shader
    const lineCount = w <= 64 ? 10 : 28;
    for (let i = 0; i < lineCount; i++) {
      const t = i / Math.max(1, lineCount - 1);
      const dist = Math.abs(t - sweepCenter);
      const beam = Math.exp(-(dist * dist) / 0.035);
      ctx.beginPath();
      for (let y = 0; y <= h; y += 4) {
        const wave =
          Math.sin(y * 0.07 + phase + i * 0.35) * (w <= 64 ? 1.8 : 4.5) +
          Math.cos(y * 0.035 - phase * 0.7 + i * 0.2) * (w <= 64 ? 1 : 2.5);
        const x = t * w + wave;
        if (y === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = beam > 0.65 ? c3 : beam > 0.2 ? c2 : c1;
      ctx.globalAlpha = isDark
        ? Math.min(0.9, 0.16 + beam * 0.72)
        : Math.min(0.75, 0.14 + beam * 0.56);
      ctx.lineWidth = beam > 0.4 ? 1.6 : 0.9;
      ctx.stroke();
    }

    // Subtle horizontal CRT scanlines
    ctx.globalAlpha = isDark ? 0.22 : 0.08;
    ctx.fillStyle = bg;
    for (let y = 0; y < h; y += 3) {
      ctx.fillRect(0, y, w, 1);
    }
    ctx.globalAlpha = 1;
  }, [seed, isDark]);

  return (
    <canvas
      ref={canvasRef}
      width={360}
      height={96}
      aria-hidden="true"
      className="block h-full w-full"
    />
  );
}

export function ScannerBackground({
  seed = "querytutor",
  width = 480,
  height = 200,
  showMarker = false,
  markerPosition = { x: 0.72, y: 0.42 },
  completedMarkers,
  animated = false,
  variant = "card",
  scanDirection = "diagonal",
  speed,
  sweepSpeed,
  bandDensity,
  glow,
  opacity,
  ariaLabel,
  className = "",
}: ScannerBackgroundProps) {
  const isDark = useIsDarkTheme();
  const isDecorative = !ariaLabel;
  const markerX = Math.max(12, Math.min(width - 12, markerPosition.x * width));
  const markerY = Math.max(12, Math.min(height - 12, markerPosition.y * height));

  const resolvedSpeed = speed ?? (animated ? 0.65 : 0.25);
  const resolvedSweep = sweepSpeed ?? (animated ? 0.45 : 0.14);
  const resolvedDensity = bandDensity ?? (variant === "hero" ? 9 : 11);
  const resolvedGlow = glow ?? (isDark ? 0.55 : 0.35);
  const resolvedOpacity = opacity ?? (isDark ? 0.92 : 0.78);

  const posClass = /\b(?:absolute|fixed|sticky|static)\b/.test(className) ? "" : "relative";

  return (
    <div
      className={`${posClass} overflow-hidden bg-topo-paper ${className}`.trim()}
      style={{ backgroundColor: "var(--color-topo-paper)" }}
      aria-hidden={isDecorative ? true : undefined}
      role={isDecorative ? undefined : "img"}
      aria-label={ariaLabel}
    >
      {variant === "thumbnail" ? (
        <ThumbnailScannerCanvas seed={seed} isDark={isDark} />
      ) : (
        <Scanner
          key={isDark ? "dark" : "light"}
          color1="var(--color-shader-1)"
          color2="var(--color-shader-2)"
          color3="var(--color-shader-3)"
          lightMode={!isDark}
          scanDirection={scanDirection}
          speed={resolvedSpeed}
          sweepSpeed={resolvedSweep}
          bandDensity={resolvedDensity}
          glow={resolvedGlow}
          opacity={resolvedOpacity}
          vignette={0.25}
          scanline
          scanlineIntensity={isDark ? 0.4 : 0.2}
          grainIntensity={0.03}
          mouseInteraction={variant === "hero" || variant === "card"}
          clickEffect="none"
          intro={false}
          className="h-full w-full"
        />
      )}

      {(showMarker || (completedMarkers && completedMarkers.length > 0)) && (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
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
                strokeOpacity={0.65}
              />
              <circle cx={markerX} cy={markerY} r={4} fill="var(--color-accent)" />
            </g>
          )}
        </svg>
      )}
    </div>
  );
}
