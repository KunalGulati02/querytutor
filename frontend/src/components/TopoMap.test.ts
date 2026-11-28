import { describe, expect, it } from "vitest";
import {
  generateTopoContours,
  shouldAnimateTopoMap,
} from "./topoGenerator";

describe("TopoMap contour generation", () => {
  it("produces deterministic contour paths for the same seed", () => {
    const first = generateTopoContours({
      seed: "querytutor-home",
      width: 480,
      height: 200,
      density: 12,
      scale: 1,
    });
    const second = generateTopoContours({
      seed: "querytutor-home",
      width: 480,
      height: 200,
      density: 12,
      scale: 1,
    });
    const different = generateTopoContours({
      seed: "different-topic",
      width: 480,
      height: 200,
      density: 12,
      scale: 1,
    });

    expect(first.length).toBeGreaterThan(3);
    expect(first).toEqual(second);
    expect(first).not.toEqual(different);
    expect(first.some((c) => c.isMajor)).toBe(true);
  });

  it("disables animation when prefers-reduced-motion or hidden", () => {
    expect(shouldAnimateTopoMap(true, true, true, false, true)).toBe(false);
    expect(shouldAnimateTopoMap(true, false, false, false, true)).toBe(false);
    expect(shouldAnimateTopoMap(true, false, true, true, true)).toBe(false);
    expect(shouldAnimateTopoMap(true, false, true, false, false)).toBe(false);
    expect(shouldAnimateTopoMap(true, false, true, false, true)).toBe(true);
  });
});
