import { LitElement, html, css, nothing, unsafeCSS, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type {
  HaActionConfig,
  HassEntity,
  HomeAssistant,
  LovelaceCard,
  LovelaceCardEditor,
  LovelaceGridOptions,
  M3OpeningsCardConfig,
} from "./types";
import {
  DEFAULT_OPENINGS_COLD_BELOW,
  DEFAULT_OPENINGS_MAX_CHIPS,
  DEFAULT_OPENINGS_RADIUS,
  DEFAULT_OPENINGS_WARN_AFTER_MIN,
  LEVEL_GRID_GAP,
  OPENINGS_COLOR_CLOSED,
  OPENINGS_COLOR_MISSING,
  OPENINGS_COLOR_OPEN,
  OPENINGS_COLOR_WARN,
  OPENINGS_HISTORY_DAYS,
  OPENINGS_ICON_WELL,
  OPENINGS_MOTION,
  OPENINGS_OPEN_TINT,
  OPENINGS_PENDING_MS,
  OPENINGS_SWITCH_TINT,
  OPENINGS_TILE_HEIGHT,
  OPENINGS_TILE_TINT,
  resolveCornerRadius,
  CARD_VERSION,
} from "./const";
import { localize, type TranslationKey } from "./localize";
import { shouldAnimate, STANDARD_EASING } from "./shared/animation";
import { activateOnKey } from "./shared/a11y";
import { levelTileStyles, renderLevelHeader } from "./shared/level-tile";
import { buildCssVars, foregroundColor, foregroundOn, inkOn, onLightSurface, resolveCommonColors, resolveThemeColor, tintOn } from "./shared/color-config";
import { glassCardClass, glassCardStyles } from "./shared/glass-card";
import { discoveryChangeMatters, hassChangeMatters } from "./shared/should-update";
import { runHaAction } from "./shared/actions";
import { openEntityDetail } from "./shared/entity-detail";
import { easeFoldHeight } from "./shared/fold-arrow";
import { playKeyed, snapshotKeyed, type MotionSnapshot } from "./shared/keyed-motion";
import { formatClock } from "./shared/formatting";
import { areaInfo, deduplicateOpeningEntities, discoverOpeningEntities } from "./shared/ha-registry";
import { TemplatedCard } from "./shared/templated-card";
import { VisibleTicker } from "./shared/visible-ticker";
import { fetchRealChanges, formatHeldFor, type RealChange } from "./shared/state-since";
import {
  hasOutdoorWarning,
  latestClosed,
  normalizeEntries,
  numericState,
  openingIcon,
  openingKind,
  openingStatus,
  openingWarning,
  pairDoorSensors,
  resolveEntries,
  sortOpen,
  type OpeningEntryConfig,
  type OpeningStatus,
} from "./shared/openings";

const MISSING_STATES = new Set(["unavailable", "unknown", ""]);

const capitalize = (text: string): string => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** "1 h 19 min", with the lesser half marked so a narrow tile can leave it out. */
const renderDuration = (duration: string) => {
  const parts = /^(\d+\D*?)([\s\u202f]\d.*)$/.exec(duration);
  return parts ? html`${parts[1]}<span class="fine">${parts[2]}</span>` : duration;
};

interface OpeningRow {
  entry: OpeningEntryConfig;
  entity?: HassEntity;
  name: string;
  status: OpeningStatus;
  /** When the current state really began, if known. */
  since?: number;
  /** The state has held longer than the history the card reads. */
  older: boolean;
  /** On a lock or cover: the sensor that tells whether its door stands open. */
  door?: OpeningRow;
}

/** What the card as a whole says: something open, all closed, or closed but not all answering. */
type Summary = "open" | "clear" | "incomplete" | "empty";

/**
 * Windows and doors. Two jobs, kept apart. What stands open leads, a tile each
 * with how long it has been, longest first, and a warning when it has been too
 * long on a cold day. A lock, garage door or gate among them has a switch to
 * close it. Everything closed folds into one line; unfolded, it starts with
 * the locks and covers together, each with its switch, and then the windows. A sensor that does not
 * answer is shown as such and never counted as closed.
 */
console.info(
  `%c M3-OPENINGS-CARD %c v${CARD_VERSION} `,
  "color: #222; background: #f0c46e; font-weight: 700; border-radius: 4px 0 0 4px;",
  "color: #f0c46e; background: #222; font-weight: 700; border-radius: 0 4px 4px 0;",
);

@customElement("m3-openings-card")
export class M3OpeningsCard extends TemplatedCard(LitElement) implements LovelaceCard {
  @property({ attribute: false }) public hass?: HomeAssistant;
  @state() private _config?: M3OpeningsCardConfig;
  @state() private _discovered?: string[];
  @state() private _now = Date.now();
  @state() private _closedOpen = false;
  private readonly _pendingActions = new Map<string, { lastChanged: string; timer?: ReturnType<typeof setTimeout> }>();
  private _registry?: HomeAssistant["entities"];
  /** From the recorder, per entity, for the readings in `_historyKey`. */
  @state() private _history = new Map<string, RealChange>();
  private _historyKey = "";
  private _historyFetching = "";
  private _discoverKey = "";
  private _layoutKey?: string;
  private _easeFrom = 0;
  private _motion?: MotionSnapshot;
  private readonly _ticker = new VisibleTicker(this, (now) => {
    this._now = now;
  });

  public static async getConfigElement(): Promise<LovelaceCardEditor> {
    await import("./m3-openings-card-editor");
    return document.createElement("m3-openings-card-editor") as unknown as LovelaceCardEditor;
  }

  public static getStubConfig(): M3OpeningsCardConfig {
    return { type: "custom:m3-openings-card", auto_discover: true };
  }

  public setConfig(config: M3OpeningsCardConfig): void {
    if (!config) throw new Error("m3-openings-card: invalid config");
    // As on the battery card: no list means "find them", a list means "these".
    this._config = {
      glass_background: true,
      animation: "auto",
      auto_discover: !config.entities?.length,
      ...config,
    };
    this._discoverKey = "";
    this._discovered = undefined;
    this._closedOpen = false;
  }

  public getCardSize(): number {
    return 3;
  }

  public getGridOptions(): LovelaceGridOptions {
    return { columns: 12, min_columns: 6, rows: "auto" };
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this._ticker.connect();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._ticker.disconnect();
    for (const action of this._pendingActions.values()) clearTimeout(action.timer);
    this._pendingActions.clear();
  }

  private get _language(): string {
    return this.hass?.locale?.language ?? this.hass?.language ?? "en";
  }

  private _t(key: TranslationKey): string {
    return localize(key, this._language);
  }

  // ---- which sensors --------------------------------------------------------

  private get _entries(): OpeningEntryConfig[] {
    const cfg = this._config;
    if (!cfg) return [];
    return resolveEntries(normalizeEntries(cfg.entities), this._discovered ?? (cfg.auto_discover ? [] : undefined));
  }

  private _maybeDiscover(): void {
    const cfg = this._config;
    const hass = this.hass;
    if (!hass || !cfg) return;
    const manualIds = normalizeEntries(cfg.entities).map((entry) => entry.entity);
    const key = JSON.stringify(cfg.auto_discover ? Object.keys(hass.states).length : manualIds);
    if (key === this._discoverKey && this._registry === hass.entities) return;
    this._discoverKey = key;
    this._registry = hass.entities;

    const request = cfg.auto_discover
      ? discoverOpeningEntities(hass, {
          includeAreas: cfg.include_area,
          includeLabels: cfg.include_label,
          excludeEntities: cfg.exclude_entities,
          includeCovers: cfg.include_covers,
          includeLocks: cfg.include_locks,
        })
      : deduplicateOpeningEntities(hass, manualIds);
    request
      .then((ids) => {
        if (cfg === this._config && key === this._discoverKey && hass.entities === this._registry) this._discovered = ids;
      })
      .catch((e) => console.error("m3-openings-card: discovery failed", e));
  }

  private _watched(): (string | undefined)[] {
    return [...this._entries.map((e) => e.entity), this._config?.outdoor_temperature];
  }

  protected shouldUpdate(changed: PropertyValues): boolean {
    if (changed.size > 1 || !changed.has("hass")) return true;
    const previous = changed.get("hass") as HomeAssistant | undefined;
    if (previous?.entities !== this.hass?.entities || previous?.areas !== this.hass?.areas) return true;
    return this._config?.auto_discover
      ? discoveryChangeMatters(changed, this.hass, this._watched())
      : hassChangeMatters(changed, this.hass, this._watched());
  }

  // ---- since when -----------------------------------------------------------

  /**
   * Asks the recorder when each sensor really took its state, whenever one of
   * them changes or Home Assistant restarts. A restart rewrites every state
   * with a new last_changed: without this, every window would read "open for
   * 2 min" afterwards, and the cold warning would wait another quarter hour.
   */
  private _fetchHistory(): void {
    if (!this.hass?.callWS) return;
    const readings = this._entries
      .map((e) => this.hass!.states[e.entity])
      .filter((s): s is HassEntity => !!s && !MISSING_STATES.has(s.state));
    const key = readings.map((s) => `${s.entity_id}|${s.state}|${s.last_changed}`).join(",");
    if (!key || key === this._historyKey || key === this._historyFetching) return;
    this._historyFetching = key;
    fetchRealChanges(this.hass, readings, OPENINGS_HISTORY_DAYS)
      .then((changes) => {
        if (this._historyFetching !== key) return;
        this._history = changes;
        this._historyKey = key;
      })
      .catch(() => {
        if (this._historyFetching !== key) return;
        this._historyKey = key;
        this._history = new Map();
      })
      .finally(() => {
        if (this._historyFetching === key) this._historyFetching = "";
      });
  }

  private _sinceOf(entity: HassEntity | undefined): { since?: number; older: boolean } {
    if (!entity) return { older: false };
    const lastChanged = Date.parse(entity.last_changed);
    const lc = Number.isFinite(lastChanged) ? lastChanged : undefined;
    const fresh = this._historyKey.includes(`${entity.entity_id}|${entity.state}|${entity.last_changed}`);
    const h = fresh ? this._history.get(entity.entity_id) : undefined;
    if (h?.older) return { older: true };
    // The history can only move "since" back, never later than Home Assistant says.
    if (h?.at !== undefined && (lc === undefined || h.at <= lc)) return { since: h.at, older: false };
    return { since: lc, older: false };
  }

  // ---- model ----------------------------------------------------------------

  private _rows(): OpeningRow[] {
    const states = this.hass?.states ?? {};
    return this._entries.map((entry) => {
      const entity = states[entry.entity];
      const status = openingStatus(entity);
      const name = entry.name ?? (entity?.attributes?.friendly_name as string | undefined) ?? entry.entity;
      return { entry, entity, name, status, ...this._sinceOf(entity) };
    });
  }

  /** The rows with each door's sensor folded into the lock or cover that operates it. */
  private _doors(rows: OpeningRow[]): OpeningRow[] {
    const pairs = pairDoorSensors(rows);
    const paired = new Set(pairs.values());
    return rows
      .filter((row) => !paired.has(row))
      .map((row) => {
        const door = pairs.get(row.entry.entity);
        if (!door) return row;
        // A locked door that stands open is open, whatever the lock says.
        const status = row.status === "closed" && door.status === "open" ? "open" : row.status;
        return { ...row, door, status };
      });
  }

  private _areaName(id: string): string | undefined {
    const hass = this.hass;
    type Entry = { area_id?: string | null; device_id?: string | null };
    const entry = hass?.entities?.[id] as Entry | undefined;
    const device = entry?.device_id ? (hass?.devices?.[entry.device_id] as Entry | undefined) : undefined;
    const area = entry?.area_id ?? device?.area_id;
    return hass && area ? areaInfo(hass, area)?.name : undefined;
  }

  private _summary(rows: OpeningRow[]): Summary {
    if (rows.length === 0) return "empty";
    if (rows.some((r) => r.status === "open")) return "open";
    if (rows.some((r) => r.status === "missing" || r.status === "jammed")) return "incomplete";
    return "clear";
  }

  // ---- lifecycle ------------------------------------------------------------

  protected willUpdate(changed: PropertyValues): void {
    if (changed.has("hass") || changed.has("_config")) this._maybeDiscover();
    if (changed.has("hass") || changed.has("_config") || changed.has("_discovered")) this._fetchHistory();
    // A window that opens or closes changes the layout: a row comes or goes,
    // a chip with it, the count, the height. Measured before, played after.
    const rows = this._rows();
    const key = [this._closedOpen, ...rows.map((r) => `${r.entry.entity}:${r.status}`)].join("|");
    if (this._layoutKey !== undefined && key !== this._layoutKey && shouldAnimate(this._config?.animation)) {
      const inner = this.renderRoot?.querySelector?.(".card-inner") as HTMLElement | null;
      this._easeFrom = inner?.offsetHeight ?? 0;
      this._motion = snapshotKeyed(inner);
    }
    this._layoutKey = key;
  }

  protected updated(changed: PropertyValues): void {
    super.updated?.(changed);
    if (this._easeFrom) {
      const inner = this.renderRoot.querySelector(".card-inner") as HTMLElement | null;
      easeFoldHeight(inner, this._easeFrom, shouldAnimate(this._config?.animation));
      playKeyed(inner, this._motion, OPENINGS_MOTION);
      this._easeFrom = 0;
      this._motion = undefined;
    }
  }

  // ---- actions --------------------------------------------------------------

  private _tap(entry: OpeningEntryConfig): void {
    if (!this.hass) return;
    const action: HaActionConfig = entry.tap_action ?? this._config?.tap_action ?? { action: "more-info" };
    runHaAction(this.hass, action, {
      source: this,
      entityId: entry.entity,
      fireMoreInfo: (id) => openEntityDetail(this, id),
      navigate: (path) => {
        window.history.pushState(null, "", path);
        this.dispatchEvent(new CustomEvent("location-changed", { bubbles: true, composed: true, detail: { replace: false } }));
      },
    });
  }

  /**
   * The switch on a lock or cover: to the left it is shut, to the right it is
   * open. It follows a garage door that reports its position on the way.
   */
  private _renderSwitch(row: OpeningRow) {
    const kind = openingKind(row.entry.entity);
    if (kind === "sensor") return nothing;
    const id = row.entry.entity;
    const state = row.entity?.state;
    const lastChanged = row.entity?.last_changed ?? "";
    const own = openingStatus(row.entity);
    const secure = own === "closed";
    const pending = !!row.entity && this._pendingActions.get(id)?.lastChanged === lastChanged;
    const moving = state === "closing" || state === "locking" || state === "opening" || state === "unlocking";
    const busy = moving || pending;
    const service = kind === "cover" ? (secure ? "open_cover" : "close_cover") : (secure ? "unlock" : "lock");
    const usable = (own === "open" || secure) && (!secure || this._config?.show_open_controls !== false);
    const target = moving ? state === "opening" || state === "unlocking" : pending ? secure : !secure;
    const reported: unknown = row.entity?.attributes.current_position;
    const place = own === "missing" || own === "jammed" ? 0.5
      : moving && typeof reported === "number" ? Math.min(1, Math.max(0, reported / 100))
        : target ? 1 : 0;
    const label = this._t(`openings_action_${service}`);
    return html`<button
      type="button"
      class="switch ${place > 0 && own !== "missing" ? "open" : ""} ${own === "jammed" ? "jammed" : ""} ${busy ? "busy" : ""}"
      style=${`--place: ${place};`}
      aria-label=${usable ? `${label}: ${row.name}` : row.name}
      title=${usable ? label : nothing}
      aria-busy=${String(busy)}
      ?disabled=${busy || !usable}
      @click=${(e: Event) => {
        e.stopPropagation();
        void this._callDeviceAction(id, kind, service, lastChanged);
      }}
    ><span class="track"><span class="thumb"><ha-icon icon=${own === "missing" || own === "jammed"
      ? "mdi:alert"
      : this._rowIcon(row, target)}></ha-icon></span></span></button>`;
  }

  private async _callDeviceAction(id: string, domain: "cover" | "lock", service: string, lastChanged: string): Promise<void> {
    const previous = this._pendingActions.get(id);
    if (!this.hass || previous?.lastChanged === lastChanged) return;
    clearTimeout(previous?.timer);
    const pending: { lastChanged: string; timer?: ReturnType<typeof setTimeout> } = { lastChanged };
    this._pendingActions.set(id, pending);
    this.requestUpdate();
    const clear = () => {
      if (this._pendingActions.get(id) !== pending) return;
      this._pendingActions.delete(id);
      this.requestUpdate();
    };
    try {
      await this.hass.callService(domain, service, { entity_id: id });
      if (this._pendingActions.get(id) === pending) pending.timer = setTimeout(clear, OPENINGS_PENDING_MS);
    } catch (e) {
      clear();
      console.error("m3-openings-card: device action failed", e);
    }
  }

  private _rowIcon(row: OpeningRow, open: boolean): string {
    return row.entry.icon ?? openingIcon(row.entity?.attributes.device_class, open, openingKind(row.entry.entity));
  }

  // ---- render ---------------------------------------------------------------

  protected render() {
    const cfg = this._config;
    if (!cfg || !this.hass) return nothing;

    const rows = this._doors(this._rows());
    const summary = this._summary(rows);
    const byName = (a: OpeningRow, b: OpeningRow) => a.name.localeCompare(b.name, this._language);
    const open = sortOpen(rows.filter((r) => r.status === "open"), this._language);
    const closed = rows.filter((r) => r.status === "closed");
    const jammed = rows.filter((r) => r.status === "jammed");
    const missing = rows.filter((r) => r.status === "missing").sort(byName);

    const isControl = (r: OpeningRow) => openingKind(r.entry.entity) !== "sensor";
    const listed = cfg.auto_discover ? undefined : rows;
    const controls = listed?.filter(isControl) ?? rows.filter(isControl).sort(byName);
    // A lock on its way stays on show until the bolt is out, or jams.
    const isShown = (r: OpeningRow) => r.status !== "closed" || r.entity?.state === "locking";
    const shownControls = controls.filter(isShown);
    const foldedControls = controls.filter((r) => !isShown(r));
    const openSensors = open.filter((r) => !isControl(r));
    const missingSensors = missing.filter((r) => !isControl(r));
    const shownMissing = missingSensors.slice(0, Math.max(0, cfg.max_chips ?? DEFAULT_OPENINGS_MAX_CHIPS));
    const byArea = (a: OpeningRow, b: OpeningRow) =>
      (this._areaName(a.entry.entity) ?? "\uffff").localeCompare(this._areaName(b.entry.entity) ?? "\uffff", this._language) || byName(a, b);
    const folded = [
      ...missingSensors.slice(shownMissing.length),
      ...closed.filter((r) => !isControl(r)).sort(byArea),
    ];

    const colorOpen = resolveThemeColor(cfg.color_open ?? OPENINGS_COLOR_OPEN);
    const colorWarn = resolveThemeColor(cfg.color_warn ?? OPENINGS_COLOR_WARN);
    const colorClosed = resolveThemeColor(cfg.color_closed ?? OPENINGS_COLOR_CLOSED);
    const tone =
      summary === "open" ? colorOpen : summary === "clear" ? colorClosed : OPENINGS_COLOR_MISSING;
    const { textColorCss, secondaryTextColorCss, cardBackgroundCss } = resolveCommonColors(cfg);
    // On a light theme these shares come out as solid blocks; half is plenty.
    const share = onLightSurface(this) ? 0.5 : 1;
    const openBg = tintOn(this, colorOpen, undefined, OPENINGS_OPEN_TINT * share);
    const closedTrack = tintOn(this, colorClosed, undefined, OPENINGS_SWITCH_TINT * share);

    const vars = buildCssVars({
      "m3p-text": textColorCss,
      "m3p-secondary-text": secondaryTextColorCss,
      "op-tile": tintOn(this, "var(--primary-text-color)", undefined, OPENINGS_TILE_TINT),
      "op-open": colorOpen,
      "op-open-on": inkOn(colorOpen, this),
      "op-open-bg": openBg,
      "op-open-ink": foregroundOn(colorOpen, openBg, 4.5, this),
      "op-warn": foregroundOn(colorWarn, openBg, 4.5, this),
      "op-warn-bg": colorWarn,
      "op-warn-on": inkOn(colorWarn, this),
      "op-closed": foregroundColor(this, colorClosed, 4.5),
      "op-closed-track": closedTrack,
      "op-closed-ink": foregroundOn(colorClosed, closedTrack, 3, this),
    });
    const radius = resolveCornerRadius(cfg.radius ?? DEFAULT_OPENINGS_RADIUS, cfg.corners);
    const subtitle = this._subtitle(summary, rows, closed, [...jammed, ...missing]);
    const unlockedOnly = open.length > 0 && open.every((r) => openingKind(r.entry.entity) === "lock" && r.door?.status !== "open");

    return html`
      <ha-card style=${`${vars} border-radius: ${radius};`}>
        <div
          class="card-inner ${glassCardClass(cfg.glass_background)} summary-${summary} ${shouldAnimate(cfg.animation) ? "" : "no-animations"}"
          style=${`border-radius: ${radius};${cardBackgroundCss ? ` background: ${cardBackgroundCss};` : ""}`}
        >
          ${renderLevelHeader({
            host: this,
            icon: this._headerIcon(summary, open[0]),
            name: cfg.title ?? this._t("openings_title"),
            accent: tone,
            summary: open.length ? `${open.length} ${this._t(unlockedOnly ? "openings_unlocked_unknown" : "openings_open_label")}, ${subtitle}` : subtitle,
            count: summary === "empty" || summary === "clear" ? undefined : open.length,
            unit: this._t(unlockedOnly ? "openings_unlocked_unknown" : "level_open"),
            status: summary === "clear" ? this._t(controls.length ? "openings_all_secure" : "openings_all_closed") : undefined,
          })}
          ${summary === "empty"
            ? html`<div class="empty-state">${subtitle}</div>`
            : html`
                ${openSensors.length || shownMissing.length
                  ? html`<div class="tiles" role="list">
                      ${openSensors.map((row) => this._renderSensor(row))}
                      ${shownMissing.map((row) => this._renderSensor(row))}
                    </div>`
                  : nothing}
                ${shownControls.length
                  ? html`<div class="tiles" role="list">${shownControls.map((row) => this._renderControl(row))}</div>`
                  : nothing}
                ${foldedControls.length || folded.length ? this._renderFold(foldedControls, folded, closed, summary) : nothing}
              `}
        </div>
      </ha-card>
    `;
  }

  private _headerIcon(summary: Summary, firstOpen: OpeningRow | undefined): string {
    if (this._config?.icon) return this._config.icon;
    if (summary === "clear") return "mdi:lock";
    if (firstOpen) return this._rowIcon(firstOpen, true);
    return "mdi:alert-circle-outline";
  }

  private _subtitle(summary: Summary, rows: OpeningRow[], closed: OpeningRow[], missing: OpeningRow[]): string {
    if (summary === "empty") return this._t("openings_none");
    if (summary === "clear") {
      const last = latestClosed(closed);
      if (!last?.since) return this._t("openings_all_closed_sub").replace("{n}", String(closed.length));
      const time = formatClock(new Date(last.since).toISOString(), this._language, this._now) ?? "";
      return this._t(openingKind(last.entry.entity) === "lock" ? "openings_last_unlocked" : "openings_last_opened").replace("{name}", last.name).replace("{time}", time);
    }
    const base = this._t("openings_closed_of")
      .replace("{closed}", String(closed.length))
      .replace("{total}", String(rows.length));
    const unavailable = missing.filter((r) => r.status === "missing").length;
    const jammed = missing.length - unavailable;
    return [
      base,
      unavailable ? this._t("openings_missing_n").replace("{n}", String(unavailable)) : "",
      jammed ? this._t("openings_jammed_n").replace("{n}", String(jammed)) : "",
    ].filter(Boolean).join(" · ");
  }

  /**
   * How long: in full for screen readers, and as short as a half-width tile
   * needs it; and the minutes the warning compares.
   */
  private _openFor(row: OpeningRow): { text: string; short: string; minutes: number } {
    const state = row.entity?.state;
    if (state === "opening" || state === "closing" || state === "unlocking") {
      const text = this._t(`openings_state_${state}`);
      return { text, short: text, minutes: 0 };
    }
    const lock = openingKind(row.entry.entity) === "lock";
    if (row.older) {
      const days = String(OPENINGS_HISTORY_DAYS);
      return {
        text: this._t(lock ? "openings_unlocked_older" : "openings_open_older").replace("{d}", days),
        short: this._t("openings_older_short").replace("{d}", days),
        minutes: Number.POSITIVE_INFINITY,
      };
    }
    if (row.since === undefined) {
      const text = this._t(lock ? "openings_unlocked_unknown" : "openings_open_unknown");
      return { text, short: text, minutes: 0 };
    }
    const ms = this._now - row.since;
    if (ms < 60_000) {
      const text = this._t(lock ? "openings_unlocked_just_now" : "openings_open_just_now");
      return { text, short: text, minutes: 0 };
    }
    const duration = formatHeldFor(row.since, this._now, this._language);
    return {
      text: this._t(lock ? "openings_unlocked_since" : "openings_open_since").replace("{duration}", duration),
      short: duration.replace(/(\d) (?=\D)/g, "$1\u202f"),
      minutes: ms / 60_000,
    };
  }

  private _outdoor(): { value?: number; label?: string; configured: boolean } {
    const id = this._config?.outdoor_temperature;
    if (!id) return { configured: false };
    const entity = this.hass?.states[id];
    const value = numericState(entity);
    if (value === undefined) return { configured: true };
    const unit = (entity?.attributes?.unit_of_measurement as string | undefined) ?? "";
    const n = new Intl.NumberFormat(this._language, { maximumFractionDigits: 0 }).format(value);
    return { value, label: unit ? `${n} ${unit}` : n, configured: true };
  }

  /** The warning a tile carries, and the outdoor reading that goes with it. */
  private _warning(row: OpeningRow, minutes: number): { highlight: boolean; cold: string } {
    const cfg = this._config!;
    const outdoor = this._outdoor();
    const sensor = openingKind(row.entry.entity) === "sensor";
    const coldWarning = hasOutdoorWarning(row.entry.entity, row.entity?.attributes.device_class);
    if (!sensor && !coldWarning) return { highlight: false, cold: "" };
    const warn = openingWarning({
      openMinutes: minutes,
      warnAfterMinutes: cfg.warn_after_minutes ?? DEFAULT_OPENINGS_WARN_AFTER_MIN,
      outdoor: coldWarning ? outdoor.value : undefined,
      hasOutdoorSensor: coldWarning && outdoor.configured,
      coldBelow: cfg.cold_below ?? DEFAULT_OPENINGS_COLD_BELOW,
    });
    return { highlight: warn.highlight, cold: (warn.pill && outdoor.label) || "" };
  }

  /** A tile: the body opens details, a switch beside it is a control of its own. */
  private _renderTile(row: OpeningRow, tile: {
    label: string; classes?: string; lead?: TemplateResult; sub?: string | TemplateResult; trailing?: TemplateResult | typeof nothing;
  }) {
    const tap = () => this._tap(row.entry);
    return html`<div class="tile ${tile.classes ?? ""}" role="listitem" data-motion-key=${row.entry.entity}>
      <div class="body" role="button" tabindex="0" aria-label=${tile.label} title=${tile.label} @click=${tap} @keydown=${activateOnKey(tap)}>
        ${tile.lead ?? nothing}
        <span class="text">
          <span class="name">${row.name}</span>
          ${tile.sub ? html`<span class="sub">${tile.sub}</span>` : nothing}
        </span>
      </div>
      ${tile.trailing ?? nothing}
    </div>`;
  }

  /** A lock, garage door or gate. The switch carries the icon, so there is no second one. */
  private _renderControl(row: OpeningRow) {
    const lock = openingKind(row.entry.entity) === "lock";
    const state = row.entity?.state;
    const doorOpen = row.door?.status === "open";
    // The door standing open is the news, and the lock on it the detail.
    const open = doorOpen ? row.door! : row;
    let text: string | TemplateResult;
    let label: string;
    let warning = { highlight: false, cold: "" };
    if (row.status === "open") {
      const held = this._openFor(open);
      warning = this._warning(open, held.minutes);
      // "Opening" or "just unlocked": there is no time to give yet.
      text = !held.minutes
        ? capitalize(held.text)
        : html`<span class="word">${this._t(lock && !doorOpen ? "openings_unlocked_short" : "openings_open_short").replace("{duration}", "")}</span>${renderDuration(held.short)}`;
      label = held.text;
    } else {
      text = label = this._t(
        row.status === "missing" ? "openings_state_missing"
          : row.status === "jammed" ? "openings_state_jammed"
            : state === "locking" ? "openings_state_locking" : lock ? "openings_state_locked" : "openings_state_closed",
      );
    }
    return this._renderTile(row, {
      classes: `control ${row.status}`,
      label: [row.name, label, warning.cold && this._t("openings_outdoor").replace("{t}", warning.cold)].filter(Boolean).join(", "),
      sub: html`<span class=${warning.highlight ? "warn" : ""}>${text}${warning.cold ? ` · ${warning.cold}` : ""}</span>`,
      trailing: this._renderSwitch(row),
    });
  }

  /** A window or door sensor: standing open, not answering, or in the unfolded list. */
  private _renderSensor(row: OpeningRow) {
    const open = row.status === "open";
    const missing = row.status === "missing";
    const area = this._areaName(row.entry.entity);
    // A name that says the room already does not need it said again.
    const room = area && !row.name.toLowerCase().includes(area.toLowerCase()) ? area : "";
    const { text, short, minutes } = open ? this._openFor(row) : { text: "", short: "", minutes: 0 };
    const { highlight, cold } = open ? this._warning(row, minutes) : { highlight: false, cold: "" };
    const label = open
      ? [row.name, area, text, cold && this._t("openings_outdoor").replace("{t}", cold)].filter(Boolean).join(", ")
      : [this._t(missing ? "openings_chip_missing" : "openings_chip_closed").replace("{name}", row.name), area].filter(Boolean).join(", ");
    const time = missing ? this._t("openings_state_missing") : short;
    return this._renderTile(row, {
      classes: row.status,
      label,
      lead: html`<span class="well"><ha-icon icon=${missing ? "mdi:alert-circle-outline" : this._rowIcon(row, open)}></ha-icon></span>`,
      sub: open || missing || room
        ? html`${time ? html`<span class=${highlight ? "warn" : ""}>${time}${cold ? ` · ${cold}` : ""}</span>` : nothing}${room ? html`<span class="room">${room}</span>` : nothing}`
        : undefined,
    });
  }

  /** Everything closed as one line. It opens to the locks and covers, then the windows. */
  private _renderFold(controls: OpeningRow[], sensors: OpeningRow[], closed: OpeningRow[], summary: Summary) {
    const hiddenMissing = sensors.filter((r) => r.status === "missing").length;
    const closedCount = controls.length + sensors.length - hiddenMissing;
    const text = [
      closedCount ? this._t(summary === "clear" ? "openings_all_closed_sub" : "openings_more_closed_n").replace("{n}", String(closedCount)) : "",
      hiddenMissing ? this._t("openings_missing_n").replace("{n}", String(hiddenMissing)) : "",
    ].filter(Boolean).join(" · ");
    const last = summary === "clear" && latestClosed(closed)?.since ? this._subtitle(summary, [], closed, []) : "";
    return html`<div class="fold-wrap" data-motion-key="fold">
      <button
        type="button"
        class="fold"
        aria-expanded=${String(this._closedOpen)}
        aria-label=${`${text}, ${this._t(this._closedOpen ? "openings_hide" : "openings_show")}`}
        @click=${() => (this._closedOpen = !this._closedOpen)}
      >
        <ha-icon icon=${closedCount ? "mdi:check" : "mdi:alert-circle-outline"}></ha-icon>
        <span class="fold-text">${text}</span>
        <span class="fold-last">${last}</span>
        <ha-icon class="chevron" icon="mdi:chevron-down"></ha-icon>
      </button>
    </div>
    ${this._closedOpen
      ? html`${controls.length
            ? html`<div class="tiles" role="list">${controls.map((row) => this._renderControl(row))}</div>`
            : nothing}
          ${sensors.length
            ? html`<div class="tiles quiet" role="list">${sensors.map((row) => this._renderSensor(row))}</div>`
            : nothing}`
      : nothing}`;
  }

  static styles = [
    glassCardStyles,
    levelTileStyles,
    css`
      .card-inner {
        position: relative;
      }

      .tiles {
        display: grid;
        /* Never more than two, so an odd one out can take the full row. */
        grid-template-columns: repeat(auto-fit, minmax(max(132px, 40%), 1fr));
        gap: ${LEVEL_GRID_GAP}px;
      }

      .tiles:not(.quiet) > .tile:last-child:nth-child(odd) {
        grid-column: 1 / -1;
      }

      .tile {
        display: flex;
        align-items: center;
        min-width: 0;
        min-height: ${OPENINGS_TILE_HEIGHT}px;
        border-radius: 18px;
        background: var(--op-tile);
        container: op-tile / inline-size;
        transition: background-color 400ms ease;
      }

      .tile.open {
        background: var(--op-open-bg);
      }

      .body {
        display: flex;
        align-items: center;
        gap: 9px;
        flex: 1;
        min-width: 0;
        align-self: stretch;
        padding: 6px 8px 6px 14px;
        border-radius: inherit;
        cursor: pointer;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
        -webkit-tap-highlight-color: transparent;
        transition: opacity 150ms ease;
      }

      .body:active {
        opacity: 0.65;
      }

      .well + .text {
        flex: 1;
      }

      .tile:not(.control) .body {
        padding-inline-start: 10px;
      }

      .text {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }

      /* A name too long for the tile takes a second line rather than losing its end. */
      .name,
      .sub {
        display: -webkit-box;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        overflow: hidden;
        overflow-wrap: anywhere;
      }

      .control .sub {
        display: block;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      /* The dot before the room hangs in the space after the time. When the room
         wraps to a line of its own the dot falls outside the tile's text and is
         clipped, so no line starts or ends with one. */
      .tile:not(.control) .sub {
        display: flex;
        flex-wrap: wrap;
      }

      .sub > span:first-child:not(.room, :last-child) {
        flex-shrink: 0;
        padding-inline-end: 11px;
        white-space: nowrap;
      }

      .room {
        max-width: calc(100% + 11px);
        margin-inline-start: -11px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .room::before {
        content: "·";
        display: inline-block;
        width: 11px;
        text-align: center;
      }

      .name {
        font-size: 13.5px;
        font-weight: 600;
        line-height: 17px;
        letter-spacing: -0.1px;
        color: var(--m3p-text);
      }

      .sub {
        font-size: 12px;
        font-weight: 500;
        line-height: 15px;
        letter-spacing: -0.1px;
        color: color-mix(in srgb, var(--m3p-secondary-text) 70%, transparent);
      }

      .open .sub {
        color: var(--op-open-ink);
      }

      .sub .warn {
        font-weight: 700;
        color: var(--op-warn);
      }

      .jammed .sub {
        color: var(--op-warn);
      }

      @container op-tile (max-width: 190px) {
        .control .fine {
          display: none;
        }
      }

      @container op-tile (max-width: 155px) {
        .control .word {
          display: none;
        }

        .control .fine {
          display: inline;
        }

        .control .body {
          padding-inline: 11px 2px;
        }
      }

      .tile.missing {
        opacity: 0.7;
      }

      /* ---- open windows and doors ---- */
      .well {
        position: relative;
        display: grid;
        place-items: center;
        flex-shrink: 0;
        width: ${OPENINGS_ICON_WELL}px;
        height: ${OPENINGS_ICON_WELL}px;
        border-radius: 50%;
        color: color-mix(in srgb, var(--m3p-secondary-text) 70%, transparent);
      }

      .well ha-icon {
        --mdc-icon-size: 18px;
        display: flex;
      }

      .open .well {
        background: var(--op-open);
        color: var(--op-open-on);
      }

      /* A slow ring going out from what stands open. */
      .open .well::before {
        content: "";
        position: absolute;
        inset: 0;
        border-radius: 50%;
        border: 2px solid var(--op-open);
        opacity: 0;
        animation: op-ring 3s ${unsafeCSS(STANDARD_EASING)} infinite;
      }

      @keyframes op-ring {
        0% {
          opacity: 0.7;
          transform: scale(1);
        }
        60%,
        100% {
          opacity: 0;
          transform: scale(1.45);
        }
      }

      /* ---- the switch on locks, garage doors and gates ---- */
      .switch {
        flex-shrink: 0;
        align-self: stretch;
        display: grid;
        place-items: center;
        min-height: 44px;
        padding: 0 9px 0 4px;
        border: 0;
        background: none;
        cursor: pointer;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
      }

      .switch:disabled {
        cursor: default;
      }

      .track {
        display: block;
        box-sizing: border-box;
        width: 52px;
        height: 32px;
        padding: 3px;
        border-radius: 16px;
        background: var(--op-closed-track);
        transition: background-color 400ms ease;
      }

      .switch.open .track {
        background: color-mix(in srgb, var(--op-open) 35%, var(--op-open-bg));
      }

      .thumb {
        position: relative;
        display: grid;
        place-items: center;
        width: 26px;
        height: 26px;
        border-radius: 50%;
        background: var(--op-closed-ink);
        color: var(--card-background-color, #1c1c1c);
        transform: translateX(calc(var(--place) * 20px));
        transition:
          transform 450ms cubic-bezier(0.3, 1.35, 0.5, 1),
          border-radius 200ms ease,
          background-color 400ms ease;
      }

      .switch.open .thumb {
        background: var(--op-open);
        color: var(--op-open-on);
      }

      .switch.jammed .thumb {
        background: var(--op-warn-bg);
        color: var(--op-warn-on);
      }

      .switch:active:not(:disabled) .thumb {
        border-radius: 9px;
      }

      .thumb ha-icon {
        --mdc-icon-size: 16px;
        display: flex;
      }

      /* On its way: an arc runs around the thumb until the state arrives. */
      .switch.busy .thumb::after {
        content: "";
        position: absolute;
        inset: -3px;
        border-radius: 50%;
        border: 2px solid transparent;
        border-top-color: var(--m3p-text);
        border-right-color: var(--m3p-text);
        animation: op-spin 900ms linear infinite;
      }

      @keyframes op-spin {
        to {
          transform: rotate(360deg);
        }
      }

      .missing .thumb {
        background: color-mix(in srgb, var(--m3p-text) 45%, transparent);
      }

      .missing .track {
        background: color-mix(in srgb, var(--m3p-text) 12%, transparent);
      }

      .switch:focus-visible,
      .body:focus-visible,
      .fold:focus-visible {
        outline: 2px solid var(--op-closed);
        outline-offset: -2px;
        border-radius: 18px;
      }

      /* ---- everything closed ---- */
      .fold-wrap {
        container: op-fold / inline-size;
      }

      @container op-fold (max-width: 440px) {
        .fold-last {
          visibility: hidden;
        }
      }

      .fold {
        display: flex;
        align-items: center;
        gap: 6px;
        box-sizing: border-box;
        width: 100%;
        min-height: 44px;
        /* The line is 30px to the eye; the rest only takes the tap. */
        margin: -8px 0 -9px;
        padding: 0 10px 0 12px;
        border: 0;
        background: none;
        color: var(--op-closed);
        font: inherit;
        font-size: 13px;
        font-weight: 500;
        text-align: start;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
      }

      .fold ha-icon {
        --mdc-icon-size: 16px;
        display: flex;
        flex-shrink: 0;
      }

      .fold .chevron {
        --mdc-icon-size: 20px;
        color: var(--m3p-secondary-text);
        opacity: 0.7;
        transition: transform 300ms ${unsafeCSS(STANDARD_EASING)};
      }

      .fold[aria-expanded="true"] .chevron {
        transform: rotate(180deg);
      }

      .fold-text {
        flex-shrink: 0;
      }

      .fold-last {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 12px;
        text-align: end;
        color: var(--m3p-secondary-text);
        opacity: 0.7;
      }

      .quiet {
        gap: 0 ${LEVEL_GRID_GAP}px;
      }

      .quiet .tile {
        min-height: 40px;
        background: none;
      }

      .quiet .body {
        padding: 2px 4px;
        gap: 4px;
      }

      .quiet .name {
        font-weight: 500;
      }

      .no-animations *,
      .no-animations *::before,
      .no-animations *::after {
        animation: none !important;
        transition: none !important;
      }

      @media (prefers-reduced-motion: reduce) {
        *,
        *::before,
        *::after {
          animation: none !important;
          transition: none !important;
        }
      }
    `,
  ];
}

declare global {
  interface HTMLElementTagNameMap {
    "m3-openings-card": M3OpeningsCard;
  }
}

const windowWithCards = window as unknown as { customCards: Array<Record<string, unknown>> };
windowWithCards.customCards = windowWithCards.customCards || [];
windowWithCards.customCards.push({
  type: "m3-openings-card",
  name: "M3 Openings Card",
  description: "Windows and doors: what is open, for how long, and a warning when it is cold outside.",
  preview: true,
  documentationURL: "https://github.com/j0sp0r/m3-cards",
});
