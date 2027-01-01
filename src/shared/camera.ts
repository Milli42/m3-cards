import type { CameraConfig, CameraGroupConfig, CameraPtzConfig, HomeAssistant, M3CameraCardConfig } from "../types";
import { CAMERA_ASPECT, CAMERA_HOLD_MS, CAMERA_LOST_MS, CAMERA_STALL_MS } from "../const";
import { pressService } from "./unraid";

/** The moves a camera can make, in the names the WebRTC Camera card uses. */
export const PTZ_MOVES = ["left", "right", "up", "down"] as const;
export const PTZ_ZOOMS = ["zoom_in", "zoom_out"] as const;
export type PtzName = (typeof PTZ_MOVES)[number] | (typeof PTZ_ZOOMS)[number] | "home";

export interface CameraGroup {
  name: string;
  icon: string;
  cameras: CameraConfig[];
}

export interface ServiceCall {
  domain: string;
  service: string;
  data: Record<string, unknown>;
}

const asList = <T>(value: T | T[] | undefined): T[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

/** The name a camera goes by: its own, its entity's, or its stream's. */
export function cameraName(camera: CameraConfig, hass?: HomeAssistant): string {
  if (camera.name) return camera.name;
  const friendly = camera.entity ? hass?.states[camera.entity]?.attributes.friendly_name : undefined;
  if (typeof friendly === "string") return friendly;
  // A direct address can hold a password, so it never becomes a label.
  const stream = camera.url && !/[:/{]/.test(camera.url) ? camera.url : undefined;
  return (stream ?? camera.entity?.split(".")[1] ?? "").replace(/_/g, " ");
}

/**
 * The buttons of the card, each with the cameras it opens. A camera may be
 * written as its entity id alone, and one with nothing to show is left out.
 */
export function cameraGroups(config: M3CameraCardConfig | undefined, hass?: HomeAssistant): CameraGroup[] {
  return asList(config?.groups as CameraGroupConfig[] | undefined).flatMap((group) => {
    const cameras = asList(group?.cameras)
      .map((c): CameraConfig => (typeof c === "string" ? { entity: c } : (c ?? {})))
      .filter((c) => c.entity || c.url);
    if (!cameras.length) return [];
    return [
      {
        name: group.name || cameraName(cameras[0], hass),
        icon: group.icon || "mdi:cctv",
        cameras,
      },
    ];
  });
}

/** Home Assistant's own player, or the WebRTC Camera card. */
export type CameraPlayer = "ha" | "webrtc";

/** Options that mean the same with either player. */
const SHARED_KEYS = new Set(["entity", "name", "motion", "ptz", "shortcuts", "snapshot", "poster", "muted", "player"]);

/**
 * Who plays a camera. Home Assistant plays every camera entity without anything
 * to install. A stream address, and any option only the WebRTC Camera card
 * knows, needs that card.
 */
export function cameraPlayer(camera: CameraConfig): CameraPlayer {
  if (!camera.entity) return "webrtc";
  if (camera.player === "ha" || camera.player === "webrtc") return camera.player;
  return Object.keys(camera).every((key) => SHARED_KEYS.has(key)) ? "ha" : "webrtc";
}

/** Keys this card draws itself. Everything else goes to the WebRTC Camera card unchanged. */
const OWN_KEYS = new Set(["name", "motion", "ptz", "shortcuts", "snapshot", "title", "ui", "style", "type", "player"]);

/** What the WebRTC Camera card is given: the camera's options, with its own controls off. */
export function playerConfig(camera: CameraConfig, fit: "cover" | "contain" = "cover"): Record<string, unknown> {
  const passed = Object.fromEntries(Object.entries(camera).filter(([key]) => !OWN_KEYS.has(key)));
  return {
    // A browser only starts a video by itself when it is silent.
    muted: true,
    ...passed,
    type: "custom:webrtc-camera",
    ui: true,
    style: `.ui, .header { display: none !important; } ha-card { border: none; border-radius: 0; } video { object-fit: ${fit}; }${camera.style ? ` ${camera.style}` : ""}`,
  };
}

// ---- moving a camera -------------------------------------------------------------

type PtzValues = Record<string, unknown>;

function webrtcCall(ptz: CameraPtzConfig, path: string): ServiceCall | undefined {
  const values = ptz as PtzValues;
  const own = values[`service_${path}`];
  const service = own ?? (values[`data_${path}`] ? ptz.service : undefined);
  if (typeof service !== "string") return undefined;
  const [domain, name] = service.split(".");
  return domain && name
    ? {
        domain,
        service: name,
        data: (values[`data_${path}`] as Record<string, unknown>) ?? {},
      }
    : undefined;
}

function entityCall(entity: string | undefined): ServiceCall | undefined {
  const service = entity ? pressService(entity, true) : undefined;
  if (!service) return undefined;
  const [domain, name] = service.split(".");
  return { domain, service: name, data: { entity_id: entity } };
}

const entityOf = (ptz: CameraPtzConfig, name: string): string | undefined => {
  const value = (ptz as PtzValues)[name];
  return typeof value === "string" && value.includes(".") ? value : undefined;
};

/** What the Reolink integration calls the buttons of a camera. Others that name theirs alike work too. */
const PTZ_KEYS: Record<string, PtzName | "stop" | "zoom"> = {
  ptz_left: "left",
  ptz_right: "right",
  ptz_up: "up",
  ptz_down: "down",
  ptz_zoom_in: "zoom_in",
  ptz_zoom_out: "zoom_out",
  ptz_stop: "stop",
  guard_go_to: "home",
  zoom: "zoom",
};

interface RegistryEntry {
  device_id?: string;
  translation_key?: string;
}

// Looking through every entity is too much for each render, and the registry
// object is a new one whenever anything in it changes.
const found = new WeakMap<object, Map<string, CameraPtzConfig | undefined>>();

function devicePtz(entity: string, entities: Record<string, unknown>): CameraPtzConfig | undefined {
  const device = (entities[entity] as RegistryEntry | undefined)?.device_id;
  if (!device) return undefined;
  const ptz: Partial<Record<(typeof PTZ_KEYS)[string], string>> = {};
  for (const [id, raw] of Object.entries(entities)) {
    const entry = raw as RegistryEntry;
    if (entry?.device_id !== device) continue;
    const key = Object.keys(PTZ_KEYS).find((k) => entry.translation_key === k || (k !== "zoom" && id.endsWith(`_${k}`)));
    if (key && id.startsWith(key === "zoom" ? "number." : "button.")) ptz[PTZ_KEYS[key]] = id;
  }
  // A stop button alone moves nothing.
  return Object.keys(ptz).some((key) => key !== "stop") ? ptz : undefined;
}

/** The controls of a camera: those in the config, or else those on its device. */
export function cameraPtz(camera: CameraConfig, hass: HomeAssistant | undefined): CameraPtzConfig | undefined {
  if (camera.ptz === false) return undefined;
  if (camera.ptz && Object.keys(camera.ptz).length) return camera.ptz;
  const entities = hass?.entities;
  if (!camera.entity || !entities) return undefined;
  let known = found.get(entities);
  if (!known) found.set(entities, (known = new Map()));
  if (!known.has(camera.entity)) known.set(camera.entity, devicePtz(camera.entity, entities));
  return known.get(camera.entity);
}

/** The slider a zoom goes by where the camera has no zoom buttons. */
function zoomSlider(ptz: CameraPtzConfig, name: PtzName): string | undefined {
  const slider = entityOf(ptz, "zoom");
  return (name === "zoom_in" || name === "zoom_out") && !ptz[name] && slider?.startsWith("number.") ? slider : undefined;
}

/** One tap moves the slider by a tenth of its way. */
function zoomCall(slider: string, name: PtzName, hass: HomeAssistant | undefined): ServiceCall[] {
  const state = hass?.states[slider];
  const [now, min, max] = [state?.state, state?.attributes.min, state?.attributes.max].map((v) => parseFloat(String(v)));
  if (![now, min, max].every(Number.isFinite)) return [];
  const step = Math.max(1, Math.round((max - min) / 10)) * (name === "zoom_in" ? 1 : -1);
  return [
    {
      domain: "number",
      service: "set_value",
      data: {
        entity_id: slider,
        value: Math.min(max, Math.max(min, now + step)),
      },
    },
  ];
}

/** Whether the camera can make this move. */
export function canMove(ptz: CameraPtzConfig | undefined, name: PtzName): boolean {
  if (!ptz) return false;
  if (zoomSlider(ptz, name)) return true;
  return !!entityCall(entityOf(ptz, name)) || ["", "start_", "end_", "long_"].some((p) => !!webrtcCall(ptz, p + name));
}

/** What to send when a button of the pad goes down. */
export function pressCalls(ptz: CameraPtzConfig, name: PtzName, hass?: HomeAssistant): ServiceCall[] {
  const slider = zoomSlider(ptz, name);
  if (slider) return zoomCall(slider, name, hass);
  const entity = entityCall(entityOf(ptz, name));
  const call = entity ?? webrtcCall(ptz, `start_${name}`);
  return call ? [call] : [];
}

/**
 * What to send when it comes up again. An entity needs its stop button, if the
 * camera has one. The WebRTC Camera format sends `end_`, then `long_` after a
 * hold and the plain action after a tap, as that card does.
 */
export function releaseCalls(ptz: CameraPtzConfig, name: PtzName, heldMs: number): ServiceCall[] {
  if (zoomSlider(ptz, name)) return [];
  if (entityCall(entityOf(ptz, name))) {
    const stop = name === "home" ? undefined : entityCall(entityOf(ptz, "stop"));
    return stop ? [stop] : [];
  }
  const calls = [webrtcCall(ptz, `end_${name}`), webrtcCall(ptz, heldMs > CAMERA_HOLD_MS ? `long_${name}` : name)];
  return calls.filter((c): c is ServiceCall => !!c);
}

// ---- is the picture moving? ------------------------------------------------------

export type FeedStatus = "wait" | "live" | "lost";

export interface FeedHealth {
  /** What the last look at the video gave: its time, or the picture itself. */
  sign?: number | string;
  /** When a new picture last came, or when the wait for one began. */
  at: number;
  /** A picture has come since the camera was opened. */
  seen: boolean;
}

/**
 * Something that changes with every picture the player shows, or undefined
 * before the first. `frames` is what the card counted by itself. A live stream's
 * clock runs on while its picture is frozen, so the clock only decides where
 * the browser counts no pictures.
 */
export function videoSign(video: HTMLVideoElement | undefined, frames = 0): number | string | undefined {
  if (!video) return undefined;
  // In MJPEG mode the player puts each picture into the poster.
  if (video.poster?.startsWith("data:image/jpeg")) return video.poster;
  if (video.readyState < 2 || !(video.currentTime > 0)) return undefined;
  const decoded = video.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
  return decoded || frames ? `${decoded}/${frames}` : video.currentTime;
}

/**
 * Live only while new pictures arrive. The player retries by itself for as long
 * as it is on the page, so a lost feed can come back.
 */
export function feedHealth(before: FeedHealth, sign: number | string | undefined, now: number): { health: FeedHealth; status: FeedStatus } {
  const fresh = sign !== undefined && sign !== before.sign;
  const health = fresh ? { sign, at: now, seen: true } : before;
  const quiet = now - health.at;
  const status = health.seen && quiet < CAMERA_STALL_MS ? "live" : quiet < CAMERA_LOST_MS ? "wait" : "lost";
  return { health, status };
}

// ---- the rest --------------------------------------------------------------------

/** Whether any motion sensor of a camera is on. */
export function hasMotion(hass: HomeAssistant | undefined, camera: CameraConfig): boolean {
  return asList(camera.motion).some((id) => hass?.states[id]?.state === "on");
}

/** Every entity the card draws from. */
export function cameraEntities(config: M3CameraCardConfig | undefined): (string | undefined)[] {
  return cameraGroups(config).flatMap((g) => g.cameras.flatMap((c) => [...asList(c.motion), c.entity]));
}

/** "16:9", "4/3" or 1.5 as a CSS ratio. Anything else is 16:9. */
export function aspectRatio(value: string | number | undefined): string {
  const [w, h = 1] = String(value ?? "")
    .split(/[:/]/)
    .map(Number);
  const ratio = w / h;
  return ratio >= 0.4 && ratio <= 4 ? `${w} / ${h}` : CAMERA_ASPECT;
}
