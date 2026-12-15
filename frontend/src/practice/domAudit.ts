export interface OverflowViolator {
  tag: string;
  id: string;
  className: string;
  scrollWidth: number;
  clientWidth: number;
  overflowX: string;
  textSample: string;
}

export interface OverlapViolator {
  a: string;
  b: string;
  overlapW: number;
  overlapH: number;
}

export interface ContainmentViolator {
  el: string;
  container: string;
  overflowX: string;
  left: number;
  right: number;
  containerLeft: number;
  containerRight: number;
}

export interface LayoutAuditReport {
  overflow: OverflowViolator[];
  overlaps: OverlapViolator[];
  containment: ContainmentViolator[];
}

export interface AuditStyle {
  overflowX: string;
  overflowY?: string;
  display?: string;
  visibility?: string;
  opacity?: string;
  position?: string;
}

export interface AuditRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface AuditOptions {
  getStyle?: (el: Element) => AuditStyle;
  getRect?: (el: Element) => AuditRect;
  getClientRects?: (el: Element) => AuditRect[];
  viewportWidth?: number;
}

function defaultStyle(el: Element): AuditStyle {
  return window.getComputedStyle(el);
}

function defaultRect(el: Element): AuditRect {
  const r = el.getBoundingClientRect();
  return {
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

function defaultClientRects(el: Element): AuditRect[] {
  if (typeof el.getClientRects !== "function") {
    return [defaultRect(el)];
  }
  const rects = Array.from(el.getClientRects()).map((r) => ({
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  }));
  return rects.length > 0 ? rects : [defaultRect(el)];
}

function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const idPart = el.id ? `#${el.id}` : "";
  const aria = el.getAttribute("aria-label");
  const ariaPart = aria ? `[${aria}]` : "";
  const raw = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
  const textPart = raw ? `("${raw}")` : "";
  return `${tag}${idPart}${ariaPart}${textPart}`;
}

function isDeliberateLayer(el: Element): boolean {
  if (typeof SVGElement !== "undefined" && el instanceof SVGElement) return true;
  if (typeof el.closest === "function" && el.closest("svg")) return true;
  if (typeof el.hasAttribute === "function" && el.hasAttribute("data-scroll-fade")) return true;
  if (typeof el.getAttribute === "function" && el.getAttribute("aria-hidden") === "true") return true;
  if (el.classList && typeof el.classList.contains === "function" && el.classList.contains("sr-only")) {
    return true;
  }
  return false;
}

function isVisibleElement(
  el: Element,
  getStyle: (el: Element) => AuditStyle,
  getRect: (el: Element) => AuditRect,
): boolean {
  if (isDeliberateLayer(el)) return false;
  const style = getStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  if (style.opacity !== undefined && parseFloat(style.opacity) === 0) return false;
  const rect = getRect(el);
  return rect.width > 0 && rect.height > 0;
}

function hasDirectText(el: Element): boolean {
  if (el.tagName === "SCRIPT" || el.tagName === "STYLE") return false;
  return Array.from(el.childNodes).some(
    (n) => n.nodeType === 3 && Boolean(n.textContent && n.textContent.trim().length > 0),
  );
}

function clipRectToAncestors(
  el: Element,
  rect: AuditRect,
  root: Element,
  getStyle: (el: Element) => AuditStyle,
  getRect: (el: Element) => AuditRect,
): AuditRect | null {
  let left = rect.left;
  let top = rect.top;
  let right = rect.right;
  let bottom = rect.bottom;

  let cur = el.parentElement;
  while (cur) {
    const cs = getStyle(cur);
    const clipsX = cs.overflowX === "hidden" || cs.overflowX === "clip" || cs.overflowX === "auto" || cs.overflowX === "scroll";
    const oy = cs.overflowY ?? cs.overflowX;
    const clipsY = oy === "hidden" || oy === "clip" || oy === "auto" || oy === "scroll";
    if (clipsX || clipsY) {
      const cr = getRect(cur);
      if (clipsX && cr.width > 0) {
        left = Math.max(left, cr.left);
        right = Math.min(right, cr.right);
      }
      if (clipsY && cr.height > 0) {
        top = Math.max(top, cr.top);
        bottom = Math.min(bottom, cr.bottom);
      }
    }
    if (cur === root) break;
    cur = cur.parentElement;
  }

  const width = right - left;
  const height = bottom - top;
  if (width <= 1 || height <= 1) return null;
  return { left, top, right, bottom, width, height };
}

/**
 * Inspects every element inside `root` and flags any element whose content
 * overflows horizontally (`scrollWidth > clientWidth`) without an `overflow-x`
 * of `auto` or `scroll`.
 */
export function findOverflowViolators(
  root: Element,
  getStyle: (el: Element) => AuditStyle = defaultStyle,
): OverflowViolator[] {
  const violators: OverflowViolator[] = [];
  const nodes = [root, ...Array.from(root.querySelectorAll("*"))];

  for (const el of nodes) {
    if (isDeliberateLayer(el)) continue;
    const style = getStyle(el);
    if (style.display === "none" || style.visibility === "hidden") continue;

    const sw = (el as HTMLElement).scrollWidth ?? el.scrollWidth ?? 0;
    const cw = (el as HTMLElement).clientWidth ?? el.clientWidth ?? 0;
    if (cw === 0 || sw <= cw + 1) continue;

    if (style.overflowX !== "auto" && style.overflowX !== "scroll") {
      violators.push({
        tag: el.tagName.toLowerCase(),
        id: el.id || "",
        className: typeof el.className === "string" ? el.className : "",
        scrollWidth: sw,
        clientWidth: cw,
        overflowX: style.overflowX,
        textSample: (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60),
      });
    }
  }

  return violators;
}

/**
 * Checks that no two visible interactive or text-bearing elements within the same
 * visual layer have overlapping bounding boxes.
 */
export function findOverlappingElements(
  root: Element,
  options: AuditOptions = {},
): OverlapViolator[] {
  const getStyle = options.getStyle ?? defaultStyle;
  const getRect = options.getRect ?? defaultRect;
  const getClientRects = options.getClientRects ?? defaultClientRects;

  const candidates = Array.from(
    root.querySelectorAll('button, a, input, textarea, select, [role="button"], span, p, h1, h2, h3, h4, label, code, li, th, td'),
  );

  interface Entry {
    el: Element;
    dialog: Element | null;
    rects: AuditRect[];
  }

  const entries: Entry[] = [];
  for (const el of candidates) {
    if (!isVisibleElement(el, getStyle, getRect)) continue;
    const isInteractive = el.matches('button, a, input, textarea, select, [role="button"]');
    if (!isInteractive && !hasDirectText(el)) continue;

    const style = getStyle(el);
    const rawRects =
      !isInteractive && style.display === "inline" ? getClientRects(el) : [getRect(el)];
    const clippedRects = rawRects
      .map((r) => clipRectToAncestors(el, r, root, getStyle, getRect))
      .filter((r): r is AuditRect => r !== null);
    if (clippedRects.length === 0) continue;

    entries.push({
      el,
      dialog: el.closest('[role="dialog"], [role="alertdialog"]'),
      rects: clippedRects,
    });
  }

  const overlaps: OverlapViolator[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i];
      const b = entries[j];
      if (a.dialog !== b.dialog) continue;
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;

      let bestW = 0;
      let bestH = 0;
      for (const ra of a.rects) {
        for (const rb of b.rects) {
          const ix = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          const iy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (ix > 1.5 && iy > 1.5 && ix * iy > bestW * bestH) {
            bestW = ix;
            bestH = iy;
          }
        }
      }

      if (bestW > 1.5 && bestH > 1.5) {
        const descA = describeElement(a.el);
        const descB = describeElement(b.el);
        const key = [descA, descB].sort().join(" || ");
        if (!seen.has(key)) {
          seen.add(key);
          overlaps.push({
            a: descA,
            b: descB,
            overlapW: Math.round(bestW),
            overlapH: Math.round(bestH),
          });
        }
      }
    }
  }

  return overlaps;
}

/**
 * Checks that no visible element extends past the left or right edge of its
 * nearest clipping or scrolling container unless that container scrolls horizontally.
 */
export function findContainmentViolators(
  root: Element,
  options: AuditOptions = {},
): ContainmentViolator[] {
  const getStyle = options.getStyle ?? defaultStyle;
  const getRect = options.getRect ?? defaultRect;
  const viewportWidth =
    options.viewportWidth ?? (typeof window !== "undefined" ? window.innerWidth : 0);

  const violators: ContainmentViolator[] = [];
  const nodes = Array.from(root.querySelectorAll("*"));

  for (const el of nodes) {
    if (!isVisibleElement(el, getStyle, getRect)) continue;
    const elStyle = getStyle(el);

    let container: Element | null = el.parentElement;
    let containerOverflow = "visible";
    if (elStyle.position === "fixed") {
      container = null;
    } else {
      while (container) {
        const cs = getStyle(container);
        if (
          cs.overflowX === "auto" ||
          cs.overflowX === "scroll" ||
          cs.overflowX === "hidden" ||
          cs.overflowX === "clip"
        ) {
          containerOverflow = cs.overflowX;
          break;
        }
        if (container === root) break;
        container = container.parentElement;
      }
    }

    if (containerOverflow === "auto" || containerOverflow === "scroll") {
      continue;
    }

    const r = getRect(el);
    if (
      !container ||
      (typeof document !== "undefined" &&
        (container === document.body || container === document.documentElement))
    ) {
      if (viewportWidth > 0 && (r.left < -1.5 || r.right > viewportWidth + 1.5)) {
        violators.push({
          el: describeElement(el),
          container: "viewport",
          overflowX: "viewport",
          left: Math.round(r.left),
          right: Math.round(r.right),
          containerLeft: 0,
          containerRight: viewportWidth,
        });
      }
      continue;
    }

    const cr = getRect(container);
    if (cr.width <= 0) continue;
    if (r.left < cr.left - 1.5 || r.right > cr.right + 1.5) {
      violators.push({
        el: describeElement(el),
        container: describeElement(container),
        overflowX: containerOverflow,
        left: Math.round(r.left),
        right: Math.round(r.right),
        containerLeft: Math.round(cr.left),
        containerRight: Math.round(cr.right),
      });
    }
  }

  return violators;
}

export function runLayoutAudit(
  root: Element,
  options: AuditOptions = {},
): LayoutAuditReport {
  return {
    overflow: findOverflowViolators(root, options.getStyle),
    overlaps: findOverlappingElements(root, options),
    containment: findContainmentViolators(root, options),
  };
}
