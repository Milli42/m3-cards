import { afterEach, describe, expect, it, vi } from "vitest";
import type { HomeAssistant, M3TopConsumersCardConfig } from "./types";

function values(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(values);
  if (value && typeof value === "object" && "values" in value) {
    // repeat(items, key, template) keeps its rows in a function until it is drawn.
    const parts = value.values;
    if ("_$litDirective$" in value && Array.isArray(parts) && Array.isArray(parts[0]) && typeof parts[2] === "function") {
      return parts[0].flatMap((item: unknown) => values(parts[2](item)));
    }
    return values(parts);
  }
  return [value];
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

async function setup(entity: string, source: M3TopConsumersCardConfig["source"] = "entities") {
  vi.stubGlobal("window", new EventTarget());
  const { M3TopConsumersCard } = await import("./m3-top-consumers-card");
  class TestCard extends M3TopConsumersCard {
    public setPeriod(period: M3TopConsumersCardConfig["period"], options?: Partial<M3TopConsumersCardConfig>) {
      this.setConfig({ type: "custom:m3-top-consumers-card", period, source, entities: [{ entity }], ...options });
      this.willUpdate(new Map([["_config", undefined]]));
    }
    public renderedValues() { return values(this.render()); }
  }
  const requests: Array<(response: unknown) => void> = [];
  const card = new TestCard();
  card.hass = {
    states: {}, language: "en", callWS: () => new Promise((resolve) => requests.push(resolve)),
  } as unknown as HomeAssistant;
  return { card, requests };
}

it("loads the same period again when its first request finished in Live mode", async () => {
  const { card, requests } = await setup("sensor.return_meter");
  card.setPeriod("yesterday");
  expect(requests).toHaveLength(1);
  card.setPeriod("live");
  requests[0]({ "sensor.return_meter": [{ change: 11 }] });
  await new Promise((resolve) => setTimeout(resolve, 0));
  card.setPeriod("yesterday");
  // Yesterday has a stable window, so Recorder can reuse its cached response.
  await vi.waitFor(() => expect(card.renderedValues()).toContain("11.00"));
});

it("never displays the old period's data after switching through Live", async () => {
  const { card, requests } = await setup("sensor.meter");
  card.setPeriod("today");
  expect(requests).toHaveLength(1);
  card.setPeriod("live");
  card.setPeriod("yesterday");
  requests[0]({ "sensor.meter": [{ change: 42 }] });
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  expect(card.renderedValues()).not.toContain("42.00");
  requests[1]({ "sensor.meter": [{ change: 17 }] });
  await vi.waitFor(() => expect(card.renderedValues()).toContain("17.00"));
});


it("does not start Recorder when Energy discovery completes in Live mode", async () => {
  const { card, requests } = await setup("sensor.energy_meter", "energy");
  card.setPeriod("today");
  expect(requests).toHaveLength(1);
  card.setPeriod("live");
  requests[0]({ device_consumption: [{ stat_consumption: "sensor.energy_meter" }] });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(requests).toHaveLength(1);
});

it("does not reuse yesterday's result after spending midnight in Live", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 21, 23, 59));
  const { card, requests } = await setup("sensor.overnight_meter");
  card.setPeriod("yesterday");
  requests[0]({ "sensor.overnight_meter": [{ change: 27 }] });
  await vi.waitFor(() => expect(card.renderedValues()).toContain("27.00"));
  card.setPeriod("live");
  vi.setSystemTime(new Date(2026, 10, 22, 0, 1));
  card.setPeriod("yesterday");
  expect(card.renderedValues()).not.toContain("27.00");
  expect(requests).toHaveLength(2);
  requests[1]({ "sensor.overnight_meter": [{ change: 8 }] });
  await vi.waitFor(() => expect(card.renderedValues()).toContain("8.00"));
});


it("does not start historical tariff reads after switching to Live", async () => {
  const { card, requests } = await setup("sensor.cost_meter");
  card.setPeriod("today", { unit_mode: "cost", price_source: "energy_dashboard" });
  requests[0]({ "sensor.cost_meter": [{ change: 3 }] });
  await vi.waitFor(() => expect(requests).toHaveLength(3));
  card.setPeriod("live");
  const prefs = { energy_sources: [{ type: "grid", stat_cost: "sensor.grid_cost", stat_energy_from: "sensor.grid_usage" }] };
  requests[1](prefs);
  requests[2](prefs);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(requests).toHaveLength(3);
});


it("retries a cancelled tariff lookup when returning to the same historical settings", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 23, 12));
  const { card, requests } = await setup("sensor.tariff_retry");
  const options = { unit_mode: "cost", price_source: "energy_dashboard" } as const;
  card.setPeriod("yesterday", options);
  requests[0]({ "sensor.tariff_retry": [{ change: 3 }] });
  await vi.waitFor(() => expect(requests).toHaveLength(3));
  card.setPeriod("live");
  const prefs = { energy_sources: [{ type: "grid", stat_cost: "sensor.retry_grid_cost", stat_energy_from: "sensor.retry_grid_usage" }] };
  requests[1](prefs);
  requests[2](prefs);
  // Resume after the pricing helper sees Live but before the card handles its result.
  for (let i = 0; i < 3; i++) await Promise.resolve();
  card.setPeriod("yesterday", options);
  await vi.waitFor(() => expect(requests).toHaveLength(5));
  requests[3](prefs);
  requests[4](prefs);
  await vi.waitFor(() => expect(requests).toHaveLength(7));
  requests[5]({ "sensor.retry_grid_cost": [{ change: 2 }] });
  requests[6]({ "sensor.retry_grid_usage": [{ change: 4 }] });
  await vi.waitFor(() => expect(card.renderedValues()).toContain("€1.50"));
});

async function live(powers: Record<string, number>, home?: number, options?: Partial<M3TopConsumersCardConfig>) {
  const { card, requests } = await setup("sensor.meter");
  const power = (readings: Record<string, number>) => {
    card.hass = {
      ...card.hass!,
      states: Object.fromEntries(Object.entries({ ...readings, ...(home === undefined ? {} : { whole_home: home }) }).map(([id, watts]) => [
        `sensor.${id}`,
        { entity_id: `sensor.${id}`, state: String(watts), attributes: { unit_of_measurement: "W" }, last_changed: "", last_updated: "" },
      ])),
    };
  };
  power(powers);
  card.setPeriod("live", {
    power_entities: Object.keys(powers).map((id) => ({ entity: `sensor.${id}` })),
    power_entity: home === undefined ? undefined : "sensor.whole_home",
    ...options,
  });
  return { card, requests, power };
}

const POWERS = { heater: 250, pc: 175, oven: 100, fridge: 75, idle: 0, export: -10 };

it("starts classic Live in a compact summary with the total and active device count", async () => {
  const { card, requests } = await live(POWERS, 650, { look: "classic" });

  const summary = card.renderedValues();
  expect(summary).toContain("Live · 4 devices");
  expect(summary).toContain("650 W");
  expect(summary).not.toContain("1 more devices");
  expect(summary).not.toContain("Untracked: 50 W");
  expect(card.getCardSize()).toBeLessThan(5);
  expect(card.getGridOptions().min_rows).toBe(1);
  expect(requests).toHaveLength(0);
});

describe("Live as a mosaic", () => {
  const tile = (values: unknown[], name: string) => values.filter((v) => v === `sensor.${name}`).length > 0;

  it("gives every device and the untracked rest a tile while they fit", async () => {
    const { card, requests } = await live(POWERS, 650);
    const values = card.renderedValues();
    expect(values).toContain("4 drawing power now");
    for (const name of ["heater", "pc", "oven", "fridge"]) expect(tile(values, name)).toBe(true);
    expect(tile(values, "idle")).toBe(false);
    expect(values).toContain("Untracked, 8% of the house, 50 W");
    expect(values.some((v) => String(v).endsWith(" more"))).toBe(false);
    expect(requests).toHaveLength(0);
  });

  it("folds what is left after the five largest into one tile", async () => {
    const { card } = await live({ a: 10, b: 900, c: 800, d: 700, e: 600, f: 500, g: 20 });
    const values = card.renderedValues();
    expect(values).toContain("2 more");
    expect(values).toContain("2 more, 30 W. Show all");
    expect(tile(values, "a")).toBe(false);
    expect(tile(values, "f")).toBe(true);
    // Without a whole-home sensor a share can only be one of what is measured.
    expect(values.some((v) => String(v).includes("% of tracked power"))).toBe(true);
    expect(values.some((v) => String(v).includes("of the house"))).toBe(false);
  });

  it("leaves the small ones out when the rest is hidden", async () => {
    const { card } = await live({ a: 10, b: 900, c: 800, d: 700, e: 600, f: 500, g: 20 }, undefined, { rest_mode: "hide" });
    expect(card.renderedValues().some((v) => String(v).endsWith(" more"))).toBe(false);
  });

  it("shows new readings at once but holds the tiles still until power really moves", async () => {
    const { card, power } = await live({ a: 1000, b: 500 });
    const places = () => card.renderedValues().filter((v) => String(v).startsWith("left:")).map((v) => String(v).split(" background")[0]);
    const before = places();
    expect(before).toHaveLength(2);
    power({ a: 1050, b: 480 });
    expect(card.renderedValues()).toContain("480");
    expect(places()).toEqual(before);
    power({ a: 1000, b: 1500 });
    expect(places()).not.toEqual(before);
  });

  it("says so when nothing is drawing power", async () => {
    const { card } = await live({ a: 0 });
    expect(card.renderedValues()).toContain("No active devices");
  });

  it("drops what an energy monitor adds to a circuit's name, and finds it an icon", async () => {
    const { card } = await live({ x: 2000 });
    card.hass!.states["sensor.x"].attributes.friendly_name = "Heat Pump Power Minute Average";
    const values = card.renderedValues();
    expect(values).toContain("Heat Pump");
    expect(values).toContain("mdi:heat-pump");
  });
});
