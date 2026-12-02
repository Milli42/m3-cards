import { describe, expect, it } from "vitest";
import type { HassEntity, HomeAssistant } from "../types";
import * as registry from "./ha-registry";

function fixtureCover(id: string, state: string, attributes: Record<string, unknown> = {}): HassEntity {
  return { entity_id: id, state, last_changed: "2026-01-01T00:00:00Z", last_updated: "2026-01-01T00:00:00Z", attributes };
}

function fixture() {
  const entries = [
    fixtureCover("cover.left", "open", { device_class: "blind" }),
    fixtureCover("cover.right", "closed", { device_class: "shade" }),
    fixtureCover("cover.hidden", "closed", { device_class: "shade" }),
    fixtureCover("cover.garage", "open", { device_class: "garage" }),
    fixtureCover("cover.unclassified", "closed"),
    fixtureCover("sensor.fake", "open", { device_class: "blind" }),
  ];
  return {
    states: Object.fromEntries(entries.map((entity) => [entity.entity_id, entity])),
    areas: { kitchen: { name: "Kitchen", icon: "mdi:silverware-fork-knife" } },
    devices: { device: { area_id: "kitchen", labels: ["downstairs"] } },
    entities: { "cover.left": { device_id: "device" }, "cover.hidden": { hidden: true } },
  } as unknown as HomeAssistant;
}

describe("blind discovery", () => {
  it("groups visible window coverings by area and keeps unassigned blinds", async () => {
    expect(registry).toHaveProperty("discoverBlindRooms");
    expect(await registry.discoverBlindRooms(fixture(), {})).toEqual([
      { areaId: "kitchen", name: "Kitchen", icon: "mdi:silverware-fork-knife", entities: ["cover.left"] },
      { entities: ["cover.right"] },
    ]);
  });

  it("allows explicitly selected unclassified covers and applies exclusions first", async () => {
    expect(await registry.discoverBlindRooms(fixture(), {
      include_entities: ["cover.unclassified", "cover.hidden", "cover.garage", "sensor.fake"],
      exclude_entities: ["cover.garage"],
    })).toEqual([{ entities: ["cover.hidden", "cover.unclassified"] }]);
  });

  it("honors area and device label filters", async () => {
    expect(await registry.discoverBlindRooms(fixture(), {
      include_area: ["kitchen"], include_labels: ["downstairs"],
    })).toMatchObject([{ areaId: "kitchen", entities: ["cover.left"] }]);
  });
});
