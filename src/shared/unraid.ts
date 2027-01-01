import type { HomeAssistant, M3UnraidCardConfig } from "../types";
import {
  DEFAULT_UNRAID_CPU_HOT,
  DEFAULT_UNRAID_HDD_HOT,
  DEFAULT_UNRAID_NVME_HOT,
  UNRAID_COOL,
  UNRAID_CRITICAL_ABOVE_HOT,
} from "../const";
import { mixColors, parseColor, toHex, type Rgb } from "./contrast";

// What the Unraid card shows, read from the configured entities. No drawing
// here: that is shared/unraid-board.ts.

/** Heat from 0 (cool) to 1 (critical), and the color there. 0.7 is "hot". */
const TONE_STOPS: readonly (readonly [number, string])[] = [
  [0, "#4fccd9"],
  [0.34, "#51daa7"],
  [0.5, "#b1d864"],
  [0.6, "#e6cf3a"],
  [0.7, "#fea92f"],
  [0.84, "#fd7933"],
  [1, "#fc4f4b"],
];

const TONES: readonly (readonly [number, Rgb])[] = TONE_STOPS.map(([at, hex]) => [at, parseColor(hex)!] as const);

/** The share of the scale at which a part counts as hot. */
export const HOT = 0.7;

/** How hot a temperature in °C is for a part whose limit is `hot`. */
export function heatOf(celsius: number, hot: number): number {
  const heat =
    celsius < hot
      ? (HOT * (celsius - UNRAID_COOL)) / Math.max(1, hot - UNRAID_COOL)
      : HOT + ((1 - HOT) * (celsius - hot)) / UNRAID_CRITICAL_ABOVE_HOT;
  return Math.max(0, Math.min(1, heat));
}

/** Teal when cool, through green and amber, to red at the critical end. */
export function heatTone(heat: number): string {
  const next = TONES.findIndex(([at]) => at >= heat);
  if (next === 0) return toHex(TONES[0][1]);
  if (next < 0) return toHex(TONES[TONES.length - 1][1]);
  const [a, from] = TONES[next - 1];
  const [b, to] = TONES[next];
  return toHex(mixColors(to, from, (heat - a) / (b - a)));
}

const DECIMAL = ["b", "kb", "mb", "gb", "tb", "pb"];
const BINARY = ["b", "kib", "mib", "gib", "tib", "pib"];

/** A size in GB. A sensor without a unit is taken to report GB already. */
export function toGigabytes(value: number, unit: string | undefined): number {
  const u = (unit ?? "GB").trim().toLowerCase();
  const binary = BINARY.indexOf(u);
  if (binary > 0) return (value * 1024 ** binary) / 1e9;
  const decimal = DECIMAL.indexOf(u);
  return decimal < 0 ? value : (value * 1000 ** decimal) / 1e9;
}

/** "672 GB", "6.96 TB": the number with as many digits as it needs. */
export function sizeParts(gigabytes: number): { value: number; digits: number; unit: string } {
  if (gigabytes >= 999.5) return { value: gigabytes / 1000, digits: 2, unit: "TB" };
  return { value: gigabytes, digits: gigabytes >= 99.5 ? 0 : 1, unit: "GB" };
}

/** A number, and the unit some sensors write into the state itself ("51.6 °C"). */
const READING = /^\s*([-+]?\d+(?:\.\d+)?)\s*([°%a-z]*)\s*$/i;

/** A parity check is under way. Integrations word it differently. */
const RUNNING = /^(on|true|running|started|checking|syncing|active|in[ _-]?progress|resumed|resuming)\b/i;
const FAILED = /^(invalid|failed|failure|error)\b/i;

export interface Temperature {
  celsius: number;
  /** As the sensor reports it, so °F stays °F. */
  shown: number;
  heat: number;
}

export interface ServerDrive {
  temperature?: Temperature;
  /** In GB. */
  free?: number;
  /** In percent; known from a sensor, or from free space and size. */
  used?: number;
  /** What a tap opens. */
  entity?: string;
}

export interface ServerParity {
  temperature?: Temperature;
  running: boolean;
  failed: boolean;
  /** A status that only says "off". */
  idle: boolean;
  /** In percent, only while a check runs. */
  progress?: number;
  /** The status as the sensor words it; undefined when there is none to show. */
  status?: string;
  entity?: string;
}

export interface ServerReadings {
  cpu?: { usage?: number; temperature?: Temperature; entity?: string };
  ram?: { usage?: number; entity?: string };
  nvme: ServerDrive[];
  hdd?: ServerDrive;
  parity?: ServerParity;
  /** Something is configured, and none of it reports. */
  offline: boolean;
}

export function unraidEntities(config: M3UnraidCardConfig | undefined): string[] {
  if (!config) return [];
  return [
    config.cpu_usage,
    config.cpu_temperature,
    config.ram_usage,
    config.nvme_temperature,
    config.nvme_free,
    config.nvme_used,
    config.nvme_2_temperature,
    config.nvme_2_free,
    config.nvme_2_used,
    config.hdd_temperature,
    config.hdd_free,
    config.hdd_used,
    config.parity_temperature,
    config.parity_status,
    config.parity_progress,
  ].filter((id): id is string => !!id);
}

export function resolveServer(hass: HomeAssistant, config: M3UnraidCardConfig): ServerReadings {
  const live = (id?: string) => {
    const st = id ? hass.states[id] : undefined;
    return st && st.state !== "unavailable" && st.state !== "unknown" ? st : undefined;
  };
  const num = (id?: string): number | undefined => {
    const found = live(id)?.state.match(READING);
    return found ? Number(found[1]) : undefined;
  };
  const unit = (id?: string): string | undefined => {
    const st = live(id);
    return (st?.attributes.unit_of_measurement as string | undefined) || st?.state.match(READING)?.[2] || undefined;
  };
  const percent = (id?: string): number | undefined => {
    const n = num(id);
    return n === undefined ? undefined : Math.max(0, Math.min(100, n));
  };
  const temperature = (id: string | undefined, hot: number): Temperature | undefined => {
    const shown = num(id);
    if (shown === undefined) return undefined;
    const celsius = /f$/i.test(unit(id) ?? "") ? ((shown - 32) * 5) / 9 : shown;
    return { celsius, shown, heat: heatOf(celsius, hot) };
  };
  const drive = (temp?: string, free?: string, usedId?: string, size?: number, hot = 0): ServerDrive | undefined => {
    if (!temp && !free && !usedId) return undefined;
    const raw = num(free);
    const gb = raw === undefined ? undefined : toGigabytes(raw, unit(free));
    const used = percent(usedId) ?? (gb !== undefined && size ? Math.max(0, Math.min(100, (1 - gb / size) * 100)) : undefined);
    return { temperature: temperature(temp, hot), free: gb, used, entity: temp ?? free ?? usedId };
  };

  const nvmeHot = config.nvme_hot ?? DEFAULT_UNRAID_NVME_HOT;
  const hddHot = config.hdd_hot ?? DEFAULT_UNRAID_HDD_HOT;
  const hdd = drive(config.hdd_temperature, config.hdd_free, config.hdd_used, config.hdd_size, hddHot);

  let parity: ServerParity | undefined;
  if (config.parity_temperature || config.parity_status || config.parity_progress || config.parity_start) {
    const word = live(config.parity_status)?.state;
    const progress = percent(config.parity_progress);
    // Without a status, a progress between the ends is a check under way. With
    // one it decides: some integrations leave the last progress standing.
    const running = config.parity_status ? !!word && RUNNING.test(word) : progress !== undefined && progress > 0 && progress < 100;
    const switchLike = word === "on" || word === "off";
    parity = {
      temperature: temperature(config.parity_temperature, hddHot),
      running,
      failed: !!word && FAILED.test(word),
      idle: word === "off",
      progress: running ? progress : undefined,
      status: word && !switchLike ? word.charAt(0).toUpperCase() + word.slice(1).replace(/_/g, " ") : undefined,
      entity: config.parity_status ?? config.parity_temperature ?? config.parity_progress,
    };
  }

  const ids = unraidEntities(config);
  return {
    cpu:
      config.cpu_usage || config.cpu_temperature
        ? {
            usage: percent(config.cpu_usage),
            temperature: temperature(config.cpu_temperature, config.cpu_hot ?? DEFAULT_UNRAID_CPU_HOT),
            entity: config.cpu_usage ?? config.cpu_temperature,
          }
        : undefined,
    ram: config.ram_usage ? { usage: percent(config.ram_usage), entity: config.ram_usage } : undefined,
    nvme: [
      drive(config.nvme_temperature, config.nvme_free, config.nvme_used, config.nvme_size, nvmeHot),
      drive(config.nvme_2_temperature, config.nvme_2_free, config.nvme_2_used, config.nvme_2_size, nvmeHot),
    ].filter((d): d is ServerDrive => !!d),
    hdd: hdd && { ...hdd, entity: config.hdd_free ?? hdd.entity },
    parity,
    offline: ids.length > 0 && ids.every((id) => !live(id)),
  };
}

/** The service behind a start or stop entity, or undefined when it has none. */
export function pressService(entityId: string, on: boolean): string | undefined {
  const domain = entityId.split(".")[0];
  if (domain === "button" || domain === "input_button") return `${domain}.press`;
  if (domain === "script" || domain === "scene") return `${domain}.turn_on`;
  if (domain === "switch" || domain === "input_boolean") return `${domain}.turn_${on ? "on" : "off"}`;
  return undefined;
}
