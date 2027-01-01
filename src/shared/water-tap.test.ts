import { describe, expect, it } from "vitest";

import { contrastRatio, parseColor } from "./contrast";
import { tapOpening, waterTone } from "./water-tap";

const FLOWS = Array.from({ length: 21 }, (_, i) => i / 20);

describe("waterTone", () => {
  it("stays within its range outside 0 to 1", () => {
    expect(waterTone("dark", -1)).toBe(waterTone("dark", 0));
    expect(waterTone("dark", 4)).toBe(waterTone("dark", 1));
    expect(new Set([0, 0.5, 1].map((f) => waterTone("dark", f))).size).toBe(3);
  });

  it("keeps the totals readable on the water at every flow, in both themes", () => {
    for (const flow of FLOWS) {
      expect(contrastRatio(parseColor("#e6e6e6")!, parseColor(waterTone("dark", flow))!)).toBeGreaterThan(4.5);
      expect(contrastRatio(parseColor("#212121")!, parseColor(waterTone("light", flow))!)).toBeGreaterThan(4.5);
    }
  });
});

describe("tapOpening", () => {
  it("rises with the flow, and quickly for household flows", () => {
    const openings = FLOWS.map(tapOpening);
    expect([...openings].sort((a, b) => a - b)).toEqual(openings);
    expect(tapOpening(0.24)).toBeGreaterThan(0.4);
    expect([tapOpening(-1), tapOpening(0), tapOpening(1), tapOpening(9)]).toEqual([0, 0, 1, 1]);
  });
});
