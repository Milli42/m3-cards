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
    return [{ name: group.name || cameraName(cameras[0], hass), icon: group.icon || "mdi:cctv", cameras }];
  });
}

/** Keys this card draws itself. Everything else goes to the player unchanged. */
const OWN_KEYS = new Set(["name", "motion", "ptz", "shortcuts", "snapshot", "title", "ui", "style", "type"]);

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
  return domain && name ? { domain, service: name, data: (values[`data_${path}`] as Record<string, unknown>) ?? {} } : undefined;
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

/** Whether the camera can make this move. */
export function canMove(ptz: CameraPtzConfig | undefined, name: PtzName): boolean {
  if (!ptz) return false;
  return !!entityCall(entityOf(ptz, name)) || ["", "start_", "end_", "long_"].some((p) => !!webrtcCall(ptz, p + name));
}

/** What to send when a button of the pad goes down. */
export function pressCalls(ptz: CameraPtzConfig, name: PtzName): ServiceCall[] {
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
  const [w, h = 1] = String(value ?? "").split(/[:/]/).map(Number);
  const ratio = w / h;
  return ratio >= 0.4 && ratio <= 4 ? `${w} / ${h}` : CAMERA_ASPECT;
}
