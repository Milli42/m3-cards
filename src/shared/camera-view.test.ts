import { describe, expect, it } from "vitest";
import { coverOf, dragged, keepIn, viewTransform, wholeZoom, zoomedAt } from "./camera-view";

const FRAME = 16 / 9;
const wide = coverOf(32 / 9, FRAME);
const same = coverOf(FRAME, FRAME);
const middle = { x: 0.5, y: 0.5, zoom: 1 };

describe("camera view", () => {
  it("fills the frame with a picture of any shape", () => {
    expect(wide).toEqual({ w: 2, h: 1 });
    expect(coverOf(FRAME / 2, FRAME)).toEqual({ w: 1, h: 2 });
    expect([wholeZoom(wide), wholeZoom(same)]).toEqual([0.5, 1]);
  });

  it("lets a wide picture be dragged to its edges and no further", () => {
    expect(dragged(middle, wide, 0.2, 0.3)).toEqual({ x: 0.4, y: 0.5, zoom: 1 });
    expect(dragged(middle, wide, 5, 0).x).toBe(0.25);
    expect(dragged(middle, wide, -5, 0).x).toBe(0.75);
    expect(dragged(middle, same, 0.2, 0.2)).toEqual(middle);
  });

  it("zooms around the fingers", () => {
    // The point of the picture under (0.8, 0.5) is the same before and after.
    const at = (v: typeof middle, p: number) => v.x + (p - 0.5) / (wide.w * v.zoom);
    const near = zoomedAt(middle, wide, 3, 0.8, 0.5);
    expect(near.zoom).toBe(3);
    expect(at(near, 0.8)).toBeCloseTo(at(middle, 0.8));
  });

  it("stops at the whole picture and centers it", () => {
    expect(zoomedAt({ x: 0.75, y: 0.5, zoom: 1 }, wide, 0.01)).toEqual({ x: 0.5, y: 0.5, zoom: 0.5 });
    expect(keepIn({ x: 0, y: 0, zoom: 99 }, same).zoom).toBeLessThan(10);
  });

  it("places the picture", () => {
    expect(viewTransform(middle, same)).toBe("translate(0.000%, 0.000%) scale(1.0000)");
    expect(viewTransform(middle, wide)).toBe("translate(-25.000%, 0.000%) scale(1.0000)");
  });
});
