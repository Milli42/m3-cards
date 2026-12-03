import type { TemplateResult } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import type { HomeAssistant, M3ClimateCardMiniConfig } from "./types";

afterEach(() => vi.unstubAllGlobals());

const entity = "climate.test";

async function setupModeCard(
  config: Partial<M3ClimateCardMiniConfig>,
  mode = "off",
  modes = ["off", "heat", "cool", "heat_cool"],
  callService = vi.fn().mockResolvedValue(undefined),
  storage?: Pick<Storage, "getItem" | "setItem">,
) {
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: storage }));
  const { M3ClimateCardMini } = await import("./m3-climate-card-mini");
  class TestClimateMini extends M3ClimateCardMini {
    public render() { return super.render() as TemplateResult; }
    public observe() { super.willUpdate(new Map()); }
  }
  const card = new TestClimateMini();
  const entityId = config.entity ?? entity;
  card.setConfig({ type: "custom:m3-climate-card-mini", entity, ...config });
  card.hass = {
    states: { [entityId]: { entity_id: entityId, state: mode, attributes: {
      hvac_modes: modes, supported_features: 3, temperature: 74,
      target_temp_step: 1, min_temp: 45, max_temp: 92,
    } } },
    config: { unit_system: { temperature: "°F" } },
    callService,
  } as unknown as HomeAssistant;
  const template = card.render();
  const power = template.values[template.strings.findIndex((part) =>
    part.includes('aria-label="mdi:power"') && part.trimEnd().endsWith("@click="),
  )] as () => Promise<void>;
  const chooseMode = (value: string) => {
    const picker = template.values.find((part): part is TemplateResult =>
      Boolean((part as TemplateResult | undefined)?.strings?.some((s) => s.includes('class="mode-select"'))),
    );
    if (!picker) throw new Error("Missing HVAC mode selector");
    const change = picker.values[picker.strings.findIndex((part) => part.trimEnd().endsWith("@change="))];
    if (typeof change !== "function") throw new Error("Missing HVAC change handler");
    return change({ currentTarget: { value } });
  };
  const setMode = (state: string) => {
    const hass = card.hass;
    if (!hass) throw new Error("Missing test Home Assistant state");
    card.hass = { ...hass, states: { [entityId]: { ...hass.states[entityId], state } } };
  };
  return { power, callService, chooseMode, setMode, observe: () => card.observe() };
}

it("powers on directly in the configured Heat mode", async () => {
  const { power, callService } = await setupModeCard({ power_on_mode: "heat" });
  await power();
  expect(callService.mock.calls).toEqual([
    ["climate", "set_hvac_mode", { entity_id: entity, hvac_mode: "heat" }],
  ]);
});

it("restores the previous mode on the same card when browser storage is unavailable", async () => {
  const { power, callService, setMode } = await setupModeCard({ heat_temperature: 67 }, "heat");
  await power();
  setMode("off");
  await power();
  expect(callService.mock.calls).toEqual([
    ["homeassistant", "toggle", { entity_id: entity }],
    ["climate", "set_hvac_mode", { entity_id: entity, hvac_mode: "heat" }],
    ["climate", "set_temperature", { entity_id: entity, temperature: 67 }],
  ]);
});

it.each(["auto", "heat_cool"])("restores the exact last reported mode (%s) on a newly loaded card", async (mode) => {
  const values = new Map<string, string>();
  const storage = { setItem: (key: string, value: string) => values.set(key, value), getItem: (key: string) => values.get(key) ?? null };
  const modes = ["off", "auto", "heat_cool"];
  const first = await setupModeCard({ power_on_mode: "last" }, mode, modes, undefined, storage);
  first.observe();
  first.setMode("unavailable");
  first.observe();
  first.setMode("off");
  first.observe();
  const reloaded = await setupModeCard({ power_on_mode: "last" }, "off", modes, undefined, storage);
  await reloaded.power();
  expect(reloaded.callService.mock.calls).toEqual([["climate", "set_hvac_mode", { entity_id: entity, hvac_mode: mode }]]);
});

it.each([null, "off", "unknown", "unavailable", "cool"])("falls back to normal power-on for an unusable saved mode (%s)", async (saved) => {
  const storage = { getItem: () => saved, setItem: vi.fn() };
  const { power, callService } = await setupModeCard({ power_on_mode: "last" }, "off", ["off", "heat"], undefined, storage);
  await power();
  expect(callService.mock.calls).toEqual([["homeassistant", "toggle", { entity_id: entity }]]);
});

it("waits for Heat to be set before applying the startup temperature", async () => {
  let complete!: () => void;
  const callService = vi.fn().mockResolvedValue(undefined)
    .mockImplementationOnce(() => new Promise<void>((resolve) => { complete = resolve; }));
  const { power } = await setupModeCard({ power_on_mode: "heat", heat_temperature: 67 }, "off", undefined, callService);
  const turningOn = power();
  expect(callService.mock.calls).toEqual([
    ["climate", "set_hvac_mode", { entity_id: entity, hvac_mode: "heat" }],
  ]);
  complete();
  await turningOn;
  expect(callService.mock.calls[1]).toEqual(["climate", "set_temperature", { entity_id: entity, temperature: 67 }]);
});

it.each([["heat", 67], ["cool", 76]] as const)("applies the %s setpoint on a manual mode change", async (mode, temperature) => {
  const { chooseMode, callService } = await setupModeCard({ heat_temperature: 67, cool_temperature: 76 }, "heat_cool");
  await chooseMode(mode);
  expect(callService.mock.calls).toEqual([
    ["climate", "set_hvac_mode", { entity_id: entity, hvac_mode: mode }],
    ["climate", "set_temperature", { entity_id: entity, temperature }],
  ]);
});

it("maps Auto to Ecobee's heat_cool mode and sets both bounds", async () => {
  const { power, callService } = await setupModeCard({
    power_on_mode: "auto", auto_heat_temperature: 66, auto_cool_temperature: 77,
  });
  await power();
  expect(callService.mock.calls).toEqual([
    ["climate", "set_hvac_mode", { entity_id: entity, hvac_mode: "heat_cool" }],
    ["climate", "set_temperature", { entity_id: entity, target_temp_low: 66, target_temp_high: 77 }],
  ]);
});

it.each([
  ["off", {}],
  ["heat", { power_on_mode: "heat", heat_temperature: 67 }],
  ["off", { power_on_mode: "cool" }],
] as const)("keeps normal power behavior in %s with settings %j", async (state, config) => {
  const { power, callService } = await setupModeCard(config, state, ["off", "heat"]);
  await power();
  expect(callService.mock.calls).toEqual([["homeassistant", "toggle", { entity_id: entity }]]);
});

it("uses native auto without sending a heat/cool range on single-mode Auto systems", async () => {
  const { power, callService } = await setupModeCard({
    power_on_mode: "auto", auto_heat_temperature: 66, auto_cool_temperature: 77,
  }, "off", ["off", "auto"]);
  await power();
  expect(callService.mock.calls).toEqual([["climate", "set_hvac_mode", { entity_id: entity, hvac_mode: "auto" }]]);
});

it.each([undefined, NaN, 65, 100])("does not send a missing or invalid upper Auto bound (%s)", async (upper) => {
  const { power, callService } = await setupModeCard({
    power_on_mode: "auto", auto_heat_temperature: 66, auto_cool_temperature: upper,
  });
  await power();
  expect(callService.mock.calls).toEqual([["climate", "set_hvac_mode", { entity_id: entity, hvac_mode: "heat_cool" }]]);
});

it("does not send the temperature after a failed mode change", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const callService = vi.fn().mockRejectedValueOnce(new Error("Service failed"));
    const { power } = await setupModeCard({ power_on_mode: "heat", heat_temperature: 67 }, "off", undefined, callService);
    await power();
    expect(callService.mock.calls).toEqual([["climate", "set_hvac_mode", { entity_id: entity, hvac_mode: "heat" }]]);
    expect(warn).toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});

it.each([
  [1, 71, 73],
  [undefined, 71.5, 72.5],
  [0, 71.5, 72.5],
])("sends heat setpoints with temperature_step %s", async (override, lower, higher) => {
  vi.stubGlobal("window", new EventTarget());
  const { M3ClimateCardMini } = await import("./m3-climate-card-mini");
  class TestClimateMini extends M3ClimateCardMini {
    public render() {
      return super.render();
    }
  }
  const card = new TestClimateMini();
  const entity = "climate.test";
  const callService = vi.fn();
  const config = { type: "custom:m3-climate-card-mini", entity, temperature_step: override };
  card.setConfig(config);
  card.hass = {
    states: { [entity]: { entity_id: entity, state: "heat", attributes: {
      temperature: 72, target_temp_step: 0.5, min_temp: 45, max_temp: 92,
    } } },
    config: { unit_system: { temperature: "°F" } },
    callService,
  } as unknown as HomeAssistant;

  const stepper = (card.render() as TemplateResult).values.find(
    (value): value is TemplateResult =>
      typeof value === "object" && value !== null && "strings" in value &&
      (value as TemplateResult).strings[0].includes('class="stepper-row"'),
  );
  if (!stepper) throw new Error("Missing temperature stepper");
  for (const name of ["minus", "plus"]) {
    const index = stepper.strings.findIndex((fragment, i, strings) =>
      fragment.trimEnd().endsWith("@click=") && strings[i - 1]?.includes(`class="stepper-btn ${name}"`),
    );
    const click = stepper.values[index];
    if (typeof click !== "function") throw new Error(`Missing ${name} handler`);
    click();
  }
  expect(callService.mock.calls).toEqual([
    ["climate", "set_temperature", { entity_id: entity, temperature: lower }],
    ["climate", "set_temperature", { entity_id: entity, temperature: higher }],
  ]);
});
