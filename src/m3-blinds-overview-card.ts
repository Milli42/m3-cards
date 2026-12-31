import { LitElement, css, html, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { CARD_VERSION, DEFAULT_COVER_ACCENT, DEFAULT_LIGHTS_OVERVIEW_RADIUS, LEVEL_DOTS_MAX, LEVEL_TILE_HEIGHT, LEVEL_TILE_RADIUS_ON, LIGHTS_OVERVIEW_COLOR_OFF, resolveCornerRadius } from "./const";
import { localize, type TranslationKey } from "./localize";
import { shouldAnimate } from "./shared/animation";
import { blindStatus, canControlBlind, roomBlindAction, sendBlindCommand, toggleRoomBlinds, type BlindCommand } from "./shared/blind-controls";
import { buildCssVars, resolveCommonColors, resolveThemeColor } from "./shared/color-config";
import { stampVersion } from "./shared/config-migration";
import { buildStatePredicate } from "./shared/entity-filter";
import { glassCardClass, glassCardStyles } from "./shared/glass-card";
import { TapHoldGesture } from "./shared/gestures";
import { blindCandidateIds, discoverBlindRooms, type DiscoveredBlindRoom } from "./shared/ha-registry";
import { LevelDrag } from "./shared/level-drag";
import { levelTileStyle, levelTileStyles, renderLevelContent, renderLevelHeader } from "./shared/level-tile";
import { popupCardStyles, renderPopupDialog, shouldCloseOnBackdropClick, syncDialogOpenState } from "./shared/popup-card";
import { hassChangeMatters } from "./shared/should-update";
import { stopSwipe } from "./shared/swipe";
import { TemplatedCard } from "./shared/templated-card";
import { HEIGHT, RADIUS, SPACING } from "./shared/tokens";
import type { HassEntity, HomeAssistant, LovelaceCard, LovelaceCardEditor, LovelaceGridOptions, M3BlindsOverviewCardConfig } from "./types";

const TYPE = "m3-blinds-overview-card";
const BLINDS_ICON = "mdi:blinds-horizontal";
const DIRECTIONS = [
  ["open_cover", "cover_open", "mdi:chevron-up"],
  ["stop_cover", "cover_stop", "mdi:stop"],
  ["close_cover", "cover_close", "mdi:chevron-down"],
] as const;

type Cover = ReturnType<typeof blindStatus> & { id: string; name: string; area: string; entity: HassEntity };
type Tile = { key: string; name: string; icon?: string; covers: Cover[] };

function sameRegistries(a: HomeAssistant, b: HomeAssistant): boolean {
  return a.entities === b.entities && a.devices === b.devices && a.areas === b.areas && a.connected === b.connected;
}

@customElement(TYPE)
export class M3BlindsOverviewCard extends TemplatedCard(LitElement) implements LovelaceCard {
  @property({ attribute: false }) public hass?: HomeAssistant;
  @state() private _config?: M3BlindsOverviewCardConfig;
  @state() private _rooms?: DiscoveredBlindRoom[];
  @state() private _discoveryFailed = false;
  @state() private _popup?: { key: string; openedAt: number; opener?: HTMLElement };
  @state() private _commandFailed?: string;
  @state() private _roomCommandFailed?: string;
  @state() private _pressedKey?: string;
  private readonly _gesture = new TapHoldGesture();
  private readonly _tileDrag = new LevelDrag(this);
  private _pressStart?: { x: number; y: number; opener: HTMLElement };
  private _discovery?: { ids: string; hass: HomeAssistant };

  public static async getConfigElement(): Promise<LovelaceCardEditor> {
    await import("./m3-blinds-overview-card-editor");
    return document.createElement("m3-blinds-overview-card-editor");
  }

  public static getStubConfig(): M3BlindsOverviewCardConfig {
    return { type: `custom:${TYPE}`, view: "rooms" };
  }

  public setConfig(config: M3BlindsOverviewCardConfig): void {
    this._config = stampVersion({ glass_background: true, animation: "auto", ...config });
    this._rooms = undefined;
    this._discovery = undefined;
    this._roomCommandFailed = undefined;
    this._cancelPress();
    this._closePopup();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._cancelPress();
    this._tileDrag.clear();
    this._closePopup();
  }

  public getCardSize(): number { return 3; }

  public getGridOptions(): LovelaceGridOptions {
    return { columns: "full", rows: "auto", min_rows: 3 };
  }

  private get _language(): string { return this.hass?.locale?.language ?? this.hass?.language ?? "en"; }

  private _t(key: TranslationKey): string { return localize(key, this._language); }

  private _count(open: number, total: number): string {
    return this._t("blinds_overview_count").replace("{open}", String(open)).replace("{total}", String(total));
  }

  protected shouldUpdate(changed: PropertyValues): boolean {
    const previous = changed.get("hass") as HomeAssistant | undefined;
    const hass = this.hass;
    const cfg = this._config;
    if (!previous || !hass || !cfg || !sameRegistries(previous, hass)) return true;
    if (previous.states === hass.states) return hassChangeMatters(changed, hass, []);
    return hassChangeMatters(changed, hass, [...blindCandidateIds(previous, cfg), ...blindCandidateIds(hass, cfg)]);
  }

  protected updated(changed: PropertyValues): void {
    super.updated(changed);
    if (changed.has("hass") || changed.has("_config")) this._discover(changed.has("_config"));
    const dialog = this.renderRoot.querySelector("dialog");
    if (this._popup && !dialog) this._closePopup();
    else syncDialogOpenState(dialog, !!this._popup, this._popup?.opener);
  }

  private _discover(force: boolean): void {
    const hass = this.hass;
    const cfg = this._config;
    if (!hass || !cfg) return;
    const ids = blindCandidateIds(hass, cfg).sort().join(",");
    if (!force && this._discovery?.ids === ids && sameRegistries(this._discovery.hass, hass)) return;
    const request = { ids, hass };
    this._discovery = request;
    if (force) this._rooms = undefined;
    this._discoveryFailed = false;
    discoverBlindRooms(hass, cfg).then((rooms) => {
      if (this._discovery === request) this._rooms = rooms;
    }).catch(() => {
      if (this._discovery !== request) return;
      this._rooms = [];
      this._discoveryFailed = true;
    });
  }

  private _closePopup(): void {
    this.renderRoot?.querySelector("dialog")?.close();
    this._popup = undefined;
    this._commandFailed = undefined;
  }

  private _cancelPress(): void {
    this._gesture.cancel();
    this._pressedKey = undefined;
    this._pressStart = undefined;
  }

  private async _toggleRoom(tile: Tile): Promise<void> {
    if (!this.hass || this._popup) return;
    const config = this._config;
    this._roomCommandFailed = undefined;
    try {
      const matchesState = buildStatePredicate(this.hass, config);
      await toggleRoomBlinds(this.hass, tile.covers.map((cover) => cover.id).filter(matchesState));
    } catch {
      if (this._config === config) this._roomCommandFailed = tile.key;
    }
  }

  /** The blinds a drag across the tile moves: those that can be sent to a position. */
  private _movable(tile: Tile): string[] {
    return tile.covers.filter((cover) => canControlBlind(cover.entity, "set_cover_position")).map((cover) => cover.id);
  }

  private async _setPosition(tile: Tile, ids: string[], position: number): Promise<void> {
    const hass = this.hass;
    if (!hass || this._popup) return;
    const config = this._config;
    this._roomCommandFailed = undefined;
    try {
      await Promise.all(ids.map((id) => sendBlindCommand(hass, id, "set_cover_position", position)));
    } catch {
      this._tileDrag.drop(tile.key);
      if (this._config === config) this._roomCommandFailed = tile.key;
    }
  }

  private async _command(cover: Cover, command: BlindCommand, slider?: HTMLInputElement): Promise<void> {
    if (!this.hass) return;
    const popup = this._popup;
    if (this._commandFailed === cover.id) this._commandFailed = undefined;
    try {
      await sendBlindCommand(this.hass, cover.id, command, slider?.valueAsNumber);
    } catch {
      if (this._popup !== popup) return;
      this._commandFailed = cover.id;
      const latest = this.hass?.states[cover.id];
      const reported = latest && blindStatus(latest).position;
      if (slider?.isConnected && reported !== undefined) slider.value = String(reported);
    }
  }

  protected render() {
    const hass = this.hass;
    const cfg = this._config;
    if (!hass || !cfg) return nothing;
    const entityView = cfg.view === "entities";
    const matchesState = buildStatePredicate(hass, cfg);
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, this._language);
    const rooms: Tile[] = (this._rooms ?? []).flatMap((room) => {
      const name = room.name ?? this._t("blinds_overview_unassigned");
      const covers = room.entities.flatMap((id) => {
        const entity = hass.states[id];
        if (!entity || !matchesState(id)) return [];
        return [{ id, entity, name: entity.attributes.friendly_name ?? id, area: name, ...blindStatus(entity) }];
      }).sort(byName);
      return covers.length ? [{ key: `room:${room.areaId ?? ""}`, name, icon: room.icon, covers }] : [];
    });
    const covers = rooms.flatMap((room) => room.covers);
    const tiles = (entityView ? covers.map((cover): Tile => ({
      key: cover.id, name: cover.name, icon: cover.entity.attributes.icon, covers: [cover],
    })) : rooms).sort(byName);
    const open = covers.filter((cover) => cover.open).length;
    const popupTile = tiles.find((tile) => tile.key === this._popup?.key);
    const accent = cfg.accent_color ? resolveThemeColor(cfg.accent_color) : DEFAULT_COVER_ACCENT;
    const { textColorCss, secondaryTextColorCss, cardBackgroundCss } = resolveCommonColors(cfg);
    const vars = buildCssVars({
      "m3p-text": textColorCss, "m3p-secondary-text": secondaryTextColorCss,
    });
    const radius = resolveCornerRadius(cfg.radius ?? DEFAULT_LIGHTS_OVERVIEW_RADIUS, cfg.corners);
    return html`
      <ha-card class=${shouldAnimate(cfg.animation) ? "" : "no-animations"} style=${`${vars} border-radius: ${radius};`}>
        <div class="card-inner ${glassCardClass(cfg.glass_background)}"
          style=${`border-radius: ${radius};${cardBackgroundCss ? ` background: ${cardBackgroundCss};` : ""}`}>
          ${cfg.show_header === false ? nothing : renderLevelHeader({
            host: this, icon: cfg.icon || BLINDS_ICON, name: cfg.name || this._t("blinds_overview_name"), accent,
            count: covers.length ? open : undefined, unit: this._t("level_open"), summary: this._count(open, covers.length),
          })}
          ${tiles.length ? html`<div class="room-grid">
            ${repeat(tiles, (tile) => tile.key, (tile) => this._renderTile(tile, entityView, accent))}
          </div>` : this._rooms ? html`<div class="empty-state">${this._t(this._discoveryFailed ? "blinds_overview_discovery_failed" : "blinds_overview_empty")}</div>` : nothing}
        </div>
        ${popupTile ? renderPopupDialog({
          title: popupTile.name,
          content: html`<div class="blind-list">${repeat(popupTile.covers, (cover) => cover.id, (cover) => this._renderControls(cover))}</div>`,
          closeLabel: this._t("dialog_close"),
          onClose: () => this._closePopup(),
          onBackdropClick: (event) => {
            if (this._popup && shouldCloseOnBackdropClick(event, this._popup.openedAt)) this._closePopup();
          },
        }) : nothing}
      </ha-card>`;
  }

  private _renderTile(tile: Tile, entityView: boolean, accent: string) {
    const openCount = tile.covers.filter((cover) => cover.open).length;
    const total = tile.covers.length;
    const cover = entityView ? tile.covers[0] : undefined;
    const reachable = tile.covers.filter((item) => item.status !== "cover_status_unavailable");
    const label = cover ? this._status(cover) : reachable.length ? this._count(openCount, total) : this._t("cover_status_unavailable");
    // How far open the tile is as a whole. A blind that reports no position
    // counts as fully open or fully closed.
    const reported = reachable.length
      ? Math.round(reachable.reduce((sum, item) => sum + (item.position ?? (item.open ? 100 : 0)), 0) / reachable.length)
      : 0;
    const level = this._tileDrag.level(tile.key, reported);
    const open = level === reported ? openCount > 0 : level > 0;
    const hasPosition = level !== reported || reachable.some((item) => item.position !== undefined);
    const value = hasPosition ? `${level}%`
      : this._t(reachable.length ? open ? "cover_status_open" : "cover_status_closed" : "cover_status_unavailable");
    const ariaLabel = `${tile.name}: ${label}`;
    const popup = (opener?: HTMLElement) => { this._popup = { key: tile.key, openedAt: Date.now(), opener }; };
    const showControls = (event: Event) => popup(event.currentTarget as HTMLElement);

    const action = roomBlindAction(this.hass?.states ?? {}, tile.covers.map((item) => item.id));
    const actionLabel = this._t(action?.service === "close_cover" ? "blinds_overview_close_room" :
      action ? "blinds_overview_open_room" : "blinds_overview_no_room_action").replace("{room}", tile.name);
    const controlsLabel = this._t("blinds_overview_room_controls").replace("{room}", tile.name);
    const activate = () => entityView ? popup(this._pressStart?.opener) : this._toggleRoom(tile);
    const movable = this._movable(tile);
    const tap = this._gesture.listeners({
      onTap: activate,
      onHold: () => popup(this._pressStart?.opener),
      onPressChange: (pressed) => { this._pressedKey = pressed ? tile.key : undefined; },
    });
    // Only on release: a motor sent a new target five times a second would
    // stutter, or drop most of them.
    const gesture = movable.length ? this._tileDrag.listeners({
      key: tile.key, level, commit: (position) => this._setPosition(tile, movable, position),
      busy: () => movable.some((id) => ["opening", "closing"].includes(this.hass?.states[id]?.state ?? "")),
    }, tap) : tap;
    const shield = movable.length ? stopSwipe : nothing;
    const touchEnd = (event: Event) => {
      // The hold opens the controls under the finger. Letting go must not
      // count as a tap on whatever slider or button is there now.
      if (this._popup && event.cancelable) event.preventDefault();
      if (movable.length) stopSwipe(event);
    };
    return html`
      <div class="room-actions">
        <button type="button" class="room-tile room-open ${open ? "is-on" : ""} ${reachable.length ? "" : "unavailable"}
            ${this._pressedKey === tile.key ? "pressed" : ""} ${movable.length ? "draggable" : ""} ${this._tileDrag.dragging(tile.key) ? "dragging" : ""}"
          style=${levelTileStyle(this, { color: open ? accent : LIGHTS_OVERVIEW_COLOR_OFF, on: open, level })}
          aria-label=${entityView ? ariaLabel : `${actionLabel}. ${label}`}
          title=${entityView ? ariaLabel : `${actionLabel} · ${this._t("blinds_overview_hold_hint")}`}
          aria-haspopup=${entityView ? "dialog" : nothing}
          @pointerdown=${(event: PointerEvent) => {
            if (!event.isPrimary || event.button !== 0) return;
            this._pressStart = { x: event.clientX, y: event.clientY, opener: event.currentTarget as HTMLElement };
            gesture["@pointerdown"](event);
          }}
          @pointermove=${(event: PointerEvent) => {
            if (!event.isPrimary || !this._pressStart) return;
            gesture["@pointermove"](event);
            if (this._tileDrag.dragging(tile.key)) return;
            const { x, y } = this._pressStart;
            if (Math.abs(event.clientX - x) > 16 || Math.abs(event.clientY - y) > 16) this._cancelPress();
          }}
          @pointerup=${(event: PointerEvent) => {
            if (!event.isPrimary || event.button !== 0 || !this._pressStart) return;
            gesture["@pointerup"](event);
            this._pressStart = undefined;
          }}
          @pointercancel=${(event: PointerEvent) => {
            gesture["@pointercancel"](event);
            this._cancelPress();
          }}
          @pointerleave=${(event: PointerEvent) => {
            if (event.pointerType === "mouse" && !this._tileDrag.dragging(tile.key)) this._cancelPress();
          }}
          @contextmenu=${gesture["@contextmenu"]}
          @touchstart=${shield} @touchmove=${shield} @touchend=${touchEnd}
          @mousedown=${shield} @mousemove=${shield} @mouseup=${shield}
          @click=${(event: MouseEvent) => {
            if (event.detail !== 0) return;
            if (entityView) showControls(event);
            else this._toggleRoom(tile);
          }}>${renderLevelContent({
            icon: tile.icon || BLINDS_ICON, name: tile.name, value, edge: "slats",
            sub: cover ? cover.area : total > LEVEL_DOTS_MAX ? `${openCount}/${total}` : undefined, dots: { on: openCount, total },
          })}</button>
        ${entityView ? nothing : html`<button type="button" class="room-controls" aria-label=${controlsLabel} title=${controlsLabel}
          aria-haspopup="dialog" @click=${showControls}><ha-icon icon="mdi:tune-variant"></ha-icon></button>`}
        ${this._roomCommandFailed === tile.key ? html`<div class="blind-status room-error" role="alert">${this._t("blinds_overview_command_failed")}</div>` : nothing}
      </div>`;
  }

  private _status(cover: Cover): string {
    const state = this._t(cover.status);
    return cover.position === undefined ? state : `${state} · ${cover.position}%`;
  }

  private _renderControls(cover: Cover) {
    const position = cover.position;
    const controls = DIRECTIONS.filter(([command]) => canControlBlind(cover.entity, command));
    return html`<div class="blind-row">
      <div class="blind-row-top">
        <div><div class="blind-name">${cover.name}</div><div class="blind-status">${this._status(cover)}</div></div>
        ${controls.length ? html`<div class="blind-actions">
          ${controls.map(([command, key, icon]) => html`
            <button type="button" aria-label=${`${this._t(key)}: ${cover.name}`} title=${this._t(key)}
              @click=${() => this._command(cover, command)}><ha-icon icon=${icon}></ha-icon></button>`)}
        </div>` : nothing}
      </div>
      ${position !== undefined && canControlBlind(cover.entity, "set_cover_position") ? html`
        <input type="range" min="0" max="100" step="1" .value=${String(position)}
          aria-label=${`${this._t("blinds_overview_position")}: ${cover.name}`}
          @change=${(event: Event) => this._command(cover, "set_cover_position", event.currentTarget as HTMLInputElement)}>` : nothing}
      ${this._commandFailed === cover.id ? html`<div class="blind-status" role="alert">${this._t("blinds_overview_command_failed")}</div>` : nothing}
    </div>`;
  }

  static styles = [glassCardStyles, popupCardStyles, levelTileStyles, css`
    .room-actions { position: relative; min-width: 0; }
    /* Holding the tile opens the same controls. This is the way in for a
       keyboard or a screen reader, so it only takes up room when focused. */
    .room-controls {
      position: absolute;
      inset-block-start: 0;
      inset-inline-end: 0;
      display: grid;
      place-items: center;
      width: ${HEIGHT.toggle}px;
      height: ${LEVEL_TILE_HEIGHT}px;
      padding: 0;
      border: 0;
      border-radius: ${LEVEL_TILE_RADIUS_ON}px;
      background: var(--card-background-color);
      color: var(--m3p-text);
      cursor: pointer;
    }
    .room-controls:not(:focus-visible) { width: 1px; height: 1px; opacity: 0; overflow: hidden; }
    .room-controls ha-icon { --mdc-icon-size: 18px; }
    .room-controls:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -3px; }
    .room-error { margin: 4px 8px 0; }
    .blind-list { display: grid; gap: ${SPACING.rowGap}px; padding: 8px; color: var(--primary-text-color); }
    .blind-row {
      background: color-mix(in srgb, var(--primary-text-color) 6%, var(--card-background-color));
      border-radius: ${RADIUS.row}px;
      padding: 10px 12px;
    }
    .blind-row-top { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
    .blind-name { font-weight: 500; overflow-wrap: anywhere; }
    .blind-status { color: var(--secondary-text-color); font-size: 12px; }
    .blind-actions { display: flex; gap: ${SPACING.segmentGap}px; }
    .blind-actions button {
      min-width: ${HEIGHT.toggle}px;
      min-height: ${HEIGHT.toggle}px;
      border: 0;
      border-radius: 999px;
      cursor: pointer;
      background: color-mix(in srgb, var(--primary-text-color) 10%, transparent);
      color: var(--primary-text-color);
    }
    .blind-actions button:focus-visible, input:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
    input[type="range"] { display: block; box-sizing: border-box; width: 100%; min-height: 30px; margin: 4px 0 0; accent-color: var(--primary-color); }
  `];
}

declare global {
  interface HTMLElementTagNameMap { "m3-blinds-overview-card": M3BlindsOverviewCard; }
}

const w = window as unknown as { customCards: Array<Record<string, unknown>> };
w.customCards = w.customCards || [];
w.customCards.push({
  type: "m3-blinds-overview-card", name: "M3 Blinds Overview Card", preview: false,
  description: "A Material 3 overview of blinds with controls by area or individual cover.",
  documentationURL: "https://github.com/Milli42/m3-cards",
});
console.info(`M3-BLINDS-OVERVIEW-CARD v${CARD_VERSION}`);
