import { describe, expect, it } from "vitest";
import { MOSAIC_GAP, MOSAIC_HEIGHT } from "../const";
import { mosaicLayout, mosaicTileSize, powerTone, sheenSeconds, steadyReadings } from "./consumer-mosaic";
import { guessDeviceIcon } from "./device-icons";

const HOUSE: [string, number][] = [["truck", 11300], ["dryer", 5200], ["heat", 2140], ["rest", 785], ["dehumidifier", 310], ["office", 238]];

describe("mosaicLayout", () => {
  // iPhone 16, closed iPhone Duo, a narrow column, a tablet.
  for (const width of [351, 340, 260, 640]) {
    it(`fills ${width}px without overlaps and keeps every tile tappable`, () => {
      const rects = [...mosaicLayout(HOUSE, width).values()];
      expect(rects).toHaveLength(HOUSE.length);
      const covered = rects.reduce((sum, r) => sum + (r.w + MOSAIC_GAP) * (r.h + MOSAIC_GAP), 0);
      expect(covered).toBeCloseTo((width + MOSAIC_GAP) * (MOSAIC_HEIGHT + MOSAIC_GAP), 3);
      for (const r of rects) {
        expect(r.x + r.w).toBeLessThanOrEqual(width + 0.01);
        expect(r.y + r.h).toBeLessThanOrEqual(MOSAIC_HEIGHT + 0.01);
        expect(Math.min(r.w, r.h)).toBeGreaterThanOrEqual(32);
        for (const o of rects) {
          if (o === r) continue;
          expect(r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h).toBe(false);
        }
      }
    });
  }

  it("does not leave a sliver for the last tile", () => {
    const night = mosaicLayout([["fridge", 164], ["freezer", 88], ["network", 62], ["office", 34], ["lights", 12]], 351);
    for (const r of night.values()) expect(Math.min(r.w, r.h)).toBeGreaterThanOrEqual(20);
  });

  it("gives more power more room, and nothing to what draws none", () => {
    const layout = mosaicLayout([["a", 100], ["b", 1000], ["off", 0]], 351);
    const area = (key: string) => layout.get(key)!.w * layout.get(key)!.h;
    expect(area("b")).toBeGreaterThan(area("a"));
    expect(layout.has("off")).toBe(false);
    expect(mosaicLayout([], 351).size).toBe(0);
  });

  it("lets a lone device have all of it", () => {
    const only = mosaicLayout([["a", 5]], 351).get("a")!;
    expect(only).toMatchObject({ x: 0, y: 0 });
    expect(only.w).toBeCloseTo(351);
    expect(only.h).toBeCloseTo(MOSAIC_HEIGHT);
    expect(mosaicTileSize(only)).toBe("large");
  });
});

describe("steadyReadings", () => {
  it("holds a reading until it has moved far enough, and forgets what is gone", () => {
    const first = steadyReadings(new Map(), new Map([["a", 1000], ["b", 5], ["c", 40]]));
    const next = steadyReadings(first, new Map([["a", 1090], ["b", 7]]));
    expect([...next]).toEqual([["a", 1000], ["b", 5]]);
    // Small steps in one direction still add up to a move.
    expect(steadyReadings(next, new Map([["a", 1130], ["b", 9]])).get("a")).toBe(1130);
  });
});

describe("power scale", () => {
  it("runs from teal to red and stays there", () => {
    expect(powerTone(0)).toBe("#57c3cf");
    expect(powerTone(180)).toBe("#54d5ab");
    expect(powerTone(1400)).toBe("#f1cb1c");
    expect(powerTone(50000)).toBe("#ff534b");
  });

  it("moves the sheen faster the more power there is, within bounds", () => {
    expect(sheenSeconds(0)).toBe(7);
    expect(sheenSeconds(2000)).toBeLessThan(sheenSeconds(200));
    expect(sheenSeconds(1e6)).toBe(0.9);
  });
});

describe("guessDeviceIcon", () => {
  it.each([
    ["Truck charger", "mdi:car-electric"],
    ["Dishwasher", "mdi:dishwasher"],
    ["Washer", "mdi:washing-machine"],
    ["Washer / Dryer", "mdi:tumble-dryer"],
    ["Water Heater", "mdi:water-boiler"],
    ["Kitchen", "mdi:silverware-fork-knife"],
    ["Circuit 7", "mdi:power-plug"],
  ])("%s", (name, icon) => expect(guessDeviceIcon(name)).toBe(icon));
});
