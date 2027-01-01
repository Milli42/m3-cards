import { describe, expect, it } from "vitest";
import type { HomeAssistant, M3UnraidCardConfig } from "../types";
import { HOT, heatOf, heatTone, pressService, resolveServer, sizeParts, toGigabytes } from "./unraid";
import { chipLevels, pulseSeconds } from "./unraid-board";

const read = (config: Partial<M3UnraidCardConfig>, states: Record<string, [string, string?]>) =>
  resolveServer(
    {
      states: Object.fromEntries(
        Object.entries(states).map(([id, [state, unit]]) => [id, { entity_id: id, state, attributes: { unit_of_measurement: unit } }]),
      ),
    } as unknown as HomeAssistant,
    { type: "custom:m3-unraid-card", ...config },
  );

describe("Unraid heat", () => {
  it("is hot at the limit of the part and critical above it", () => {
    expect(heatOf(20, 45)).toBe(0);
    expect(heatOf(45, 45)).toBeCloseTo(HOT);
    expect(heatOf(44, 45)).toBeLessThan(HOT);
    expect(heatOf(90, 45)).toBe(1);
    expect(heatOf(45, 80)).toBeLessThan(heatOf(45, 60));
  });

  it("runs from teal to red", () => {
    expect(heatTone(0)).toBe("#4fccd9");
    expect(heatTone(HOT)).toBe("#fea92f");
    expect(heatTone(1)).toBe("#fc4f4b");
  });

  it("measures Fahrenheit in Celsius but shows what the sensor says", () => {
    const { cpu } = read({ cpu_temperature: "sensor.t" }, { "sensor.t": ["125", "°F"] });
    expect(cpu?.temperature?.shown).toBe(125);
    expect(cpu?.temperature?.celsius).toBeCloseTo(51.7, 1);
  });
});

describe("Unraid sensors without a unit", () => {
  it("reads a unit written into the state, and nothing that is not a number", () => {
    const { cpu, hdd } = read(
      { cpu_usage: "sensor.c", cpu_temperature: "sensor.t", hdd_free: "sensor.f" },
      { "sensor.c": ["14.65%"], "sensor.t": ["125 °F"], "sensor.f": ["6.96 TB"] },
    );
    expect(cpu?.usage).toBe(14.65);
    expect(cpu?.temperature?.celsius).toBeCloseTo(51.7, 1);
    expect(hdd?.free).toBeCloseTo(6960);
    for (const state of ["", "hot", "2027-01-01"]) {
      expect(read({ cpu_temperature: "sensor.t" }, { "sensor.t": [state] }).cpu?.temperature).toBeUndefined();
    }
    expect(read({ cpu_temperature: "sensor.t" }, { "sensor.t": ["51.63"] }).cpu?.temperature?.celsius).toBe(51.63);
  });
});

describe("Unraid drives", () => {
  it("reads sizes in any unit and words them in GB or TB", () => {
    expect(toGigabytes(6.95888, "TB")).toBeCloseTo(6958.88);
    expect(toGigabytes(1, "TiB")).toBeCloseTo(1099.5, 1);
    expect(toGigabytes(671.82, undefined)).toBe(671.82);
    expect(sizeParts(6958.88)).toEqual({ value: 6.95888, digits: 2, unit: "TB" });
    expect(sizeParts(671.82)).toMatchObject({ digits: 0, unit: "GB" });
    expect(sizeParts(999.7).unit).toBe("TB");
  });

  it("knows how full a drive is only from a sensor or its size", () => {
    const states = { "sensor.free": ["250", "GB"], "sensor.used": ["40", "%"] } as Record<string, [string, string?]>;
    expect(read({ nvme_free: "sensor.free" }, states).nvme[0].used).toBeUndefined();
    expect(read({ nvme_free: "sensor.free", nvme_size: 1000 }, states).nvme[0].used).toBe(75);
    expect(read({ nvme_free: "sensor.free", nvme_size: 1000, nvme_used: "sensor.used" }, states).nvme[0].used).toBe(40);
  });

  it("has a second NVMe drive only when one is configured", () => {
    const states = { "sensor.a": ["38", "°C"], "sensor.b": ["41", "°C"] } as Record<string, [string, string?]>;
    expect(read({ nvme_temperature: "sensor.a" }, states).nvme).toHaveLength(1);
    expect(read({ nvme_temperature: "sensor.a", nvme_2_temperature: "sensor.b" }, states).nvme.map((d) => d.temperature?.shown)).toEqual([38, 41]);
  });

  it("fills the chips of a stick one after another", () => {
    expect(chipLevels(0)).toEqual([0, 0, 0, 0]);
    expect(chipLevels(37.5)).toEqual([1, 0.5, 0, 0]);
    expect(chipLevels(100)).toEqual([1, 1, 1, 1]);
    expect(pulseSeconds(100)).toBeLessThan(pulseSeconds(10));
  });
});

describe("Unraid parity check", () => {
  const parity = (status: string, progress = "0") =>
    read({ parity_status: "sensor.s", parity_progress: "sensor.p" }, { "sensor.s": [status], "sensor.p": [progress, "%"] }).parity!;

  it("knows a running check by its status, whatever the progress says", () => {
    for (const word of ["running", "Running", "in progress", "in_progress", "on", "Checking"]) expect(parity(word, "64").running).toBe(true);
    for (const word of ["Cancelled", "idle", "off", "Valid", "Paused", "unavailable"]) expect(parity(word, "64").running).toBe(false);
    expect(parity("running", "64").progress).toBe(64);
    expect(parity("Cancelled", "64").progress).toBeUndefined();
  });

  it("goes by the progress when there is no status", () => {
    const at = (p: string) => read({ parity_progress: "sensor.p" }, { "sensor.p": [p, "%"] }).parity!.running;
    expect([at("0"), at("12"), at("100")]).toEqual([false, true, false]);
  });

  it("words the status, and tells a failed check apart", () => {
    expect(parity("cancelled").status).toBe("Cancelled");
    expect(parity("off")).toMatchObject({ status: undefined, idle: true });
    expect(parity("invalid").failed).toBe(true);
    expect(parity("Valid").failed).toBe(false);
  });

  it("finds the service behind an entity", () => {
    expect(pressService("button.start", true)).toBe("button.press");
    expect(pressService("script.start", true)).toBe("script.turn_on");
    expect(pressService("switch.check", false)).toBe("switch.turn_off");
    expect(pressService("sensor.x", true)).toBeUndefined();
  });
});

describe("Unraid offline", () => {
  it("is offline only when nothing reports", () => {
    const config = { cpu_usage: "sensor.c", ram_usage: "sensor.r" };
    expect(read(config, { "sensor.c": ["unavailable"], "sensor.r": ["unknown"] }).offline).toBe(true);
    expect(read(config, { "sensor.c": ["unavailable"], "sensor.r": ["46"] }).offline).toBe(false);
    expect(read({}, {}).offline).toBe(false);
  });
});
