import { describe, expect, it } from "vitest";
import type { HassEntity, HomeAssistant, M3TopConsumersCardConfig } from "../types";
import { findEnergySensor, periodUsage, readWattHours, usageCurrency, usagePeriods } from "./period-usage";

type Row = [id: string, state: string, unit: string | undefined, name?: string, device?: string];

function hass(rows: Row[], currency?: string): HomeAssistant {
  return {
    states: Object.fromEntries(rows.map(([id, state, unit, name]) => [
      `sensor.${id}`, { entity_id: `sensor.${id}`, state, attributes: { unit_of_measurement: unit, friendly_name: name }, last_changed: "", last_updated: "" } as HassEntity,
    ])),
    entities: Object.fromEntries(rows.map(([id, , , , device]) => [`sensor.${id}`, { device_id: device }])),
    config: { currency },
  } as unknown as HomeAssistant;
}

const config = (options: Partial<M3TopConsumersCardConfig>): M3TopConsumersCardConfig => ({ type: "custom:m3-top-consumers-card", ...options });

describe("finding a device's energy sensors", () => {
  it("takes the day's and the month's sensor of the same device", () => {
    const h = hass([
      ["a", "1", "W", "Dryer Power Minute Average", "dryer"],
      ["b", "1", "kWh", "Dryer Energy Today", "dryer"],
      ["c", "1", "kWh", "Dryer Energy This Month", "dryer"],
      ["d", "1", "kWh", "Dryer Energy Last Month", "dryer"],
      ["e", "1", "kWh", "Oven Energy Today", "oven"],
    ]);
    expect(findEnergySensor(h, "sensor.a", "today")).toBe("sensor.b");
    expect(findEnergySensor(h, "sensor.a", "month")).toBe("sensor.c");
  });

  it("goes by the entity id when the sensors were renamed", () => {
    const h = hass([["dryer_1min", "1", "W", "Dryer", "d"], ["dryer_1d", "1", "kWh", "Dryer", "d"], ["dryer_1mon", "1", "kWh", "Dryer", "d"]]);
    expect(findEnergySensor(h, "sensor.dryer_1min", "today")).toBe("sensor.dryer_1d");
    expect(findEnergySensor(h, "sensor.dryer_1min", "month")).toBe("sensor.dryer_1mon");
  });

  it("tells the circuits of one device apart by name, and guesses nothing otherwise", () => {
    const rows: Row[] = [
      ["a", "1", "W", "Dryer Power", "panel"],
      ["b", "1", "kWh", "Dryer Energy Today", "panel"],
      ["c", "1", "kWh", "Oven Energy Today", "panel"],
      ["x", "1", "W", "Pump", "panel"],
    ];
    expect(findEnergySensor(hass(rows), "sensor.a", "today")).toBe("sensor.b");
    expect(findEnergySensor(hass(rows), "sensor.x", "today")).toBeUndefined();
    expect(findEnergySensor(hass([["a", "1", "W", "Dryer Power"]]), "sensor.a", "today")).toBeUndefined();
  });
});

describe("a period's usage", () => {
  it("normalizes energy units and leaves out what is no energy", () => {
    const read = (state: string, unit?: string) => readWattHours(hass([["a", state, unit]]).states["sensor.a"]);
    expect(read("1.5", "kWh")).toBe(1500);
    expect(read("2", "MWh")).toBe(2_000_000);
    expect(read("3")).toBe(3000);
    for (const [state, unit] of [["5", "W"], ["unavailable", "kWh"], ["-1", "kWh"], [" ", "kWh"]]) expect(read(state, unit)).toBeUndefined();
  });

  it("prices energy from the whole home and prefers the configured sensors", () => {
    const h = hass([
      ["a", "1", "W", "Truck Power", "truck"], ["found", "5", "kWh", "Truck Energy Today", "truck"], ["own", "4000", "Wh"],
      ["cost", "2", "USD"], ["energy", "10", "kWh"],
    ]);
    const options = { today_cost: "sensor.cost", today_energy: "sensor.energy" };
    const found = periodUsage(h, config({ ...options, power_entities: [{ entity: "sensor.a" }] }), "today");
    expect(found.price).toBeCloseTo(0.2);
    expect(found.readings.devices).toEqual(new Map([["sensor.a", 5000]]));
    expect(found.readings.untracked).toBe(5000);
    const own = periodUsage(h, config({ ...options, power_entities: [{ entity: "sensor.a", today_energy: "sensor.own" }] }), "today");
    expect(own.readings.devices).toEqual(new Map([["sensor.a", 4000]]));
  });

  it("has no price before anything was used, and no device for the whole home itself", () => {
    const h = hass([["home", "1", "W", "Home Power", "main"], ["energy", "0", "kWh", "Home Energy Today", "main"], ["cost", "0", "$"]]);
    const usage = periodUsage(h, config({ today_cost: "sensor.cost", today_energy: "sensor.energy", power_entities: [{ entity: "sensor.home" }] }), "today");
    expect(usage.price).toBeUndefined();
    expect(usage.sensors.size).toBe(0);
  });

  it("offers a tab only for a period with a whole-home sensor", () => {
    expect(usagePeriods(config({}))).toEqual([]);
    expect(usagePeriods(config({ month_cost: "sensor.a" }))).toEqual(["month"]);
    expect(usagePeriods(config({ month_cost: "sensor.a", today_energy: "sensor.b" }))).toEqual(["today", "month"]);
  });

  it("takes the currency from the config, then the sensors, then Home Assistant", () => {
    const h = hass([["a", "1", "$"], ["b", "1", "kWh"]], "CAD");
    expect(usageCurrency(h, config({ currency: "eur", today_cost: "sensor.a" }))).toBe("EUR");
    expect(usageCurrency(h, config({ today_cost: "sensor.a" }))).toBe("USD");
    expect(usageCurrency(h, config({ today_cost: "sensor.b" }))).toBe("CAD");
    expect(usageCurrency(hass([]), config({}))).toBeUndefined();
  });
});
