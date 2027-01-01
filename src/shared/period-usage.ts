import type { HassEntity, HomeAssistant, M3TopConsumersCardConfig, TopConsumerPowerEntityConfig } from "../types";
import { consumerTotals, type ConsumerTotals } from "./live-consumers";

// What the Today and Month tabs of the Top Consumers card show. Everything is
// read from sensors that already count per day or per month, never summed from
// Recorder: a month here is whatever the sensors count, such as the billing
// month of an energy monitor, and only sensors that share it add up.

export type UsagePeriod = "today" | "month";
export const USAGE_PERIODS: readonly UsagePeriod[] = ["today", "month"];

// SI prefixes are case-sensitive: mWh and MWh are different units.
const ENERGY_FACTORS = new Map([["Wh", 1], ["kWh", 1000], ["MWh", 1_000_000], ["GWh", 1_000_000_000]]);

/** An amount as it is, e.g. money. Undefined while there is no reading. */
export function readNumber(state: HassEntity | undefined): number | undefined {
  const text = state?.state.trim();
  if (!text) return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

/** Energy in Wh. A sensor without a unit is taken to count kWh. */
export function readWattHours(state: HassEntity | undefined): number | undefined {
  const factor = ENERGY_FACTORS.get(String(state?.attributes.unit_of_measurement ?? "kWh").trim());
  const value = readNumber(state);
  return factor === undefined || value === undefined || value < 0 ? undefined : value * factor;
}

const PERIOD_WORDS: Record<UsagePeriod, RegExp> = {
  today: /\b(today|daily|day|1d|heute|täglich|tag)\b/,
  month: /\b(this month|monthly|month|1mon|monat|monatlich)\b/,
};
const OTHER_PERIOD = /\b(yesterday|last|previous|gestern|letzter|letzten|vorheriger)\b/;
const POWER_WORDS = /\s+(power|leistung)\b.*$/;

// The registry is walked once per snapshot, not once per device and render.
const sensorsByDevice = new WeakMap<object, Map<string, string[]>>();

function deviceSensors(hass: HomeAssistant, entityId: string): string[] {
  const entities = hass.entities as Record<string, { device_id?: string | null }> | undefined;
  const device = entities?.[entityId]?.device_id;
  if (!entities || !device) return [];
  let byDevice = sensorsByDevice.get(entities);
  if (!byDevice) {
    byDevice = new Map();
    for (const [id, entry] of Object.entries(entities)) {
      if (!entry.device_id || !id.startsWith("sensor.")) continue;
      const list = byDevice.get(entry.device_id);
      if (list) list.push(id);
      else byDevice.set(entry.device_id, [id]);
    }
    sensorsByDevice.set(entities, byDevice);
  }
  return byDevice.get(device) ?? [];
}

const nameOf = (hass: HomeAssistant, id: string) => String(hass.states[id]?.attributes.friendly_name ?? "").toLowerCase();

/**
 * The energy sensor that belongs to a power sensor: on the same device, and
 * named for the period, as energy monitors such as the Emporia Vue do it
 * ("Dryer Energy Today" beside "Dryer Power Minute Average"). Where a device
 * measures several circuits the names have to begin alike too. Nothing is
 * guessed while more than one sensor fits.
 */
export function findEnergySensor(hass: HomeAssistant, powerEntity: string, period: UsagePeriod): string | undefined {
  const fits = deviceSensors(hass, powerEntity).filter((id) => {
    const state = hass.states[id];
    if (!state || !ENERGY_FACTORS.has(String(state.attributes.unit_of_measurement ?? "").trim())) return false;
    const text = `${nameOf(hass, id)} ${id.slice("sensor.".length).replace(/_/g, " ")}`;
    return PERIOD_WORDS[period].test(text) && !OTHER_PERIOD.test(text);
  });
  if (fits.length <= 1) return fits[0];
  const circuit = nameOf(hass, powerEntity).replace(POWER_WORDS, "");
  const named = circuit ? fits.filter((id) => nameOf(hass, id).startsWith(`${circuit} `)) : [];
  return named.length === 1 ? named[0] : undefined;
}

export function energySensor(hass: HomeAssistant, entry: TopConsumerPowerEntityConfig, period: UsagePeriod): string | undefined {
  return entry[`${period}_energy`] || findEnergySensor(hass, entry.entity, period);
}

/** The tabs the config has a whole-home sensor for. */
export function usagePeriods(config: M3TopConsumersCardConfig): UsagePeriod[] {
  return USAGE_PERIODS.filter((period) => config[`${period}_cost`] || config[`${period}_energy`]);
}

export interface PeriodUsage {
  /** In Wh, under the ids of the power sensors. */
  readings: ConsumerTotals;
  /** The energy sensor behind each device. */
  sensors: Map<string, string>;
  /** The whole home's cost, as its sensor has it. */
  cost?: number;
  /** Price per kWh, from the whole home's cost and energy. */
  price?: number;
}

export function periodUsage(hass: HomeAssistant, config: M3TopConsumersCardConfig, period: UsagePeriod): PeriodUsage {
  const totalEntity = config[`${period}_energy`];
  const sensors = new Map<string, string>();
  for (const entry of config.power_entities ?? []) {
    if (entry.entity === config.power_entity || sensors.has(entry.entity)) continue;
    const id = energySensor(hass, entry, period);
    if (id && id !== totalEntity) sensors.set(entry.entity, id);
  }
  const total = totalEntity ? readWattHours(hass.states[totalEntity]) : undefined;
  const costEntity = config[`${period}_cost`];
  const cost = costEntity ? readNumber(hass.states[costEntity]) : undefined;
  return {
    readings: consumerTotals([...sensors].map(([id, sensor]) => [id, readWattHours(hass.states[sensor])] as const), total),
    sensors,
    cost,
    price: cost !== undefined && cost > 0 && total ? cost / (total / 1000) : undefined,
  };
}

const SYMBOL_CODES: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP" };
// "kWh" has three letters too, so a code has to be written as one.
const currencyCode = (text: unknown): string | undefined => {
  const value = typeof text === "string" ? text.trim() : "";
  return SYMBOL_CODES[value] ?? (/^[A-Z]{3}$/.test(value) ? value : undefined);
};

/** The configured currency, else the one of the cost sensors, else Home Assistant's own. */
export function usageCurrency(hass: HomeAssistant, config: M3TopConsumersCardConfig): string | undefined {
  const units = [config.today_cost, config.month_cost].map((id) => id && hass.states[id]?.attributes.unit_of_measurement);
  return [config.currency?.toUpperCase(), ...units, hass.config?.currency].map(currencyCode).find((code) => code !== undefined);
}
