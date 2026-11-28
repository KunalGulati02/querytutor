export interface TopoContour {
  d: string;
  isMajor: boolean;
  levelIndex: number;
}

export interface TopoMapGenerationInput {
  seed: string | number;
  width: number;
  height: number;
  density?: number;
  scale?: number;
}

/** Deterministic FNV-1a hash from string or number seed to 32-bit unsigned int. */
export function hashSeed(seed: string | number): number {
  const s = String(seed);
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hashGrid(ix: number, iy: number, seedHash: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seedHash, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + t * (b - a);
}

function valueNoise2D(x: number, y: number, seedHash: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);

  const v00 = hashGrid(ix, iy, seedHash);
  const v10 = hashGrid(ix + 1, iy, seedHash);
  const v01 = hashGrid(ix, iy + 1, seedHash);
  const v11 = hashGrid(ix + 1, iy + 1, seedHash);

  return lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
}

function fbm2D(x: number, y: number, seedHash: number): number {
  const oct1 = valueNoise2D(x, y, seedHash) * 0.65;
  const oct2 = valueNoise2D(x * 2.1 + 11.3, y * 2.1 + 7.7, seedHash ^ 0x9e3779b9) * 0.25;
  const oct3 = valueNoise2D(x * 4.3 + 23.1, y * 4.3 + 19.4, seedHash ^ 0x85ebca6b) * 0.1;
  return oct1 + oct2 + oct3;
}

type Pt = [number, number];

function interpEdge(
  x1: number,
  y1: number,
  v1: number,
  x2: number,
  y2: number,
  v2: number,
  threshold: number
): Pt {
  const denom = v2 - v1;
  const t = Math.abs(denom) < 1e-6 ? 0.5 : Math.max(0, Math.min(1, (threshold - v1) / denom));
  return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
}

/**
 * Marching squares contour extractor over a 2D scalar field.
 * Edge numbering per cell: 0=top, 1=right, 2=bottom, 3=left.
 */
const MS_TABLE: Record<number, Array<[number, number]>> = {
  0: [],
  1: [[3, 2]],
  2: [[2, 1]],
  3: [[3, 1]],
  4: [[0, 1]],
  5: [
    [0, 3],
    [1, 2],
  ],
  6: [[0, 2]],
  7: [[0, 3]],
  8: [[0, 3]],
  9: [[0, 2]],
  10: [
    [0, 1],
    [2, 3],
  ],
  11: [[0, 1]],
  12: [[3, 1]],
  13: [[2, 1]],
  14: [[3, 2]],
  15: [],
};

function fmt(n: number): string {
  return n.toFixed(1);
}

/** Generate deterministic marching-squares contour SVG paths for a seeded 2D terrain field. */
export function generateTopoContours({
  seed,
  width,
  height,
  density = 10,
  scale = 1,
}: TopoMapGenerationInput): TopoContour[] {
  const seedHash = hashSeed(seed);
  const cols = Math.max(18, Math.min(64, Math.round(width / 16)));
  const rows = Math.max(14, Math.min(48, Math.round(height / 16)));
  const dx = width / cols;
  const dy = height / rows;
  const freq = (0.0085 / Math.max(0.25, scale)) * Math.max(dx, dy);

  const field: number[][] = Array.from({ length: rows + 1 }, (_, r) =>
    Array.from({ length: cols + 1 }, (__, c) => fbm2D(c * freq, r * freq, seedHash))
  );

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let r = 0; r <= rows; r += 1) {
    for (let c = 0; c <= cols; c += 1) {
      const v = field[r][c];
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
  }

  const levelCount = Math.max(4, Math.round(density));
  const span = Math.max(0.05, maxVal - minVal);
  const contours: TopoContour[] = [];

  for (let li = 1; li < levelCount; li += 1) {
    const threshold = minVal + (span * li) / levelCount;
    const segments: string[] = [];

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const tl = field[r][c];
        const tr = field[r][c + 1];
        const br = field[r + 1][c + 1];
        const bl = field[r + 1][c];

        const mask =
          (tl >= threshold ? 8 : 0) |
          (tr >= threshold ? 4 : 0) |
          (br >= threshold ? 2 : 0) |
          (bl >= threshold ? 1 : 0);

        const pairs = MS_TABLE[mask];
        if (!pairs || pairs.length === 0) continue;

        const x0 = c * dx;
        const y0 = r * dy;
        const edgePt = (edge: number): Pt => {
          if (edge === 0) return interpEdge(x0, y0, tl, x0 + dx, y0, tr, threshold);
          if (edge === 1) return interpEdge(x0 + dx, y0, tr, x0 + dx, y0 + dy, br, threshold);
          if (edge === 2) return interpEdge(x0, y0 + dy, bl, x0 + dx, y0 + dy, br, threshold);
          return interpEdge(x0, y0, tl, x0, y0 + dy, bl, threshold);
        };

        for (const [eA, eB] of pairs) {
          const [ax, ay] = edgePt(eA);
          const [bx, by] = edgePt(eB);
          segments.push(`M${fmt(ax)} ${fmt(ay)}L${fmt(bx)} ${fmt(by)}`);
        }
      }
    }

    if (segments.length > 0) {
      contours.push({
        d: segments.join(""),
        isMajor: li % 4 === 0,
        levelIndex: li,
      });
    }
  }

  return contours;
}

export function shouldAnimateTopoMap(
  animated: boolean,
  prefersReducedMotion: boolean,
  isVisible: boolean,
  isDocumentHidden: boolean,
  hasAnimationLock: boolean
): boolean {
  return (
    animated &&
    !prefersReducedMotion &&
    isVisible &&
    !isDocumentHidden &&
    hasAnimationLock
  );
}
