import { afterEach, describe, expect, it, vi } from "vitest";
import type { HomeAssistant, M3UnraidCardConfig } from "./types";

function templateValues(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(templateValues);
  if (value && typeof value === "object" && "values" in value) return templateValues(value.values);
  return [value];
}

const CONFIG: M3UnraidCardConfig = {
  type: "custom:m3-unraid-card",
  cpu_usage: "sensor.cpu",
  cpu_temperature: "sensor.cpu_temp",
  parity_temperature: "sensor.parity_temp",
  parity_status: "sensor.status",
  parity_progress: "sensor.progress",
  parity_start: "button.start",
  parity_stop: "button.stop",
};
const STATES = { "sensor.cpu": "14.65", "sensor.cpu_temp": "51.63", "sensor.parity_temp": "35", "sensor.status": "Cancelled", "sensor.progress": "0" };

/** What the card puts into its template for a config and some states. */
async function rendered(config: Partial<M3UnraidCardConfig> = {}, states: Record<string, string> = {}): Promise<unknown[]> {
  vi.stubGlobal("window", new EventTarget());
  const { M3UnraidCard } = await import("./m3-unraid-card");
  class TestCard extends M3UnraidCard {
    public render() {
      return super.render();
    }
  }
  if (!customElements.get("test-unraid-card")) customElements.define("test-unraid-card", TestCard);
  const card = new (customElements.get("test-unraid-card") as typeof TestCard)();
  card.setConfig({ ...CONFIG, ...config });
  card.hass = {
    language: "en",
    states: Object.fromEntries(Object.entries({ ...STATES, ...states }).map(([id, state]) => [id, { entity_id: id, state, attributes: {} }])),
  } as unknown as HomeAssistant;
  return templateValues(card.render());
}

describe("Unraid card", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("rounds the readings and words the parity status", async () => {
    const values = await rendered();
    for (const text of ["15%", "52°", "35°", "Cancelled", "Parity check cancelled", "Start check"]) expect(values).toContain(text);
  });

  it("offers Stop and the progress while a check runs", async () => {
    const values = await rendered({}, { "sensor.status": "running", "sensor.progress": "64.2" });
    for (const text of ["Checking parity, 64%", "64%", "Stop check"]) expect(values).toContain(text);
    expect(values).not.toContain("Start check");
  });

  it("names a hot part before anything else", async () => {
    const values = await rendered({}, { "sensor.cpu_temp": "82", "sensor.status": "running" });
    expect(values).toContain("CPU is hot, 82°");
    expect(await rendered({ cpu_hot: 90 }, { "sensor.cpu_temp": "82" })).not.toContain("CPU is hot, 82°");
  });

  it("has no button without an action for it, or without a signal", async () => {
    expect(await rendered({ parity_start: undefined })).not.toContain("Start check");
    expect(await rendered({ parity_stop: undefined }, { "sensor.status": "running" })).not.toContain("Stop check");
    expect(await rendered({ parity_start: "switch.check", parity_stop: undefined }, { "sensor.status": "running" })).toContain("Stop check");
    const gone = await rendered({}, Object.fromEntries(Object.keys(STATES).map((id) => [id, "unavailable"])));
    expect(gone).toContain("No signal");
    expect(gone).not.toContain("Start check");
  });
});
