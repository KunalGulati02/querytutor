export interface OverflowViolator {
  tag: string;
  id: string;
  className: string;
  scrollWidth: number;
  clientWidth: number;
  overflowX: string;
  textSample: string;
}

/**
 * Inspects every element inside `root` and flags any element whose content
 * overflows horizontally (`scrollWidth > clientWidth`) without an `overflow-x`
 * of `auto` or `scroll`.
 */
export function findOverflowViolators(
  root: Element,
  getStyle: (el: Element) => { overflowX: string; display?: string } = (el) =>
    window.getComputedStyle(el),
): OverflowViolator[] {
  const violators: OverflowViolator[] = [];
  const nodes = [root, ...Array.from(root.querySelectorAll("*"))];

  for (const el of nodes) {
    const style = getStyle(el);
    if (style.display === "none") continue;
    if (typeof SVGElement !== "undefined" && el instanceof SVGElement) continue;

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
