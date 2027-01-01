import { describe, expect, it } from "vitest";
import { parseColor } from "./contrast";
import { PACK_CELLS, batteryTone, packCells } from "./vehicle-truck";

describe("batteryTone", () => {
  it("runs from red through yellow to green and teal", () => {
    const [red, yellow, green, teal] = [5, 46, 80, 100].map((p) => parseColor(batteryTone(p))!);
    expect(red[0]).toBeGreaterThan(red[1] * 2);
    expect(yellow[0]).toBeGreaterThan(200);
    expect(yellow[1]).toBeGreaterThan(200);
    expect(green[1]).toBeGreaterThan(green[0] * 1.5);
    expect(teal[2]).toBeGreaterThan(teal[0] * 2);
  });

  it("is a colour at every charge, and holds at both ends", () => {
    for (let p = 0; p <= 100; p++) expect(batteryTone(p)).toMatch(/^#[0-9a-f]{6}$/);
    expect(batteryTone(0)).toBe(batteryTone(6));
    expect(batteryTone(-5)).toBe(batteryTone(0));
    expect(batteryTone(120)).toBe(batteryTone(100));
  });
});

describe("packCells", () => {
  it("fills whole cells and part of the next", () => {
    const cells = packCells(62);
    expect(cells).toHaveLength(PACK_CELLS);
    expect(cells.slice(0, 6)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(cells[6]).toBeCloseTo(0.2);
    expect(cells.slice(7)).toEqual([0, 0, 0]);
  });

  it("is empty when the charge is unknown", () => {
    expect(packCells(undefined).every((c) => c === 0)).toBe(true);
  });
});
