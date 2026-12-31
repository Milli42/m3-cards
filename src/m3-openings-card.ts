import { LitElement, html, css, nothing, type PropertyValues, type TemplateResult } from "lit";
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
  LEVEL_AJAR_FILL,
  OPENINGS_COLOR_CLOSED,
  OPENINGS_COLOR_MISSING,
  OPENINGS_COLOR_OPEN,
  OPENINGS_COLOR_WARN,
  OPENINGS_HISTORY_DAYS,
  OPENINGS_MOTION,
  STATUS_PILL_TINT,
  resolveCornerRadius,
  CARD_VERSION,
} from "./const";
import { localize, type TranslationKey } from "./localize";
import { shouldAnimate } from "./shared/animation";
import { activateOnKey } from "./shared/a11y";
import { levelFill, levelTileStyle, levelTileStyles, renderLevelContent, renderLevelHeader } from "./shared/level-tile";
import { buildCssVars, foregroundColor, foregroundOn, resolveCommonColors, resolveThemeColor, tintOn } from "./shared/color-config";
import { glassCardClass, glassCardStyles } from "./shared/glass-card";
import { discoveryChangeMatters, hassChangeMatters } from "./shared/should-update";
import { runHaAction } from "./shared/actions";
import { openEntityDetail } from "./shared/entity-detail";
import { easeFoldHeight } from "./shared/fold-arrow";
import { playKeyed, snapshotKeyed, type MotionSnapshot } from "./shared/keyed-motion";
import { formatClock } from "./shared/formatting";
import { deduplicateOpeningEntities, discoverOpeningEntities } from "./shared/ha-registry";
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
  resolveEntries,
  sortOpen,
  type OpeningEntryConfig,
  type OpeningStatus,
} from "./shared/openings";

const MISSING_STATES = new Set(["unavailable", "unknown", ""]);

interface OpeningRow {
  entry: OpeningEntryConfig;
  entity?: HassEntity;
  name: string;
  status: OpeningStatus;
  /** When the current state really began, if known. */
  since?: number;
  /** The state has held longer than the history the card reads. */
  older: boolean;
}

/** What the card as a whole says: something open, all closed, or closed but not all answering. */
type Summary = "open" | "clear" | "incomplete" | "empty";

/**
 * Windows and doors. While something is open the card leads with it: a count
 * in the header, a tile per open item with how long it has been open, longest
 * first, and a warning when one has been open too long on a cold day. What is
 * closed folds into one line that names the last one opened. A sensor that
 * does not answer is shown as such and never counted as closed.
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
    if (previous?.entities !== this.hass?.entities) return true;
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

  private _deviceAction(row: OpeningRow, secure: boolean) {
    const kind = openingKind(row.entry.entity);
    if (kind === "sensor" || !row.entity) return undefined;

    const state = row.entity.state;
    const id = row.entry.entity;
    const lastChanged = row.entity.last_changed;
    const moving = state === "closing" || state === "locking" || state === "opening" || state === "unlocking";
    const busy = moving || this._pendingActions.get(id)?.lastChanged === lastChanged;
    const service = kind === "cover" ? (secure ? "open_cover" : "close_cover") : (secure ? "unlock" : "lock");
    const label = this._t(`openings_action_${service}`);
    return html`<button
      type="button"
      class="device-action ${secure ? "" : "icon-only"}"
      aria-label=${`${label}: ${row.name}`}
      title=${label}
      aria-busy=${String(busy)}
      ?disabled=${busy}
      @click=${(e: Event) => {
        e.stopPropagation();
        void this._callDeviceAction(id, kind, service, lastChanged);
      }}
    ><span>${secure
      ? busy ? this._t("openings_busy") : label
      : html`<ha-icon icon=${busy ? "mdi:dots-horizontal" : kind === "lock" ? "mdi:lock" : "mdi:arrow-down"}></ha-icon>`}</span></button>`;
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
      if (this._pendingActions.get(id) === pending) pending.timer = setTimeout(clear, 1500);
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

    const rows = this._rows();
    const summary = this._summary(rows);
    const open = sortOpen(
      rows.filter((r) => r.status === "open"),
      this._language,
    );
    const byName = (a: OpeningRow, b: OpeningRow) => a.name.localeCompare(b.name, this._language);
    const closed = rows.filter((r) => r.status === "closed").sort(byName);
    const jammed = rows.filter((r) => r.status === "jammed").sort(byName);
    const missing = rows.filter((r) => r.status === "missing").sort(byName);
    // Jammed always shows. Beyond the limit the unreachable ones join the fold.
    const shownMissing = missing.slice(0, Math.max(0, cfg.max_chips ?? DEFAULT_OPENINGS_MAX_CHIPS));
    const folded = [...missing.slice(shownMissing.length), ...closed];

    const colorOpen = resolveThemeColor(cfg.color_open ?? OPENINGS_COLOR_OPEN);
    const colorWarn = resolveThemeColor(cfg.color_warn ?? OPENINGS_COLOR_WARN);
    const colorClosed = resolveThemeColor(cfg.color_closed ?? OPENINGS_COLOR_CLOSED);
    const tone =
      summary === "open" ? colorOpen : summary === "clear" ? colorClosed : OPENINGS_COLOR_MISSING;
    const { textColorCss, secondaryTextColorCss, cardBackgroundCss } = resolveCommonColors(cfg);
    const openFill = levelFill(this, colorOpen);
    const buttonBg = tintOn(this, colorClosed, undefined, STATUS_PILL_TINT);

    const vars = buildCssVars({
      "m3p-text": textColorCss,
      "m3p-secondary-text": secondaryTextColorCss,
      "op-warn": foregroundOn(colorWarn, openFill, 4.5, this),
      "op-button-bg": buttonBg,
      "op-button-ink": foregroundOn(colorClosed, buttonBg, 4.5, this),
      "op-closed": foregroundColor(this, colorClosed, 4.5),
    });
    const radius = resolveCornerRadius(cfg.radius ?? DEFAULT_OPENINGS_RADIUS, cfg.corners);
    const subtitle = this._subtitle(summary, rows, closed, [...jammed, ...missing]);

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
            summary: open.length ? `${open.length} ${this._t("openings_open_label")}, ${subtitle}` : subtitle,
            count: summary === "empty" ? undefined : open.length,
            unit: this._t("level_open"),
          })}
          ${summary === "empty"
            ? html`<div class="empty-state">${subtitle}</div>`
            : html`<div class="room-grid" role="list">
                ${open.map((row) => this._renderOpenTile(row, colorOpen))}
                ${[...jammed, ...shownMissing].map((row) => this._renderIdleTile(row))}
                ${folded.length ? this._renderFold(folded, closed, summary) : nothing}
                ${this._closedOpen ? folded.map((row) => this._renderIdleTile(row)) : nothing}
              </div>`}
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
      short: lock ? this._t("openings_unlocked_short").replace("{duration}", duration) : duration,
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

  /** The press handlers every tile here has: tap for details or the configured action. */
  private _renderTile(row: OpeningRow, tile: {
    label: string; style: string; content: TemplateResult; on?: boolean; action?: TemplateResult;
  }) {
    const tap = () => this._tap(row.entry);
    // Closing and locking is an icon that fits beside the name. Opening and
    // unlocking says so in words, and gets the full row to do it.
    return html`<div
      class="tile-slot ${tile.action && !tile.on ? "wide" : ""}"
      role="listitem"
      data-motion-key=${row.entry.entity}
    >
      <div
        class="room-tile ${tile.on ? "is-on" : ""} ${tile.action ? "has-action" : ""}"
        style=${tile.style}
        role="button"
        tabindex="0"
        aria-label=${tile.label}
        title=${tile.label}
        @click=${tap}
        @keydown=${activateOnKey(tap)}
      >${tile.content}</div>
      ${tile.action ?? nothing}
    </div>`;
  }

  private _renderOpenTile(row: OpeningRow, colorOpen: string) {
    const cfg = this._config!;
    const outdoor = this._outdoor();
    const { text, short, minutes } = this._openFor(row);
    const sensor = openingKind(row.entry.entity) === "sensor";
    const coldWarning = hasOutdoorWarning(row.entry.entity, row.entity?.attributes.device_class);
    const warn = sensor || coldWarning
      ? openingWarning({
          openMinutes: minutes,
          warnAfterMinutes: cfg.warn_after_minutes ?? DEFAULT_OPENINGS_WARN_AFTER_MIN,
          outdoor: coldWarning ? outdoor.value : undefined,
          hasOutdoorSensor: coldWarning && outdoor.configured,
          coldBelow: cfg.cold_below ?? DEFAULT_OPENINGS_COLD_BELOW,
        })
      : { highlight: false, pill: false };
    const cold = warn.pill && outdoor.label ? outdoor.label : "";
    const action = this._deviceAction(row, false);
    return this._renderTile(row, {
      on: true,
      action,
      label: [row.name, text, cold && this._t("openings_outdoor").replace("{t}", cold)].filter(Boolean).join(", "),
      style: levelTileStyle(this, { color: colorOpen, on: true, level: LEVEL_AJAR_FILL }),
      content: renderLevelContent({
        icon: this._rowIcon(row, true),
        name: row.name,
        edge: "ajar",
        sub: html`<span class=${warn.highlight ? "warn" : ""}>${short}${cold
          ? html` · <ha-icon icon="mdi:thermometer"></ha-icon>${cold}`
          : nothing}</span>`,
      }),
    });
  }

  /** A closed, unreachable or jammed item. Closed needs no words: the line above says so. */
  private _renderIdleTile(row: OpeningRow) {
    const lock = openingKind(row.entry.entity) === "lock";
    const attention = row.status !== "closed";
    const jammed = row.status === "jammed";
    const label = this._t(
      jammed ? "openings_chip_jammed" : attention ? "openings_chip_missing" : lock ? "openings_chip_locked" : "openings_chip_closed",
    ).replace("{name}", row.name);
    const sub = jammed
      ? this._t("openings_state_jammed")
      : attention
        ? this._t("openings_state_missing")
        : row.entity?.state === "locking" ? this._t("openings_state_locking") : undefined;
    return this._renderTile(row, {
      label,
      action: attention || this._config?.show_open_controls === false ? undefined : this._deviceAction(row, true),
      style: levelTileStyle(this, { color: OPENINGS_COLOR_MISSING, on: false, level: 0 }),
      content: renderLevelContent({
        icon: attention ? "mdi:alert-circle-outline" : this._rowIcon(row, false),
        name: row.name,
        sub,
      }),
    });
  }

  /** Everything that needs no attention, as one line that opens to its tiles. */
  private _renderFold(folded: OpeningRow[], closed: OpeningRow[], summary: Summary) {
    const secure = closed.some((r) => openingKind(r.entry.entity) !== "sensor");
    const locked = closed.some((r) => openingKind(r.entry.entity) === "lock");
    const hiddenMissing = folded.length - closed.length;
    const text = summary === "clear"
      ? this._t(secure ? "openings_all_secure" : "openings_all_closed")
      : [
          closed.length
            ? this._t(locked ? "openings_closed_locked_n" : "openings_all_closed_sub").replace("{n}", String(closed.length))
            : "",
          hiddenMissing ? this._t("openings_missing_n").replace("{n}", String(hiddenMissing)) : "",
        ].filter(Boolean).join(" · ");
    const last = summary === "clear" ? this._subtitle(summary, [], closed, []) : "";
    return html`<div class="fold-slot" role="listitem" data-motion-key="fold">
      <button
        type="button"
        class="fold"
        aria-expanded=${String(this._closedOpen)}
        @click=${() => (this._closedOpen = !this._closedOpen)}
      >
        <ha-icon icon=${closed.length ? "mdi:check" : "mdi:alert-circle-outline"}></ha-icon>
        <span class="fold-text">${text}</span>
        <span class="fold-last">${last}</span>
        <span class="fold-more">${this._t(this._closedOpen ? "openings_hide" : "openings_show")}</span>
      </button>
    </div>`;
  }

  static styles = [
    glassCardStyles,
    levelTileStyles,
    css`
      .card-inner {
        position: relative;
      }

      /* A tile that spans the row can leave half a one free: let the next
         half-width tile fill it. */
      .room-grid {
        grid-auto-flow: dense;
      }

      .tile-slot {
        position: relative;
        min-width: 0;
      }

      .tile-slot.wide,
      .fold-slot {
        grid-column: 1 / -1;
      }

      .room-tile.has-action {
        padding-inline-end: 112px;
      }

      .is-on.has-action {
        padding-inline-end: 38px;
      }

      .device-action.icon-only {
        width: 44px;
        padding: 0 7px;
      }

      .device-action.icon-only span {
        display: grid;
        place-items: center;
        height: 30px;
        padding: 0;
        line-height: 0;
      }

      .device-action ha-icon {
        --mdc-icon-size: 17px;
        display: flex;
      }

      .tile-sub ha-icon {
        --mdc-icon-size: 12px;
        display: inline-flex;
        vertical-align: -1px;
      }

      .tile-sub .warn {
        font-weight: 700;
        color: var(--op-warn);
      }

      /* Drawn smaller than it is: the full height of the tile takes the tap. */
      .device-action {
        position: absolute;
        inset-block: 0;
        inset-inline-end: 0;
        min-width: 44px;
        max-width: 108px;
        padding: 0 6px;
        border: 0;
        background: none;
        color: var(--op-button-ink);
        font: inherit;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
      }

      .device-action span {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        padding: 0 13px;
        border-radius: 15px;
        line-height: 30px;
        background: var(--op-button-bg);
      }

      .device-action:active span {
        border-radius: 9px;
      }

      .device-action:disabled {
        opacity: 0.65;
        cursor: default;
      }

      .device-action:focus-visible,
      .fold:focus-visible {
        outline: 2px solid var(--op-button-ink);
        outline-offset: -2px;
        border-radius: 14px;
      }

      .fold {
        display: flex;
        align-items: center;
        gap: 6px;
        box-sizing: border-box;
        width: 100%;
        min-height: 44px;
        /* The line is 30px to the eye; the rest only takes the tap. */
        margin: -5px 0 -9px;
        padding: 0 12px;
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

      .fold[aria-expanded="true"] {
        margin-bottom: -5px;
      }

      .fold ha-icon {
        --mdc-icon-size: 16px;
        display: flex;
        flex-shrink: 0;
      }

      .fold-text {
        flex-shrink: 0;
      }

      .fold-last,
      .fold-more {
        color: var(--m3p-secondary-text);
        opacity: 0.7;
      }

      .fold-last {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 12px;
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
