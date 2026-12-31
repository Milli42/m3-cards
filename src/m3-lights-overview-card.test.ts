import { afterEach, describe, expect, it, vi } from "vitest";
import type { HomeAssistant } from "./types";
import { LIGHTS_OVERVIEW_COLOR_OFF, LIGHTS_OVERVIEW_FAN_COLOR } from "./const";
import { resolveThemeColor } from "./shared/color-config";

function tileColors(value: unknown): string[] {
  if (typeof value === "string" && value.startsWith("--tile-color:")) {
    return [value.split(";")[0]];
  }
  if (Array.isArray(value)) return value.flatMap(tileColors);
  if (value && typeof value === "object" && "values" in value) return tileColors(repeated(value.values));
  return [];
}

/** What a `repeat()` directive would render, for a card that is never attached. */
function repeated(values: unknown): unknown {
  return Array.isArray(values) && values.length === 3 && Array.isArray(values[0]) && typeof values[2] === "function"
    ? values[0].map(values[2] as (item: unknown) => unknown)
    : values;
}

describe("Lights Overview fan color", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [undefined, LIGHTS_OVERVIEW_FAN_COLOR],
    ["primary", resolveThemeColor("primary")],
    ["#7F33CA", "#7F33CA"],
  ])("uses fan_color %s independently of the light color", async (fanColor, expected) => {
    vi.stubGlobal("window", new EventTarget());
    const { M3LightsOverviewCard } = await import("./m3-lights-overview-card");
    class TestCard extends M3LightsOverviewCard {
      public render() {
        return super.render();
      }
    }
    const card = new TestCard();
    card.setConfig({
      type: "custom:m3-lights-overview-card",
      rooms: [{ name: "Office", entities: ["light.office"] }],
      on_color: "#FFAA00",
      fan_color: fanColor,
    });
    card.hass = {
      states: {
        "light.office": { entity_id: "light.office", state: "on", attributes: {} },
        "fan.office": { entity_id: "fan.office", state: "on", attributes: {} },
      },
    } as unknown as HomeAssistant;
    expect(tileColors(card.render())).toEqual([
      `--tile-color: ${expected}`,
      "--tile-color: #FFAA00",
    ]);
  });
});

describe("Lights Overview fan speed slider", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["on", "#7F33CA", "#333333", undefined],
    ["on", undefined, undefined, undefined],
    ["off", "#7F33CA", "#333333", 35],
    ["off", undefined, undefined, undefined],
  ])("colors the slider for fan state %s with fan_color %s and off_color %s", async (state, fanColor, offColor, tileTintOpacity) => {
    vi.stubGlobal("window", new EventTarget());
    const { M3LightsOverviewCard } = await import("./m3-lights-overview-card");
    class TestCard extends M3LightsOverviewCard {
      public render() {
        return super.render();
      }
    }
    const card = new TestCard();
    card.setConfig({
      type: "custom:m3-lights-overview-card",
      rooms: [{ name: "Fans", entities: ["fan.office"] }],
      view: "entities",
      show_fans: false,
      show_brightness_slider: true,
      on_color: "#FFAA00",
      off_color: offColor,
      fan_color: fanColor,
      tile_tint_opacity: tileTintOpacity,
    });
    Reflect.set(card, "_fanPopup", true);
    card.hass = {
      states: {
        "fan.office": { entity_id: "fan.office", state, attributes: { percentage: 45 } },
      },
    } as unknown as HomeAssistant;

    const findStyle = (value: unknown, prefix: string): string | undefined => {
      if (typeof value === "string" && value.startsWith(prefix)) return value;
      if (Array.isArray(value)) return value.map((item) => findStyle(item, prefix)).find(Boolean);
      if (value && typeof value === "object" && "values" in value) {
        return findStyle(repeated(value.values), prefix);
      }
    };
    const rendered = card.render();
    const sliderStyle = findStyle(rendered, "--slider-color:");
    if (state === "on") {
      expect(sliderStyle).toBe(
        `--slider-color: ${fanColor ?? LIGHTS_OVERVIEW_FAN_COLOR}; --slider-track-color: color-mix(in srgb, var(--slider-color) 20%, transparent); --brightness: 45%;`,
      );
    } else {
      const tileStyle = findStyle(rendered, `--tile-color: ${offColor ?? LIGHTS_OVERVIEW_COLOR_OFF};`);
      expect(tileStyle).toBeDefined();
      const tint = tileStyle?.split("; background: ")[1]?.slice(0, -1);
      expect(tint).toBeTruthy();
      expect(sliderStyle).toBe(`--slider-color: ${tint}; --slider-track-color: ${tint}; --brightness: 0%;`);
    }
  });
});

describe("Lights Overview level drag", () => {
  afterEach(() => vi.unstubAllGlobals());

  const light = (id: string, state: string, brightness?: number, modes = ["brightness"]) =>
    ({ entity_id: id, state, attributes: { brightness, supported_color_modes: modes } });

  async function setup(states: ReturnType<typeof light>[], room: object = {}) {
    vi.stubGlobal("window", new EventTarget());
    const { M3LightsOverviewCard } = await import("./m3-lights-overview-card");
    const card = new M3LightsOverviewCard();
    card.setConfig({
      type: "custom:m3-lights-overview-card",
      rooms: [{ name: "Office", entities: states.map((entity) => entity.entity_id), ...room }],
    });
    const callService = vi.fn();
    card.hass = {
      states: Object.fromEntries(states.map((entity) => [entity.entity_id, entity])), callService,
    } as unknown as HomeAssistant;
    const inner = card as unknown as {
      _buildTiles(): unknown[];
      _dimTargets(tile: unknown): string[];
      _tileLevel(tile: unknown): { level: number; dimmable: boolean };
      _dim(targets: string[], level: number, released: boolean): void;
    };
    return { inner, tile: inner._buildTiles()[0], callService };
  }

  it("dims only what is already on", async () => {
    const { inner, tile } = await setup([
      light("light.a", "on", 128), light("light.b", "off"), light("light.plug", "on", undefined, ["onoff"]),
    ]);
    expect(inner._dimTargets(tile)).toEqual(["light.a"]);
    // The plug has no brightness, so it does not pull the average up.
    expect(inner._tileLevel(tile)).toEqual({ level: 50, dimmable: true });
  });

  it("brings up a dark room with the lights a tap would turn on", async () => {
    const states = [light("light.a", "off"), light("light.b", "off"), light("light.c", "unavailable")];
    const all = await setup(states);
    expect(all.inner._dimTargets(all.tile)).toEqual(["light.a", "light.b"]);
    const some = await setup(states, { toggle_on_entities: ["light.b"] });
    expect(some.inner._dimTargets(some.tile)).toEqual(["light.b"]);
  });

  it("leaves lights excluded from the room toggle alone", async () => {
    const { inner, tile } = await setup([light("light.a", "on", 128), light("light.b", "on", 128)], {
      exclude_toggle_entities: ["light.b"],
    });
    expect(inner._dimTargets(tile)).toEqual(["light.a"]);
  });

  it("turns off at zero only once released", async () => {
    const { inner, callService } = await setup([light("light.a", "on", 128)]);
    inner._dim(["light.a"], 0, false);
    expect(callService).toHaveBeenLastCalledWith("light", "turn_on", { brightness_pct: 1 }, { entity_id: ["light.a"] });
    inner._dim(["light.a"], 0, true);
    expect(callService).toHaveBeenLastCalledWith("light", "turn_off", {}, { entity_id: ["light.a"] });
  });
});
