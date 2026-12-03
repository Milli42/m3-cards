import { nothing, type TemplateResult } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HomeAssistant, M3LeakCardConfig } from "./types";

const sink = "binary_sensor.sink_leak";
const laundry = "binary_sensor.laundry_leak";
const config: M3LeakCardConfig = {
  type: "custom:m3-leak-card",
  auto_discover: false,
  animation: "off",
  sensors: [{ entity: sink }, { entity: laundry }],
};

async function setup(options: Partial<typeof config> = {}) {
  vi.stubGlobal("window", new EventTarget());
  const { M3LeakCard } = await import("./m3-leak-card");
  class TestCard extends M3LeakCard {
    public snapshot() { return super.render(); }
  }
  const card = new TestCard();
  card.setConfig({ ...config, ...options });
  const feed = (state?: string, hoursAgo = 0) => {
    const sensor = (entity_id: string, state: string, age: number) => {
      const stamp = new Date(Date.now() - age * 3_600_000).toISOString();
      return { entity_id, state, attributes: {}, last_changed: stamp, last_reported: stamp };
    };
    card.hass = {
      language: "en",
      states: {
        [sink]: sensor(sink, "off", 0),
        ...(state === undefined ? {} : { [laundry]: sensor(laundry, state, hoursAgo) }),
      },
    } as unknown as HomeAssistant;
    return card.snapshot();
  };
  return { card, feed };
}

describe("Leak card visibility", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the dry summary by default", async () => {
    const { card, feed } = await setup();
    expect(feed("off")).not.toBe(nothing);
    expect(card.hasAttribute("hidden")).toBe(false);
  });

  it("hides when all sensors are healthy, then follows leak and recovery updates", async () => {
    const { card, feed } = await setup({ hide_when_ok: true });
    const visibility = vi.fn();
    card.addEventListener("card-visibility-changed", visibility);
    expect(feed("off")).toBe(nothing);
    expect(card.hasAttribute("hidden")).toBe(true);
    expect(card.connectedWhileHidden).toBe(true);
    expect(feed("off")).toBe(nothing);
    expect(feed("on")).not.toBe(nothing);
    expect(card.hasAttribute("hidden")).toBe(false);
    expect(feed("off")).toBe(nothing);
    expect(visibility.mock.calls.map(([event]) => event.detail.value)).toEqual([false, true, false]);
  });

  it.each([
    ["unavailable", "unavailable", 0],
    ["unknown", "unknown", 0],
    ["missing", undefined, 0],
    ["stale", "off", 25],
  ] as const)("reveals a hidden card when a sensor is %s", async (_label, state, age) => {
    const { card, feed } = await setup({ hide_when_ok: true });
    expect(feed("off")).toBe(nothing);
    expect(feed(state, age)).not.toBe(nothing);
    expect(card.hasAttribute("hidden")).toBe(false);
  });

  it("does not hide when there are no sensors to monitor", async () => {
    const { card, feed } = await setup({ hide_when_ok: true, sensors: [] });
    expect(feed("off")).not.toBe(nothing);
    expect(card.hasAttribute("hidden")).toBe(false);
  });

  it("shows a dry card in edit preview", async () => {
    const { card, feed } = await setup({ hide_when_ok: true });
    expect(feed("off")).toBe(nothing);
    card.preview = true;
    expect(feed("off")).not.toBe(nothing);
    expect(card.hasAttribute("hidden")).toBe(false);
  });

  it("reveals a dry card when hiding is turned off", async () => {
    const { card, feed } = await setup({ hide_when_ok: true });
    expect(feed("off")).toBe(nothing);
    card.setConfig(config);
    expect(feed("off")).not.toBe(nothing);
    expect(card.hasAttribute("hidden")).toBe(false);
  });

  it("offers an opt-in Display toggle that saves without losing sensor settings", async () => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    const { M3LeakCardEditor } = await import("./m3-leak-card-editor");
    class TestEditor extends M3LeakCardEditor {
      public snapshot() { return super.render() as TemplateResult; }
    }
    const editor = new TestEditor();
    editor.hass = { language: "en" } as HomeAssistant;
    editor.setConfig(config);
    const { values } = editor.snapshot();
    const schemaIndex = values.findIndex((value) => Array.isArray(value) && value.some((field) => field.name === "show_only_wet"));
    expect(values[schemaIndex]).toContainEqual({ name: "hide_when_ok", selector: { boolean: {} } });
    expect(values[schemaIndex - 1]).toMatchObject({ hide_when_ok: false });
    const emit = vi.fn();
    editor.addEventListener("config-changed", emit);
    const onChange = values[schemaIndex + 3];
    if (typeof onChange !== "function") throw new Error("Display form is missing its value-changed handler");
    onChange.call(editor, new CustomEvent("value-changed", { detail: { value: { hide_when_ok: true } } }));
    expect(emit.mock.calls[0][0].detail.config).toMatchObject({ ...config, hide_when_ok: true });
  });
});
