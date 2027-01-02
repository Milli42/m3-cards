import { LitElement, css, html, nothing, svg, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import type {
  CameraConfig,
  CameraPtzConfig,
  CameraShortcutConfig,
  HomeAssistant,
  LovelaceCard,
  LovelaceCardEditor,
  LovelaceGridOptions,
  M3CameraCardConfig,
} from "./types";
import {
  CAMERA_COLOR,
  CAMERA_COLOR_MOTION,
  CAMERA_FIRST_LOOK_MS,
  CAMERA_LOOK_MS,
  CAMERA_SHUTTER_MS,
  CAMERA_TAP_MS,
  CAMERA_TAP_PX,
  CAMERA_TOAST_MS,
  CAMERA_ZOOM_STEP,
  CAMERA_ZOOM_TAP,
  CARD_VERSION,
  DEFAULT_CAMERA_RADIUS,
  resolveCornerRadius,
} from "./const";
import { localize, type TranslationKey } from "./localize";
import { handleAction } from "./shared/actions";
import { shouldAnimate } from "./shared/animation";
import {
  aspectRatio,
  cameraEntities,
  cameraGroups,
  cameraName,
  cameraPlayer,
  cameraPtz,
  canMove,
  feedHealth,
  hasMotion,
  pressCalls,
  PTZ_MOVES,
  PTZ_ZOOMS,
  releaseCalls,
  videoSign,
  type CameraGroup,
  type CameraPlayer,
  type FeedHealth,
  type FeedStatus,
  type PtzName,
  type ServiceCall,
} from "./shared/camera";
import {
  closePlayer,
  createPlayer,
  fitPlayer,
  isMuted,
  loadPlayer,
  playerDefined,
  playerError,
  playerImage,
  playerVideo,
  setMuted,
  updatePlayer,
  whenPlayerDefined,
  type PlayerElement,
} from "./shared/camera-player";
import { coverOf, dragged, keepIn, loadView, saveView, viewTransform, wholeZoom, zoomedAt, type Cover, type View } from "./shared/camera-view";
import { buildCssVars, foregroundColor, foregroundOn, mixOnSurface, resolveCommonColors, resolveThemeColor } from "./shared/color-config";
import { openEntityDetail } from "./shared/entity-detail";
import { glassCardClass, glassCardStyles } from "./shared/glass-card";
import { hassChangeMatters } from "./shared/should-update";
import { TemplatedCard } from "./shared/templated-card";

console.info(
  `%c M3-CAMERA-CARD %c v${CARD_VERSION} `,
  "color: #222; background: #5b9bf0; font-weight: 700; border-radius: 4px 0 0 4px;",
  "color: #5b9bf0; background: #222; font-weight: 700; border-radius: 0 4px 4px 0;",
);

const ACTIVE_TINT = 38;

interface Feed {
  /** Stays the same for as long as the player lives. */
  key: number;
  /** Player and options. An edit that changes any of them needs a new player. */
  id: string;
  camera: CameraConfig;
  /** An empty element while there is no player to show it. */
  player: PlayerElement;
  kind: CameraPlayer;
  /** What part of the picture is on show, for a player that cannot zoom by itself. */
  view?: View;
  /** Width by height of the picture, once it is known. */
  shape?: number;
  /** Why there is no picture, where that is known. */
  problem?: string;
  /** What to show until the first picture comes. */
  still?: string;
  gestures?: {
    down: (e: PointerEvent) => void;
    move: (e: PointerEvent) => void;
    up: (e: PointerEvent) => void;
    pinch: EventListenerObject & { passive: boolean };
    touch: { handleEvent: (e: TouchEvent) => void; passive: boolean };
  };
  /** Pictures counted so far, and the video they were counted on. */
  frames: number;
  counted?: HTMLVideoElement;
  health: FeedHealth;
  status: FeedStatus;
}

// The shutter: eight wedges that share their edges, so any opening between
// closed and open is a regular octagon.
const BLADE_ANGLE = (67.5 * Math.PI) / 180;
const BLADE = `M0 0L${Math.round(900 * Math.cos(BLADE_ANGLE))} ${Math.round(900 * Math.sin(BLADE_ANGLE))}H${-Math.round(900 * Math.cos(BLADE_ANGLE))}Z`;
const SHUTTER = html`<svg class="shutter" viewBox="-188 -106 376 212" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <g class="turn">${Array.from({ length: 8 }, (_, i) => svg`<g class="blade" style=${`--at: ${i * 45}deg`}><path d=${BLADE}></path></g>`)}</g>
</svg>`;

const ICONS: Record<PtzName, string> = {
  left: "mdi:chevron-left",
  right: "mdi:chevron-right",
  up: "mdi:chevron-up",
  down: "mdi:chevron-down",
  zoom_in: "mdi:plus",
  zoom_out: "mdi:minus",
  home: "mdi:home",
};

/**
 * Cameras behind buttons. A button opens one or more of them, and only those
 * are loaded: the others have no player at all. A camera shutter closes and
 * opens on the way from one button to the next.
 */
@customElement("m3-camera-card")
export class M3CameraCard extends TemplatedCard(LitElement) implements LovelaceCard {
  @property({ attribute: false }) public hass?: HomeAssistant;

  @state() private _config?: M3CameraCardConfig;
  /** The button whose cameras are on the stage. */
  @state() private _group = 0;
  /** The button the shutter is closing for. */
  @state() private _next?: number;
  @state() private _shut = true;
  /** Which camera of the button is the large one. */
  @state() private _main = 0;
  @state() private _controls = false;
  /** The players some camera has asked for so far. */
  @state() private _players: Partial<Record<CameraPlayer, "loading" | "ready" | "missing">> = {};
  @state() private _toast?: { icon: string; text: string };

  /** The cameras on the stage. Empty while the shutter is closed for good. */
  private _feeds: Feed[] = [];
  /**
   * Every loaded camera. While the shutter closes, these are also the cameras
   * of the next button, which connect behind it. A camera keeps its place in
   * this list, because moving its element would cut the connection.
   */
  private _pool: Feed[] = [];
  /** The cameras that connect behind the closing shutter. */
  private _ahead: Feed[] = [];
  private _keys = 0;
  private _looks = 0;
  private _loaded = false;
  private _started = false;
  /** The last picture of each camera, shown until it is live again. */
  private _stills = new Map<string, string>();
  private _held?: { ptz: CameraPtzConfig; name: PtzName; since: number };
  /** Fingers on the picture, and where they are. */
  private _touches = new Map<number, { x: number; y: number }>();
  private _tap?: { x: number; y: number; at: number; moved: boolean };
  private _lastTap?: { x: number; y: number; at: number };
  private _pinched?: number;
  private _onscreen = true;
  private _watcher?: IntersectionObserver;
  private _lookTimer?: ReturnType<typeof setInterval>;
  private _shutterTimer?: ReturnType<typeof setTimeout>;
  private _toastTimer?: ReturnType<typeof setTimeout>;

  public static async getConfigElement(): Promise<LovelaceCardEditor> {
    await import("./m3-camera-card-editor");
    return document.createElement("m3-camera-card-editor") as unknown as LovelaceCardEditor;
  }

  public static getStubConfig(hass?: HomeAssistant): M3CameraCardConfig {
    const entity = Object.keys(hass?.states ?? {}).find((id) => id.startsWith("camera."));
    return {
      type: "custom:m3-camera-card",
      groups: entity ? [{ cameras: [{ entity }] }] : [],
    };
  }

  public setConfig(config: M3CameraCardConfig): void {
    if (!config) throw new Error("m3-camera-card: invalid configuration");
    if (config.groups !== undefined && !Array.isArray(config.groups)) throw new Error("m3-camera-card: groups must be a list");
    this._config = config;
    if (this._started) return;
    this._started = true;
    this._loaded = config.start !== "closed";
  }

  public getCardSize(): number {
    return 6;
  }

  public getGridOptions(): LovelaceGridOptions {
    return { columns: 12, min_columns: 9 };
  }

  // ---- lifecycle ------------------------------------------------------------------

  public connectedCallback(): void {
    super.connectedCallback();
    this._rest();
    this._lookTimer = setInterval(() => this._tick(), CAMERA_FIRST_LOOK_MS);
    document.addEventListener("visibilitychange", this._rest);
    if (this._watcher) this._watch();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    // A camera must not go on turning because the page was left mid-press.
    this._release();
    clearInterval(this._lookTimer);
    clearTimeout(this._toastTimer);
    this._toast = undefined;
    this._watcher?.disconnect();
    document.removeEventListener("visibilitychange", this._rest);
    if (this._next !== undefined) this._arrive(this._next);
  }

  protected shouldUpdate(changed: PropertyValues): boolean {
    // Including those that are not worth a render here.
    if (changed.has("hass")) for (const feed of this._pool) updatePlayer(feed.player, feed.camera, this.hass);
    return hassChangeMatters(changed, this.hass, cameraEntities(this._config));
  }

  protected willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed);
    const count = this._groups.length;
    if (this._group >= count) this._group = Math.max(0, count - 1);
    this._syncFeeds();
  }

  protected firstUpdated(): void {
    this._watcher = new IntersectionObserver(([entry]) => {
      this._onscreen = entry.isIntersecting;
      this._rest();
    });
    this._watch();
    // One frame closed, so that the shutter opens on the first picture too.
    if (this._loaded) requestAnimationFrame(() => (this._shut = false));
  }

  protected updated(): void {
    if (!this._watched) this._watch();
    for (const feed of this._pool) this._place(feed);
  }

  private _watched?: Element;

  private _watch(): void {
    const stage = this.renderRoot.querySelector(".stage");
    this._watcher?.disconnect();
    this._watched = stage ?? undefined;
    if (stage) this._watcher?.observe(stage);
  }

  // ---- loading ----------------------------------------------------------------------

  private get _groups(): CameraGroup[] {
    return cameraGroups(this._config, this.hass);
  }

  /** Who plays this camera, and whether that player is there yet. */
  private _playerFor(camera: CameraConfig): {
    kind: CameraPlayer;
    state: "loading" | "ready" | "missing";
  } {
    const kind = cameraPlayer(camera);
    const state = this._players[kind] ?? this._load(kind, camera);
    // Without the WebRTC Camera card an entity still has Home Assistant's player.
    if (kind === "webrtc" && state === "missing" && camera.entity)
      return {
        kind: "ha",
        state: this._players.ha ?? this._load("ha", camera),
      };
    return { kind, state };
  }

  private _load(kind: CameraPlayer, camera: CameraConfig): "loading" | "ready" {
    const state = playerDefined(kind) ? "ready" : "loading";
    const set = (now: "loading" | "ready" | "missing") => (this._players = { ...this._players, [kind]: now });
    set(state);
    if (state === "loading") {
      void loadPlayer(kind, camera.entity).then((ready) => set(ready ? "ready" : "missing"));
      // It may still come after the wait was given up.
      void whenPlayerDefined(kind).then(() => set("ready"));
    }
    return state;
  }

  private get _fit(): "cover" | "contain" {
    return this._config?.fit === "contain" ? "contain" : "cover";
  }

  /** Makes the loaded players match the open button, and keeps those that fit. */
  private _syncFeeds(): void {
    const groups = this.hass ? this._groups : [];
    const before = this._pool;
    const current = this._feedsFor(this._loaded ? groups[this._group] : undefined);
    this._ahead = this._next === undefined ? [] : this._feedsFor(groups[this._next]);
    const wanted = new Set([...current, ...this._ahead]);
    this._feeds = current;
    this._pool = [...before.filter((f) => wanted.has(f)), ...[...wanted].filter((f) => !before.includes(f))];
    for (const feed of before) {
      if (wanted.has(feed)) continue;
      this._keepStill(feed);
      closePlayer(feed.player);
    }
    if (this._main >= this._feeds.length) this._main = 0;
  }

  /** A feed for each camera of a button: the one that is loaded already, or a new one. */
  private _feedsFor(group: CameraGroup | undefined): Feed[] {
    const taken: Feed[] = [];
    for (const camera of group?.cameras ?? []) {
      const { kind, state } = this._playerFor(camera);
      const { name: _name, motion: _motion, ptz: _ptz, shortcuts: _shortcuts, snapshot: _snapshot, ...options } = camera;
      const id = `${kind}:${state}:${this._fit}:${JSON.stringify(options)}`;
      const kept = this._pool.find((f) => f.id === id && !taken.includes(f));
      if (kept) {
        taken.push(Object.assign(kept, { camera }));
        continue;
      }
      const player = state === "ready" ? createPlayer(kind, camera, this._fit, this.hass!) : document.createElement("div");
      const feed: Feed = {
        key: this._keys++,
        id,
        camera,
        player,
        kind,
        view: kind === "ha" ? loadView(this._stillKey(camera)) : undefined,
        still: this._still(camera),
        frames: 0,
        health: { at: Date.now(), seen: false },
        status: "wait",
      };
      this._judge(feed);
      taken.push(feed);
    }
    return taken;
  }

  private _stillKey(camera: CameraConfig): string {
    return camera.entity ?? camera.url ?? "";
  }

  /** The picture on show, as something a canvas can draw. */
  private _picture(feed: Feed):
    | {
        source: HTMLVideoElement | HTMLImageElement;
        width: number;
        height: number;
      }
    | undefined {
    const video = playerVideo(feed.player);
    if (video?.videoWidth)
      return {
        source: video,
        width: video.videoWidth,
        height: video.videoHeight,
      };
    const image = playerImage(feed.player);
    return image?.naturalWidth
      ? {
          source: image,
          width: image.naturalWidth,
          height: image.naturalHeight,
        }
      : undefined;
  }

  private _draw(feed: Feed, width?: number): HTMLCanvasElement | undefined {
    const picture = this._picture(feed);
    if (!picture) return undefined;
    const canvas = document.createElement("canvas");
    canvas.width = width ?? picture.width;
    canvas.height = Math.round((canvas.width * picture.height) / picture.width);
    canvas.getContext("2d")?.drawImage(picture.source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  private _keepStill(feed: Feed): void {
    try {
      const still = this._draw(feed, 480)?.toDataURL("image/jpeg", 0.6);
      if (still) this._stills.set(this._stillKey(feed.camera), still);
    } catch {
      // A video from another address cannot be copied. There is no still then.
    }
  }

  private _still(camera: CameraConfig): string | undefined {
    const kept = this._stills.get(this._stillKey(camera));
    if (kept) return kept;
    if (camera.poster && /^(https?:\/\/|\/)/.test(camera.poster)) return camera.poster;
    const picture = camera.entity ? this.hass?.states[camera.entity]?.attributes.entity_picture : undefined;
    return typeof picture === "string" ? picture : undefined;
  }

  /** Starts every wait anew: nothing was expected to arrive until now. */
  private _rest = (): void => {
    const at = Date.now();
    for (const feed of this._pool) feed.health = { ...feed.health, at };
  };

  /** Looks often while a first picture is due, so that it shows as soon as it is there. */
  private _tick(): void {
    const every = Math.round(CAMERA_LOOK_MS / CAMERA_FIRST_LOOK_MS);
    if (this._looks++ % every === 0 || this._pool.some((f) => !f.health.seen && f.status === "wait")) this._look();
  }

  private _look(): void {
    // The player pauses by itself while it cannot be seen.
    if (document.hidden || !this._onscreen) return this._rest();
    let changed = false;
    for (const feed of this._pool) {
      const { status, problem, health } = feed;
      this._count(feed);
      fitPlayer(feed.player, this._fit);
      this._judge(feed);
      const picture = feed.kind === "ha" ? this._picture(feed) : undefined;
      const shape = picture && picture.width / picture.height;
      if (shape && shape !== feed.shape) {
        feed.shape = shape;
        changed = true;
      }
      changed ||= status !== feed.status || problem !== feed.problem || health.seen !== feed.health.seen;
    }
    if (changed) this.requestUpdate();
  }

  private _judge(feed: Feed): void {
    // An endless image does not tell when a new picture came. It counts as
    // live for as long as the player has it, which drops it on an error.
    const sign = playerVideo(feed.player)
      ? videoSign(playerVideo(feed.player), feed.frames)
      : playerImage(feed.player)?.naturalWidth
        ? Date.now()
        : undefined;
    const { health, status } = feedHealth(feed.health, sign, Date.now());
    const fatal = this._fatal(feed);
    feed.health = health;
    feed.status = fatal && status !== "live" ? "lost" : status;
    feed.problem = feed.status === "lost" ? (fatal ?? playerError(feed.player)) : undefined;
  }

  /** What no waiting will mend by itself. */
  private _fatal({ camera, kind, player }: Feed): string | undefined {
    if (this._players[kind] === "missing") return this._t(kind === "ha" ? "camera_no_ha" : "camera_no_webrtc");
    if (kind !== "ha" || !camera.entity) return undefined;
    const entity = this.hass?.states[camera.entity];
    if (!entity) return this._t("camera_no_entity", { name: camera.entity });
    if (entity.state === "unavailable") return this._t("camera_unavailable");
    return playerError(player);
  }

  /** Firefox reports no decoded pictures for a live stream, but it does announce each one. */
  private _count(feed: Feed): void {
    const video = playerVideo(feed.player);
    if (!video?.requestVideoFrameCallback || feed.counted === video) return;
    feed.counted = video;
    const next = (): void => {
      feed.frames++;
      if (this._pool.includes(feed) && feed.counted === video) video.requestVideoFrameCallback(next);
    };
    video.requestVideoFrameCallback(next);
  }

  // ---- switching --------------------------------------------------------------------

  private get _animated(): boolean {
    return shouldAnimate(this._config?.animation);
  }

  private _choose(index: number): void {
    this._release();
    this._controls = false;
    clearTimeout(this._shutterTimer);
    if (index === this._group && this._loaded && !this._shut) {
      // A second tap closes the cameras.
      this._shut = true;
      this._shutterTimer = setTimeout(() => this._unload(), this._animated ? CAMERA_SHUTTER_MS : 0);
      return;
    }
    const wait = this._loaded && this._animated && !(this._shut && this._next === undefined) ? CAMERA_SHUTTER_MS : 0;
    this._next = index;
    this._shut = true;
    this._shutterTimer = setTimeout(() => this._arrive(index), wait);
  }

  private _unload(): void {
    this._loaded = false;
    this.requestUpdate();
  }

  private _arrive(index: number): void {
    clearTimeout(this._shutterTimer);
    this._group = index;
    this._next = undefined;
    this._main = 0;
    this._loaded = true;
    this._shut = false;
  }

  private _swap(index: number): void {
    this._release();
    // Only the large picture has a sound button, so sound stays with it.
    for (const { player } of this._feeds) setMuted(player, true);
    this._main = index;
    this._controls = false;
  }

  // ---- zooming and looking around -----------------------------------------------------

  // The WebRTC Camera card zooms by itself. This is for Home Assistant's player.

  private _cover(feed: Feed): Cover | undefined {
    const stage = this._watched;
    return feed.shape && stage?.clientHeight ? coverOf(feed.shape, stage.clientWidth / stage.clientHeight) : undefined;
  }

  private _startView(cover: Cover): View {
    return { x: 0.5, y: 0.5, zoom: this._fit === "contain" ? wholeZoom(cover) : 1 };
  }

  /** Lays the picture out. Not part of the template, because a finger moves it many times a second. */
  private _place(feed: Feed): void {
    const box = feed.player.parentElement;
    const cover = feed.kind === "ha" ? this._cover(feed) : undefined;
    if (!box || !cover) return;
    const view = keepIn(feed.view ?? this._startView(cover), cover);
    const across = cover.w * view.zoom;
    const down = cover.h * view.zoom;
    box.style.width = `${cover.w * 100}%`;
    box.style.height = `${cover.h * 100}%`;
    box.style.transform = viewTransform(view, cover);
    // What the picture cannot use for itself still scrolls the page.
    box.style.touchAction = down > 1.01 ? "none" : across > 1.01 ? "pan-y" : "pan-x pan-y";
    const where = box.parentElement?.querySelector<HTMLElement>(".where");
    where?.style.setProperty("--part", String(Math.min(1, 1 / across)));
    where?.style.setProperty("--from", String(Math.max(0, view.x - 0.5 / across)));
    where?.classList.toggle("on", across > 1.01);
  }

  private _show(feed: Feed, change: (view: View, cover: Cover) => View, smooth = false): void {
    const cover = this._cover(feed);
    if (!cover) return;
    feed.player.parentElement?.classList.toggle("smooth", smooth);
    feed.view = change(keepIn(feed.view ?? this._startView(cover), cover), cover);
    this._place(feed);
    if (smooth) this._keepView(feed);
  }

  private _keepView(feed: Feed): void {
    const cover = this._cover(feed);
    if (!cover || !feed.view) return;
    const start = this._startView(cover);
    const same = (["x", "y", "zoom"] as const).every((k) => Math.abs(feed.view![k] - start[k]) < 0.01);
    saveView(this._stillKey(feed.camera), same ? undefined : feed.view);
  }

  private _zoomBy(feed: Feed, factor: number): void {
    this._show(feed, (view, cover) => zoomedAt(view, cover, view.zoom * factor), true);
  }

  private _point(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const frame = this._watched!.getBoundingClientRect();
    return { x: (e.clientX - frame.left) / frame.width, y: (e.clientY - frame.top) / frame.height };
  }

  private _down(feed: Feed, e: PointerEvent): void {
    if (e.button !== 0 || !this._cover(feed)) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    this._touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this._tap = { x: e.clientX, y: e.clientY, at: Date.now(), moved: this._touches.size > 1 };
  }

  private _drag(feed: Feed, e: PointerEvent): void {
    const before = this._touches.get(e.pointerId);
    if (!before) return;
    const old = [...this._touches.values()];
    this._touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = [...this._touches.values()];
    if (this._tap && Math.hypot(e.clientX - this._tap.x, e.clientY - this._tap.y) > CAMERA_TAP_PX / 3) this._tap.moved = true;
    const middle = (points: typeof now) => ({
      clientX: points.reduce((sum, p) => sum + p.x, 0) / points.length,
      clientY: points.reduce((sum, p) => sum + p.y, 0) / points.length,
    });
    const [from, to] = [this._point(middle(old)), this._point(middle(now))];
    const apart = (points: typeof now) => Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
    this._show(feed, (view, cover) => {
      const moved = dragged(view, cover, to.x - from.x, to.y - from.y);
      return now.length < 2 ? moved : zoomedAt(moved, cover, (moved.zoom * apart(now)) / Math.max(1, apart(old)), to.x, to.y);
    });
  }

  private _up(feed: Feed, e: PointerEvent): void {
    if (!this._touches.delete(e.pointerId)) return;
    this._keepView(feed);
    const tap = this._tap;
    if (this._touches.size || !tap) return;
    this._tap = undefined;
    const last = this._lastTap;
    this._lastTap = undefined;
    if (e.type !== "pointerup" || tap.moved || Date.now() - tap.at > CAMERA_TAP_MS) return;
    if (!last || tap.at - last.at > CAMERA_TAP_MS || Math.hypot(tap.x - last.x, tap.y - last.y) > CAMERA_TAP_PX) {
      this._lastTap = tap;
      return;
    }
    const at = this._point({ clientX: tap.x, clientY: tap.y });
    this._show(
      feed,
      (view, cover) => {
        const start = this._startView(cover);
        return Math.abs(view.zoom - start.zoom) < 0.01 ? zoomedAt(view, cover, CAMERA_ZOOM_TAP, at.x, at.y) : start;
      },
      true,
    );
  }

  /** Two fingers are for the picture, not for the page. An iPhone asks for this on top of `touch-action`. */
  private _ownTouch = (e: TouchEvent): void => {
    if (e.touches.length > 1 && e.cancelable) e.preventDefault();
  };

  /** A trackpad pinch: a wheel with Ctrl in most browsers, a gesture in Safari. */
  private _pinch(feed: Feed, e: WheelEvent | (UIEvent & { scale: number; clientX: number; clientY: number })): void {
    const wheel = e instanceof WheelEvent;
    if (wheel && !e.ctrlKey) return;
    e.preventDefault();
    // On a touch screen the fingers are followed one by one.
    if (this._touches.size > 1 || !this._cover(feed)) return;
    const scale = wheel ? 1 : e.scale;
    const factor = wheel ? Math.exp(-e.deltaY / 100) : scale / (e.type === "gesturestart" ? scale : (this._pinched ?? scale));
    this._pinched = scale;
    const at = this._point(e);
    this._show(feed, (view, cover) => zoomedAt(view, cover, view.zoom * factor, at.x, at.y));
    this._keepView(feed);
  }

  /** What the picture listens to. One set for each feed, so that a render does not swap the listeners. */
  private _gestures(feed: Feed) {
    const pinch = { handleEvent: (e: Event) => this._pinch(feed, e as WheelEvent), passive: false };
    return (feed.gestures ??= {
      down: (e: PointerEvent) => this._down(feed, e),
      move: (e: PointerEvent) => this._drag(feed, e),
      up: (e: PointerEvent) => this._up(feed, e),
      pinch,
      touch: { handleEvent: this._ownTouch, passive: false },
    });
  }

  // ---- controls ---------------------------------------------------------------------

  private _send(calls: ServiceCall[]): void {
    for (const { domain, service, data } of calls) {
      void Promise.resolve(this.hass?.callService(domain, service, data)).catch(() => this._say("mdi:alert-circle-outline", "camera_failed"));
    }
  }

  private _press(camera: CameraConfig, name: PtzName): void {
    this._release();
    const ptz = cameraPtz(camera, this.hass);
    if (!ptz) return;
    this._held = { ptz, name, since: Date.now() };
    this._send(pressCalls(ptz, name, this.hass));
  }

  private _release = (): void => {
    const held = this._held;
    this._held = undefined;
    if (held) this._send(releaseCalls(held.ptz, held.name, Date.now() - held.since));
  };

  private _say(icon: string, key: TranslationKey): void {
    clearTimeout(this._toastTimer);
    this._toast = { icon, text: this._t(key) };
    this._toastTimer = setTimeout(() => (this._toast = undefined), CAMERA_TOAST_MS);
  }

  private async _snapshot(feed: Feed): Promise<void> {
    const action = feed.camera.snapshot;
    if (action) {
      handleAction(this, this.hass, action, feed.camera.entity);
      this._say("mdi:check", "camera_snapshot_done");
      return;
    }
    try {
      if (await this._savePicture(feed)) this._say("mdi:check", "camera_saved");
    } catch (err) {
      // Closing the share sheet is not a failure.
      if ((err as Error)?.name !== "AbortError") this._say("mdi:alert-circle-outline", "camera_failed");
    }
  }

  /** Saves what the camera shows: through the share sheet on a phone, as a download elsewhere. */
  private async _savePicture(feed: Feed): Promise<boolean> {
    const canvas = this._draw(feed);
    const poster = playerVideo(feed.player)?.poster;
    if (!canvas && !poster?.startsWith("data:image/jpeg")) throw new Error("no picture yet");
    const blob = canvas
      ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92))
      : await (await fetch(poster!)).blob();
    if (!blob) throw new Error("no picture");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const name = `${cameraName(feed.camera, this.hass).replace(/[^\p{L}\p{N}]+/gu, "-") || "camera"}-${stamp}.jpg`;
    const file = new File([blob], name, { type: "image/jpeg" });
    if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
      return true;
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    return true;
  }

  private _toggleSound(feed: Feed): void {
    setMuted(feed.player, !isMuted(feed.player));
    this.requestUpdate();
  }

  private _fullscreen(feed: Feed): void {
    const video = playerVideo(feed.player) as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | undefined;
    const target = feed.kind === "ha" ? (video ?? playerImage(feed.player) ?? feed.player) : feed.player;
    // An iPhone only lets a video go full screen, not the element around it.
    if (document.fullscreenEnabled) void target.requestFullscreen().catch(() => this._say("mdi:alert-circle-outline", "camera_failed"));
    else video?.webkitEnterFullscreen?.();
  }

  private _shortcut(shortcut: CameraShortcutConfig): void {
    if (shortcut.more_info) return openEntityDetail(this, shortcut.more_info);
    const [domain, service] = (shortcut.service ?? "").split(".");
    if (domain && service) this._send([{ domain, service, data: shortcut.service_data ?? {} }]);
  }

  // ---- rendering --------------------------------------------------------------------

  private get _language(): string {
    return this.hass?.locale?.language ?? this.hass?.language ?? "en";
  }

  private _t(key: TranslationKey, values: Record<string, string> = {}): string {
    return Object.entries(values).reduce((text, [k, v]) => text.replace(`{${k}}`, v), localize(key, this._language));
  }

  private _move(camera: CameraConfig, name: PtzName) {
    if (!canMove(cameraPtz(camera, this.hass), name)) return nothing;
    return html`<button
      class="round ${name}"
      aria-label=${this._t(`camera_${name}`)}
      @pointerdown=${(e: PointerEvent) => {
        if (e.button !== 0) return;
        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
        this._press(camera, name);
      }}
      @pointerup=${this._release}
      @pointercancel=${this._release}
      @lostpointercapture=${this._release}
      @contextmenu=${(e: Event) => e.preventDefault()}
      @click=${(e: MouseEvent) => {
        // A click without a pointer comes from the keyboard.
        if (e.detail !== 0) return;
        this._press(camera, name);
        this._release();
      }}
    >
      <ha-icon icon=${ICONS[name]}></ha-icon>
    </button>`;
  }

  private _renderFeed(feed: Feed) {
    // A camera of the next button already has the place it will have there.
    const ahead = !this._feeds.includes(feed);
    const feeds = ahead ? this._ahead : this._feeds;
    const main = ahead ? 0 : this._main;
    const index = feeds.indexOf(feed);
    const large = index === main;
    const name = cameraName(feed.camera, this.hass);
    const word = feed.status === "live" ? this._t("camera_live") : this._t(feed.status === "wait" ? "camera_connecting" : "camera_lost");
    // The first small picture is the leftmost one.
    const slot = feeds.length - 2 - (index < main ? index : index - 1);
    return html`<div
      class="feed ${large ? "large" : "inset"} ${ahead ? "ahead" : ""} ${feed.status} ${feed.health.seen ? "seen" : ""} ${hasMotion(this.hass, feed.camera) ? "motion" : ""}"
      style=${large ? nothing : `--slot: ${slot}`}
      ?inert=${ahead}
    >
      ${feed.kind === "ha" ? this._renderZoomable(feed) : html`<div class="player">${feed.player}</div>`}
      ${feed.still ? html`<img class="still" src=${feed.still} alt="" @error=${(e: Event) => ((e.target as HTMLElement).hidden = true)} />` : nothing}
      ${large && feed.problem ? html`<div class="problem"><span class="glassy">${feed.problem}</span></div>` : nothing}
      <span class="tag glassy" role=${large && !ahead ? "status" : nothing}
        ><i></i><span>${name}${feed.status === "lost" ? html` · ${word}` : html`<span class="sr">, ${word}</span>`}</span></span
      >
      ${large || ahead ? nothing : html`<button class="swap" aria-label=${this._t("camera_swap", { name })} @click=${() => this._swap(index)}></button>`}
    </div>`;
  }

  private _renderZoomable(feed: Feed) {
    const on = this._gestures(feed);
    return html`<div
        class="player zoomable"
        @pointerdown=${on.down}
        @pointermove=${on.move}
        @pointerup=${on.up}
        @pointercancel=${on.up}
        @touchstart=${on.touch}
        @touchmove=${on.touch}
        @wheel=${on.pinch}
        @gesturestart=${on.pinch}
        @gesturechange=${on.pinch}
      >
        ${feed.player}
      </div>
      <i class="where"></i>`;
  }

  private _renderControls(feed: Feed) {
    const { camera } = feed;
    const ptz = cameraPtz(camera, this.hass);
    const moves = PTZ_MOVES.some((name) => canMove(ptz, name));
    const zooms = PTZ_ZOOMS.some((name) => canMove(ptz, name));
    // A camera that cannot zoom by itself still has a picture that can be enlarged.
    const enlarge = !zooms && feed.kind === "ha" && !!feed.shape;
    const button = (name: "zoom_in" | "zoom_out", factor: number) =>
      html`<button class="round" aria-label=${this._t(`camera_${name}`)} @click=${() => this._zoomBy(feed, factor)}>
        <ha-icon icon=${ICONS[name]}></ha-icon>
      </button>`;
    return html`<div class="move ${this._controls ? "open" : ""}">
      ${moves ? html`<div class="pad glassy">${PTZ_MOVES.map((name) => this._move(camera, name))}${this._move(camera, "home")}</div>` : nothing}
      ${
        zooms || enlarge || (!moves && canMove(ptz, "home"))
          ? html`<div class="zoom glassy">
              ${
                enlarge
                  ? html`${button("zoom_in", CAMERA_ZOOM_STEP)}${button("zoom_out", 1 / CAMERA_ZOOM_STEP)}`
                  : PTZ_ZOOMS.map((name) => this._move(camera, name))
              }${moves ? nothing : this._move(camera, "home")}
            </div>`
          : nothing
      }
    </div>`;
  }

  private _renderTools(feed: Feed) {
    const muted = isMuted(feed.player);
    const tool = (icon: string, label: string, run: () => void) =>
      html`<button class="round glassy" aria-label=${label} title=${label} @click=${run}>
        <ha-icon icon=${icon}></ha-icon>
      </button>`;
    return html`<div class="tools">
      ${
        this._controls
          ? html`${(Array.isArray(feed.camera.shortcuts) ? feed.camera.shortcuts : []).map((s) =>
              tool(s.icon || "mdi:star-outline", s.name || s.service || s.more_info || "", () => this._shortcut(s)),
            )}
            ${
              playerImage(feed.player) && !playerVideo(feed.player)
                ? nothing
                : tool(muted ? "mdi:volume-off" : "mdi:volume-high", this._t(muted ? "camera_sound_on" : "camera_sound_off"), () =>
                    this._toggleSound(feed),
                  )
            }
            ${tool("mdi:fullscreen", this._t("camera_fullscreen"), () => this._fullscreen(feed))}`
          : nothing
      }
      ${tool("mdi:camera-iris", this._t("camera_snapshot"), () => void this._snapshot(feed))}
    </div>`;
  }

  private _renderButton(group: CameraGroup, index: number) {
    const chosen = index === (this._next ?? this._group);
    const open = chosen && (this._loaded || this._next !== undefined);
    const count = group.cameras.length;
    const motion = !open && group.cameras.some((c) => hasMotion(this.hass, c));
    const label = [
      this._t(open ? "camera_close" : "camera_open", { name: group.name }),
      count > 1 ? this._t("camera_count", { n: String(count) }) : "",
      motion ? this._t("camera_motion") : "",
    ];
    return html`<button
      class="${chosen ? "chosen" : ""} ${motion ? "motion" : ""}"
      aria-pressed=${open ? "true" : "false"}
      aria-label=${label.filter(Boolean).join(", ")}
      @click=${() => this._choose(index)}
    >
      <ha-icon icon=${group.icon}></ha-icon><span class="label">${group.name}</span>
      ${count > 1 ? html`<span class="count">${count}</span>` : nothing}
    </button>`;
  }

  protected render() {
    if (!this._config || !this.hass) return nothing;
    const cfg = this._config;
    const groups = this._groups;
    const group = groups[this._group];
    const feed = this._feeds[this._main];
    const colors = resolveCommonColors(cfg);
    const radius = resolveCornerRadius(cfg.radius ?? DEFAULT_CAMERA_RADIUS, cfg.corners);
    const accent = cfg.accent_color ? resolveThemeColor(cfg.accent_color) : CAMERA_COLOR;
    const ptz = feed && cameraPtz(feed.camera, this.hass);
    const movable = [...PTZ_MOVES, ...PTZ_ZOOMS].some((name) => canMove(ptz, name));
    const active = mixOnSurface(this, accent, ACTIVE_TINT);
    const vars = buildCssVars({
      "m3p-text": colors.textColorCss,
      "m3c-muted": cfg.secondary_text_color ? colors.secondaryTextColorCss : "color-mix(in srgb, var(--m3p-text) 70%, transparent)",
      "m3c-active": active,
      "m3c-active-ink": foregroundOn(accent, active, 4.5, this),
      "m3c-motion": CAMERA_COLOR_MOTION,
      "m3c-motion-ink": foregroundColor(this, CAMERA_COLOR_MOTION),
      "m3c-aspect": aspectRatio(cfg.aspect_ratio),
      "m3c-shutter": `${CAMERA_SHUTTER_MS}ms`,
    });

    return html`
      <ha-card style=${`${vars} border-radius: ${radius};`}>
        <div
          class="card-inner camera ${glassCardClass(cfg.glass_background)} ${this._animated ? "" : "no-animations"}"
          style=${`border-radius: ${radius};${colors.cardBackgroundCss ? ` background: ${colors.cardBackgroundCss};` : ""}`}
        >
          ${
            !group
              ? html`<div class="empty">${this._t("camera_empty")}</div>`
              : html`
                  <div class="stage ${this._shut ? "shut" : ""} ${this._controls ? "moving" : ""} ${this._feeds.length > 2 ? "many" : ""}">
                    ${repeat(
                      this._pool,
                      (f) => f.key,
                      (f) => this._renderFeed(f),
                    )}
                    ${feed ? html`${this._renderTools(feed)}${this._renderControls(feed)}` : nothing}
                    <span class="toast glassy ${this._toast ? "on" : ""}" role="status"
                      >${this._toast ? html`<ha-icon icon=${this._toast.icon}></ha-icon>${this._toast.text}` : nothing}</span
                    >
                    ${SHUTTER}
                    ${
                      !this._loaded && this._next === undefined
                        ? html`<div class="cover">
                            <button class="glassy" @click=${() => this._choose(this._group)}>${this._t("camera_open", { name: group.name })}</button>
                          </div>`
                        : nothing
                    }
                  </div>
                  <div class="dock">
                    <div class="buttons">${groups.map((g, i) => this._renderButton(g, i))}</div>
                    <button
                      class="more"
                      aria-pressed=${this._controls ? "true" : "false"}
                      aria-label=${this._t(this._controls ? "camera_controls_close" : "camera_controls_open")}
                      ?disabled=${!feed}
                      @click=${() => {
                        this._release();
                        this._controls = !this._controls;
                      }}
                    >
                      <ha-icon
                        icon=${this._controls ? "mdi:close" : movable ? "mdi:arrow-all" : feed?.kind === "ha" ? "mdi:magnify-plus-outline" : "mdi:dots-horizontal"}
                      ></ha-icon>
                    </button>
                  </div>
                `
          }
        </div>
      </ha-card>
    `;
  }

  static styles = [
    glassCardStyles,
    css`
      .camera {
        --ease: cubic-bezier(0.3, 1.15, 0.4, 1);
        gap: 0;
        padding: 0;
        color: var(--m3p-text);
        overflow: hidden;
      }

      button {
        margin: 0;
        padding: 0;
        border: none;
        font: inherit;
        color: inherit;
        cursor: pointer;
        touch-action: manipulation;
        -webkit-user-select: none;
        user-select: none;
        -webkit-touch-callout: none;
      }

      button:focus-visible {
        outline: 2px solid #fff;
        outline-offset: -3px;
        box-shadow: 0 0 0 2px #000;
      }

      .glassy {
        color: #fff;
        /* No blur behind it: over a video that is redone for every picture. */
        background: rgba(16, 18, 22, 0.72);
      }

      .empty {
        padding: 28px 20px;
        font-size: 14px;
        line-height: 20px;
        text-align: center;
        color: var(--m3c-muted);
      }

      /* ---- the stage ---- */

      .stage {
        position: relative;
        flex: none;
        aspect-ratio: var(--m3c-aspect);
        overflow: hidden;
        border-radius: 0 0 22px 22px;
        background: #101114;
        isolation: isolate;
      }

      .feed {
        --w: 34%;
        position: absolute;
        z-index: 1;
        left: 0;
        top: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #101114;
        transition:
          left 0.5s var(--ease),
          top 0.5s var(--ease),
          width 0.5s var(--ease),
          height 0.5s var(--ease),
          border-radius 0.5s,
          opacity 0.25s;
      }

      .many .feed {
        --w: 27%;
      }

      .feed.inset {
        z-index: 2;
        left: calc(100% - (var(--slot) + 1) * (var(--w) + 10px));
        top: calc(100% - var(--w) - 10px);
        width: var(--w);
        height: var(--w);
        border-radius: 15px;
        box-shadow:
          0 0 0 2px rgba(255, 255, 255, 0.85),
          0 6px 18px rgba(0, 0, 0, 0.4);
      }

      /* The next button's cameras, connecting behind the picture on show. */
      .feed.ahead {
        z-index: 0;
      }

      .feed.inset.motion {
        animation: m3c-inset-motion 1.2s ease-in-out infinite alternate;
      }

      @keyframes m3c-inset-motion {
        to {
          box-shadow:
            0 0 0 3px var(--m3c-motion),
            0 6px 18px rgba(0, 0, 0, 0.4);
        }
      }

      /* With three cameras or more the small pictures reach under the pad. */
      .moving.many .feed.inset {
        opacity: 0;
        pointer-events: none;
      }

      .player,
      .still {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
      }

      .player > * {
        display: block;
        width: 100%;
        height: 100%;
      }

      .zoomable {
        transform-origin: 0 0;
        overflow: hidden;
        cursor: grab;
        -webkit-user-select: none;
        user-select: none;
        -webkit-touch-callout: none;
      }

      .zoomable > * {
        pointer-events: none;
      }

      .zoomable.smooth {
        transition: transform 0.25s cubic-bezier(0.3, 0, 0.2, 1);
      }

      /* Which part of the picture's width is on show. */
      .where {
        position: absolute;
        left: 50%;
        bottom: 7px;
        width: 64px;
        height: 4px;
        margin-left: -32px;
        border-radius: 2px;
        background: rgba(16, 18, 22, 0.6);
        overflow: hidden;
        opacity: 0;
        transition: opacity 0.2s;
        pointer-events: none;
      }

      .large.seen .where.on {
        opacity: 1;
      }

      .where::after {
        content: "";
        position: absolute;
        inset: 0 auto 0 calc(var(--from, 0) * 100%);
        width: calc(var(--part, 1) * 100%);
        border-radius: 2px;
        background: #fff;
      }

      .still {
        object-fit: cover;
        pointer-events: none;
        transition:
          opacity 0.15s,
          visibility 0.15s;
      }

      .lost .still {
        filter: saturate(0.3) brightness(0.6);
      }

      .seen .still {
        opacity: 0;
        visibility: hidden;
      }

      .tag {
        position: absolute;
        left: 10px;
        top: 10px;
        display: flex;
        align-items: center;
        gap: 7px;
        max-width: calc(100% - 84px);
        height: 28px;
        box-sizing: border-box;
        padding: 0 11px 0 9px;
        border-radius: 14px;
        font-size: 13px;
        font-weight: 600;
        white-space: nowrap;
        pointer-events: none;
        transition: opacity 0.25s;
      }

      .tag > span {
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .inset .tag {
        left: 6px;
        top: 6px;
        max-width: calc((100% - 12px) / 0.86);
        transform: scale(0.86);
        transform-origin: 0 0;
      }

      .moving .large .tag {
        opacity: 0;
      }

      .tag i {
        position: relative;
        flex: none;
        box-sizing: border-box;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #9aa0a8;
      }

      .live .tag i,
      .live .tag i::after {
        background: #ff6257;
      }

      .live .tag i::after {
        content: "";
        position: absolute;
        inset: 0;
        border-radius: 50%;
        animation: m3c-pulse 2s ease-out infinite;
      }

      .wait .tag i {
        width: 12px;
        height: 12px;
        background: none;
        border: 2px solid rgba(255, 255, 255, 0.35);
        border-top-color: #fff;
        animation: m3c-turn 0.7s linear infinite;
      }

      @keyframes m3c-pulse {
        from {
          transform: scale(1);
          opacity: 0.7;
        }
        to {
          transform: scale(2.8);
          opacity: 0;
        }
      }

      @keyframes m3c-turn {
        to {
          transform: rotate(360deg);
        }
      }

      .sr {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
      }

      .swap {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        border-radius: inherit;
        background: none;
      }

      /* ---- controls on the picture ---- */

      .round {
        display: grid;
        place-items: center;
        flex: none;
        width: 44px;
        height: 44px;
        border-radius: 22px;
        transition:
          border-radius 0.25s,
          background 0.25s;
        --mdc-icon-size: 24px;
      }

      .round:active {
        border-radius: 13px;
        background: rgba(255, 255, 255, 0.28);
      }

      .tools {
        position: absolute;
        z-index: 4;
        right: 10px;
        top: 10px;
        display: flex;
        gap: 6px;
        max-width: calc(100% - 20px);
        overflow-x: auto;
        scrollbar-width: none;
      }

      .move {
        position: absolute;
        z-index: 4;
        left: 10px;
        bottom: 10px;
        display: flex;
        align-items: flex-end;
        gap: 8px;
        opacity: 0;
        visibility: hidden;
        transform: scale(0.8);
        transform-origin: 0 100%;
        transition:
          opacity 0.3s var(--ease),
          transform 0.3s var(--ease),
          visibility 0.3s;
      }

      .move.open {
        opacity: 1;
        visibility: visible;
        transform: none;
      }

      .pad {
        display: grid;
        grid-template: repeat(3, 44px) / repeat(3, 44px);
        border-radius: 66px;
      }

      .pad .round,
      .zoom .round {
        background: none;
        touch-action: none;
        --mdc-icon-size: 28px;
      }

      .pad .round:active,
      .zoom .round:active {
        background: rgba(255, 255, 255, 0.28);
      }

      .pad .up {
        grid-area: 1 / 2;
      }

      .pad .left {
        grid-area: 2 / 1;
      }

      .pad .home {
        grid-area: 2 / 2;
        background: rgba(255, 255, 255, 0.16);
        --mdc-icon-size: 22px;
      }

      .pad .right {
        grid-area: 2 / 3;
      }

      .pad .down {
        grid-area: 3 / 2;
      }

      .zoom {
        border-radius: 22px;
        overflow: hidden;
      }

      .toast {
        position: absolute;
        z-index: 4;
        left: 50%;
        top: 62px;
        display: flex;
        align-items: center;
        gap: 5px;
        height: 30px;
        padding: 0 13px 0 9px;
        border-radius: 15px;
        font-size: 13px;
        font-weight: 600;
        white-space: nowrap;
        opacity: 0;
        transform: translate(-50%, -10px);
        transition:
          opacity 0.3s,
          transform 0.3s;
        pointer-events: none;
        --mdc-icon-size: 18px;
      }

      .toast.on {
        opacity: 1;
        transform: translate(-50%, 0);
      }

      /* ---- the shutter ---- */

      .shutter {
        --open: 260px;
        position: absolute;
        z-index: 5;
        inset: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
      }

      .shut .shutter {
        --open: 0px;
      }

      .blade {
        transform: rotate(var(--at)) translateX(var(--open));
        transition: transform var(--m3c-shutter) cubic-bezier(0.5, 0, 0.3, 1);
      }

      .blade path {
        fill: #25292f;
        stroke: #59606b;
        stroke-width: 1;
      }

      .blade:nth-child(even) path {
        fill: #2d3138;
      }

      .turn {
        transform: rotate(0deg);
        transition: transform var(--m3c-shutter) cubic-bezier(0.5, 0, 0.3, 1);
      }

      .shut .turn {
        transform: rotate(50deg);
      }

      .cover,
      .problem {
        position: absolute;
        inset: 0;
        display: grid;
        place-items: center;
        padding: 20px;
        color: #fff;
        font-size: 14px;
        line-height: 20px;
        text-align: center;
        animation: m3c-cover 0.3s ease-out;
      }

      .cover {
        z-index: 6;
      }

      .problem {
        /* Between the name and the round buttons. */
        padding: 46px 56px 46px 16px;
        pointer-events: none;
      }

      .problem span {
        padding: 10px 16px;
        border-radius: 16px;
        overflow-wrap: anywhere;
      }

      .moving .problem {
        visibility: hidden;
      }

      .cover button {
        height: 44px;
        padding: 0 20px;
        border-radius: 22px;
        font-weight: 600;
      }

      @keyframes m3c-cover {
        from {
          opacity: 0;
        }
      }

      /* ---- the buttons ---- */

      .dock {
        display: flex;
        gap: 6px;
        padding: 8px;
        --mdc-icon-size: 24px;
      }

      .buttons {
        flex: 1;
        min-width: 0;
        /* Many buttons scroll. Without this they would widen the card instead. */
        contain: inline-size;
        display: flex;
        gap: 6px;
        overflow-x: auto;
        scrollbar-width: none;
        border-radius: 16px;
      }

      .buttons::-webkit-scrollbar,
      .tools::-webkit-scrollbar {
        display: none;
      }

      .dock button {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        height: 48px;
        border-radius: 24px;
        color: var(--m3c-muted);
        background: color-mix(in srgb, var(--m3p-text) 9%, transparent);
        transition:
          flex-grow 0.45s var(--ease),
          background 0.3s,
          border-radius 0.3s,
          color 0.3s;
      }

      .dock button:focus-visible {
        outline-color: var(--m3p-text);
        box-shadow: none;
      }

      .buttons button {
        flex: 1 0 46px;
        min-width: 0;
      }

      .buttons .chosen {
        flex: 2.5 0 auto;
        padding: 0 14px;
        border-radius: 16px;
      }

      .buttons [aria-pressed="true"] {
        color: var(--m3c-active-ink);
        background: var(--m3c-active);
      }

      .label {
        max-width: 0;
        overflow: hidden;
        font-size: 15px;
        font-weight: 600;
        white-space: nowrap;
        text-overflow: ellipsis;
        opacity: 0;
        transition:
          max-width 0.45s var(--ease),
          opacity 0.3s,
          margin 0.45s;
      }

      .chosen .label {
        max-width: 110px;
        margin-left: 8px;
        opacity: 1;
      }

      .count {
        position: absolute;
        right: calc(50% - 20px);
        top: 6px;
        min-width: 16px;
        box-sizing: border-box;
        border-radius: 8px;
        font-size: 11px;
        line-height: 16px;
        font-weight: 700;
        text-align: center;
        color: var(--card-background-color, #1c1c1c);
        background: var(--secondary-text-color, #9b9b9b);
      }

      .chosen .count {
        display: none;
      }

      .buttons .motion {
        color: var(--m3c-motion-ink);
        box-shadow: inset 0 0 0 2px var(--m3c-motion-ink);
        animation: m3c-motion 1.2s ease-in-out infinite alternate;
      }

      @keyframes m3c-motion {
        to {
          box-shadow: inset 0 0 0 2px transparent;
        }
      }

      .dock .more {
        flex: none;
        width: 48px;
        --mdc-icon-size: 22px;
      }

      .dock .more[aria-pressed="true"] {
        border-radius: 16px;
        color: var(--card-background-color, #1c1c1c);
        background: var(--m3p-text);
      }

      .dock .more:disabled {
        cursor: default;
        opacity: 0.45;
      }

      .no-animations *,
      .no-animations *::before,
      .no-animations *::after {
        animation: none !important;
        transition: none !important;
      }

      @media (prefers-reduced-motion: reduce) {
        .camera *,
        .camera *::before,
        .camera *::after {
          animation: none !important;
          transition: none !important;
        }
      }
    `,
  ];
}

declare global {
  interface HTMLElementTagNameMap {
    "m3-camera-card": M3CameraCard;
  }
}

const windowWithCards = window as unknown as {
  customCards: Array<Record<string, unknown>>;
};
windowWithCards.customCards = windowWithCards.customCards || [];
windowWithCards.customCards.push({
  type: "m3-camera-card",
  name: "M3 Camera Card",
  description: "Cameras behind buttons, each opening one or more, with a shutter between them. Only the open ones are loaded.",
  preview: true,
  documentationURL: "https://github.com/j0sp0r/m3-cards",
});
