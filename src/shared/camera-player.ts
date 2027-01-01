import type { CameraConfig, HomeAssistant } from "../types";
import { CAMERA_PLAYER_MS } from "../const";
import { playerConfig, type CameraPlayer } from "./camera";
import { ensureHaCardDefined } from "./card-helpers";

/** The element that shows one camera: Home Assistant's own player, or the WebRTC Camera card. */
export interface PlayerElement extends HTMLElement {
  hass?: HomeAssistant;
  // ---- ha-camera-stream ----
  stateObj?: unknown;
  muted?: boolean;
  controls?: boolean;
  fitMode?: string;
  /** The video on show. Only newer versions of Home Assistant tell. */
  videoElement?: HTMLVideoElement;
  // ---- webrtc-camera ----
  setConfig?(config: Record<string, unknown>): void;
  video?: HTMLVideoElement;
  /** How long it stays connected after it leaves the page. */
  DISCONNECT_TIMEOUT?: number;
}

const TAGS: Record<CameraPlayer, string> = {
  ha: "ha-camera-stream",
  webrtc: "webrtc-camera",
};

export const playerDefined = (kind: CameraPlayer): boolean => !!customElements.get(TAGS[kind]);

/** Resolves once the player can be made, or with `false` when it has not come in time. */
export async function loadPlayer(kind: CameraPlayer, entity?: string): Promise<boolean> {
  // Home Assistant loads its player with the first card that shows a stream.
  if (kind === "ha") return ensureHaCardDefined(TAGS.ha, { type: "picture-entity", entity, camera_view: "live" }, CAMERA_PLAYER_MS);
  return Promise.race([
    customElements.whenDefined(TAGS.webrtc).then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), CAMERA_PLAYER_MS)),
  ]);
}

export const whenPlayerDefined = (kind: CameraPlayer): Promise<unknown> => customElements.whenDefined(TAGS[kind]);

export function createPlayer(kind: CameraPlayer, camera: CameraConfig, fit: "cover" | "contain", hass: HomeAssistant): PlayerElement {
  const player = document.createElement(TAGS[kind]) as PlayerElement;
  if (kind === "webrtc") {
    player.setConfig!(playerConfig(camera, fit));
  } else {
    // A browser only starts a video by itself when it is silent.
    player.muted = camera.muted !== false;
    player.controls = false;
    player.fitMode = fit;
  }
  updatePlayer(player, camera, hass);
  return player;
}

/** Both players sign their own requests, so they need every new hass. */
export function updatePlayer(player: PlayerElement, camera: CameraConfig, hass: HomeAssistant | undefined): void {
  player.hass = hass;
  if (player.localName === TAGS.ha && camera.entity) player.stateObj = hass?.states[camera.entity];
}

export function closePlayer(player: PlayerElement): void {
  // The WebRTC Camera card stays connected for five seconds after it is taken
  // off the page, in case it comes back. This one will not.
  if (player.localName === TAGS.webrtc) player.DISCONNECT_TIMEOUT = 0;
  player.remove();
}

// Home Assistant may try two streams at once and hides the one that is not used.
const inner = (player: PlayerElement): ShadowRoot | null | undefined =>
  player.shadowRoot?.querySelector("ha-web-rtc-player:not(.hidden), ha-hls-player:not(.hidden)")?.shadowRoot;

export function playerVideo(player: PlayerElement): HTMLVideoElement | undefined {
  return player.video ?? player.videoElement ?? inner(player)?.querySelector("video") ?? undefined;
}

/** A camera without a stream sends one endless image instead of a video. */
export function playerImage(player: PlayerElement): HTMLImageElement | undefined {
  return player.shadowRoot?.querySelector("img") ?? undefined;
}

/** Older versions of Home Assistant know no `fitMode`, and leave the video at its own height. */
export function fitPlayer(player: PlayerElement, fit: "cover" | "contain"): void {
  if (player.localName !== TAGS.ha) return;
  for (const el of [playerVideo(player), playerImage(player)]) {
    if (!el || el.style.objectFit === fit) continue;
    Object.assign(el.style, {
      objectFit: fit,
      height: "100%",
      maxHeight: "none",
    });
  }
}

export function isMuted(player: PlayerElement): boolean {
  return playerVideo(player)?.muted ?? true;
}

export function setMuted(player: PlayerElement, muted: boolean): void {
  // Home Assistant picks a stream with sound by this, and passes it on.
  if (player.localName === TAGS.ha) player.muted = muted;
  const video = playerVideo(player);
  if (video) video.muted = muted;
}

/** What the player itself says went wrong, without the password an address may hold. */
export function playerError(player: PlayerElement): string | undefined {
  const text =
    player.localName === TAGS.ha
      ? !playerVideo(player) && inner(player)?.querySelector("ha-alert")?.textContent
      : player.querySelector(".mode")?.textContent === "error" && player.querySelector(".status")?.textContent;
  return (text || "").trim().replace(/\/\/[^/@\s]*@/g, "//") || undefined;
}
