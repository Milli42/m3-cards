import { afterEach, describe, expect, it, vi } from "vitest";
import type { HomeAssistant } from "./types";

function templateValues(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(templateValues);
  if (value && typeof value === "object" && "values" in value) return templateValues(value.values);
  return [value];
}

/** Opens or closes the line that folds the closed items away. */
function toggleFold(card: object): void {
  Reflect.set(card, "_closedOpen", !Reflect.get(card, "_closedOpen"));
}

describe("Openings card", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps every lock and cover on show and folds only closed sensors", async () => {
    vi.stubGlobal("window", new EventTarget());
    const { M3OpeningsCard } = await import("./m3-openings-card");
    class TestCard extends M3OpeningsCard {
      public render() {
        return super.render();
      }
    }
    const last_changed = "2026-11-19T00:00:00Z";
    const states = {
      "cover.garage": { entity_id: "cover.garage", state: "open", attributes: {}, last_changed },
      "lock.front": { entity_id: "lock.front", state: "unlocked", attributes: {}, last_changed },
      "lock.back": { entity_id: "lock.back", state: "locked", attributes: {}, last_changed },
      "binary_sensor.window": { entity_id: "binary_sensor.window", state: "off", attributes: {}, last_changed },
      "binary_sensor.side_door": { entity_id: "binary_sensor.side_door", state: "unavailable", attributes: {}, last_changed },
    };
    const card = new TestCard();
    card.setConfig({
      type: "custom:m3-openings-card",
      entities: Object.keys(states),
      max_chips: 1,
    });
    card.hass = { states, language: "en" } as unknown as HomeAssistant;

    const values = templateValues(card.render());
    expect(values).toContain("cover.garage");
    expect(values).toContain("lock.front");
    expect(values).toContain("Close");
    expect(values).toContain("Lock");
    // The closed lock can be operated without unfolding anything. The sensor
    // that does not answer is on show and not counted as closed.
    expect(values).toContain("Unlock: lock.back");
    expect(values).toContain("binary_sensor.side_door");
    expect(values).not.toContain("binary_sensor.window");
    expect(values).toContain("1 more closed");

    card.hass = {
      language: "en",
      states: {
        ...states,
        "cover.garage": { ...states["cover.garage"], state: "closed" },
        "lock.front": { ...states["lock.front"], state: "locked" },
        "binary_sensor.side_door": { ...states["binary_sensor.side_door"], state: "off" },
      },
    } as unknown as HomeAssistant;
    const secure = templateValues(card.render());
    expect(secure).toContain("All secure");
    expect(secure).toContain("Open");
    expect(secure).toContain("Unlock");
    expect(secure).not.toContain("binary_sensor.window");
    toggleFold(card);
    expect(templateValues(card.render())).toContain("binary_sensor.window");
  });
  it.each(["on", "unavailable"])("shows closed cover controls when a sensor is %s", async (state) => {
    vi.stubGlobal("window", new EventTarget());
    const { M3OpeningsCard } = await import("./m3-openings-card");
    class TestCard extends M3OpeningsCard {
      public render() {
        return super.render();
      }
    }
    const last_changed = "2026-11-19T00:00:00Z";
    const states = {
      "binary_sensor.window": { entity_id: "binary_sensor.window", state, attributes: {}, last_changed },
      "cover.gate": { entity_id: "cover.gate", state: "closed", attributes: { friendly_name: "Gate" }, last_changed },
      "cover.offline": { entity_id: "cover.offline", state: "unavailable", attributes: {}, last_changed },
    };
    const card = new TestCard();
    const config = { type: "custom:m3-openings-card" as const, entities: Object.keys(states) };
    card.setConfig(config);
    card.hass = { states, language: "en" } as unknown as HomeAssistant;

    const values = templateValues(card.render());
    expect(values).toContain("Open: Gate");
    expect(values).toContain("cover.offline");
    expect(values).not.toContain("Open: cover.offline");
    expect(values).not.toContain("1 more closed");

    card.setConfig({ ...config, show_open_controls: false });
    expect(templateValues(card.render())).toContain("Gate");
    expect(templateValues(card.render())).not.toContain("Open: Gate");
  });

  it("shows a lock and the sensor on its door as one", async () => {
    vi.stubGlobal("window", new EventTarget());
    const { M3OpeningsCard } = await import("./m3-openings-card");
    class TestCard extends M3OpeningsCard {
      public render() {
        return super.render();
      }
    }
    const last_changed = "2026-11-19T00:00:00Z";
    const name = { friendly_name: "Back Door" };
    const states = {
      "lock.back": { entity_id: "lock.back", state: "locked", attributes: name, last_changed },
      "binary_sensor.back": { entity_id: "binary_sensor.back", state: "on", attributes: { ...name, device_class: "door" }, last_changed },
    };
    const card = new TestCard();
    card.setConfig({ type: "custom:m3-openings-card", entities: Object.keys(states) });
    card.hass = { states, language: "en" } as unknown as HomeAssistant;
    const values = templateValues(card.render());
    // The bolt is out but the door stands open: that is not secure.
    expect(values).not.toContain("All secure");
    expect(values).toContain("Unlock: Back Door");
    expect(values).not.toContain("binary_sensor.back");
  });

  it("folds away the unreachable sensors beyond max_chips", async () => {
    vi.stubGlobal("window", new EventTarget());
    const { M3OpeningsCard } = await import("./m3-openings-card");
    class TestCard extends M3OpeningsCard {
      public render() {
        return super.render();
      }
    }
    const last_changed = "2026-11-19T00:00:00Z";
    const states = Object.fromEntries(["a", "b", "c"].map((name) => {
      const entity_id = `binary_sensor.${name}`;
      return [entity_id, { entity_id, state: "unavailable", attributes: {}, last_changed }];
    }));
    const card = new TestCard();
    card.setConfig({ type: "custom:m3-openings-card", entities: Object.keys(states), max_chips: 1 });
    card.hass = { states, language: "en" } as unknown as HomeAssistant;
    const values = templateValues(card.render());
    expect(values).toContain("binary_sensor.a");
    expect(values).not.toContain("binary_sensor.b");
    expect(values).toContain("2 unreachable");
  });

});
