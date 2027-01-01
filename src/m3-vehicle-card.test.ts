import { afterEach, describe, expect, it, vi } from "vitest";
import type { HomeAssistant, M3VehicleCardConfig } from "./types";

function templateValues(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(templateValues);
  if (value && typeof value === "object" && "values" in value) return templateValues(value.values);
  return [value];
}

const ENTITIES = { "sensor.soc": "62", "sensor.range": "186", "binary_sensor.door": "off", "lock.car": "locked", "device_tracker.car": "home" };

/** What the card puts into its template for a config and some states. */
async function rendered(config: Partial<M3VehicleCardConfig>, states: Record<string, string> = {}): Promise<unknown[]> {
  vi.stubGlobal("window", new EventTarget());
  const { M3VehicleCard } = await import("./m3-vehicle-card");
  class TestCard extends M3VehicleCard {
    public render() {
      return super.render();
    }
  }
  if (!customElements.get("test-vehicle-card")) customElements.define("test-vehicle-card", TestCard);
  const card = new (customElements.get("test-vehicle-card") as typeof TestCard)();
  card.setConfig({ type: "custom:m3-vehicle-card", energy: { battery: "sensor.soc", range: "sensor.range" }, ...config });
  const now = new Date().toISOString();
  card.hass = {
    language: "en",
    states: Object.fromEntries(
      Object.entries({ ...ENTITIES, ...states }).map(([id, state]) => [
        id,
        { entity_id: id, state, attributes: {}, last_changed: now, last_updated: now },
      ]),
    ),
  } as unknown as HomeAssistant;
  return templateValues(card.render());
}

const door = { when: { entity: "binary_sensor.door" }, text: "Door open" };

describe("Vehicle card, truck look", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("draws an electric vehicle as the truck unless classic is chosen", async () => {
    expect(await rendered({})).toContain("truck-look");
    expect(await rendered({ look: "classic" })).not.toContain("truck-look");
    expect(await rendered({ drive: "fuel", energy: { fuel_level: "sensor.soc" } })).not.toContain("truck-look");
  });

  it("gives the line to an alert, once, and says all is good only when it can check", async () => {
    const open = await rendered({ alerts: [door] }, { "binary_sensor.door": "on" });
    expect(open.filter((v) => v === "Door open")).toHaveLength(1);
    expect(open).not.toContain("All good");
    expect(await rendered({ alerts: [door] })).toContain("All good");
    expect(await rendered({ alerts: [door] }, { "binary_sensor.door": "unavailable" })).not.toContain("All good");
    expect(await rendered({})).not.toContain("All good");
  });

  it("keeps every alert when the line is left out of the layout", async () => {
    const values = await rendered({ alerts: [door], layout: ["energy", "alerts"] }, { "binary_sensor.door": "on" });
    expect(values).toContain("Door open");
  });

  it("asks for the cable when low, and shows a dash when the charge is unknown", async () => {
    expect(await rendered({}, { "sensor.soc": "12" })).toContain("Low battery, plug in");
    const gone = await rendered({}, { "sensor.soc": "unavailable" });
    expect(gone).toContain("No signal");
    expect(gone).toContain("–");
  });

  it("shows the strip only for what is mapped, in both looks", async () => {
    const both = { battery_12v: "sensor.aux", odometer: "sensor.odo" };
    const states = { "sensor.aux": "87", "sensor.odo": "12486.7" };
    expect(await rendered({}, states)).not.toContain("Odometer 12,486");
    for (const look of ["truck", "classic"] as const) {
      const values = await rendered({ ...both, look }, states);
      expect(values).toContain("12V battery 87%");
      expect(values).toContain("Odometer 12,486");
      expect(values).toContain("--m3v-digit: 6;");
    }
    expect(await rendered({ ...both, layout: ["energy", "actions"] }, states)).not.toContain("12V battery 87%");
  });

  it("warns on the line about a low 12V battery, but keeps the charge time while charging", async () => {
    const config = { battery_12v: "sensor.aux", alerts: [door] };
    expect(await rendered(config, { "sensor.aux": "34" })).toContain("12V battery low");
    expect(await rendered(config, { "sensor.aux": "87" })).toContain("All good");
    expect(await rendered(config, { "sensor.aux": "unavailable" })).not.toContain("All good");
    const charging = await rendered(
      { ...config, energy: { battery: "sensor.soc", charging: "binary_sensor.charging" } },
      { "sensor.aux": "34", "binary_sensor.charging": "on" },
    );
    expect(charging).not.toContain("12V battery low");
  });

  it("offers the map when a location is mapped and no actions are set", async () => {
    expect(await rendered({ location: "device_tracker.car" })).toContain("mdi:map-marker");
    expect(await rendered({ location: "device_tracker.car", actions: [] })).not.toContain("mdi:map-marker");
  });
});
