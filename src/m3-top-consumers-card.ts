import { LitElement, html, css, unsafeCSS, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import type {
  HomeAssistant,
  M3TopConsumersCardConfig,
  LovelaceCard,
  LovelaceCardEditor,
  LovelaceGridOptions,
  TopConsumerEntityConfig,
  TopConsumersPeriod,
} from "./types";
import {
  CARD_VERSION,
  DEFAULT_TOP_CONSUMERS_RADIUS,
  DEFAULT_TOP_CONSUMERS_ICON,
  DEFAULT_TOP_CONSUMERS_ACCENT,
  DEFAULT_TOP_CONSUMERS_COUNT,
  DEFAULT_TOP_CONSUMERS_NAME_STRIP,
  DEFAULT_TOP_CONSUMERS_PALETTE,
  DEFAULT_COST_CURRENCY,
  TOP_CONSUMERS_ROW_HEIGHT,
  TOP_CONSUMERS_ROW_RADIUS,
  TOP_CONSUMERS_ROW_RADIUS_ACTIVE,
  TOP_CONSUMERS_ICON_SIZE,
  TOP_CONSUMERS_ICON_RADIUS,
  TOP_CONSUMERS_ROW_GAP,
  TOP_CONSUMERS_REST_ROW_HEIGHT,
  TOP_CONSUMERS_REST_ROW_RADIUS,
  TOP_CONSUMERS_REST_ROW_RADIUS_OPEN,
  TOP_CONSUMERS_COMPACT_ROW_HEIGHT,
  TOP_CONSUMERS_COMPACT_ROW_RADIUS,
  TOP_CONSUMERS_FLIP_DURATION_MS,
  TOP_CONSUMERS_REFRESH_MS,
  TOP_CONSUMERS_LIVE_NAME_STRIP,
  MOSAIC_DEFAULT_WIDTH,
  MOSAIC_GAP,
  MOSAIC_SELECT_MS,
  MOSAIC_TILES,
  MOSAIC_TINT,
  MOSAIC_TINT_LIGHT,
  resolveCornerRadius,
  NEW_CARD_ACCENT,
} from "./const";
import { resolveThemeColor, buildCssVars, resolveCommonColors, tintOn, tintInk, foregroundColor, foregroundOn, foregroundVars, fillColor, mixOnSurface, onLightSurface } from "./shared/color-config";
import { glassCardStyles, glassCardClass } from "./shared/glass-card";
import { renderCardHeader, cardHeaderStyles } from "./shared/card-header";
import { shouldAnimate, STANDARD_EASING } from "./shared/animation";
import { captureRowRects, flipRows } from "./shared/list-row";
import { activateOnKey } from "./shared/a11y";
import { getEnergyDeviceEntities } from "./shared/ha-energy";
import { fetchPeriodChangeByEntity } from "./shared/ha-statistics";
import { resolveEffectivePrice, formatCurrency } from "./shared/pricing";
import { localize, type TranslationKey } from "./localize";
import { formatNumber } from "./shared/formatting";
import { discoveryChangeMatters } from "./shared/should-update";
import { TemplatedCard } from "./shared/templated-card";
import { openEntityDetail } from "./shared/entity-detail";
import { liveConsumers, type ConsumerTotals } from "./shared/live-consumers";
import { energySensor, periodUsage, usageCurrency, usagePeriods, type PeriodUsage, type UsagePeriod } from "./shared/period-usage";
import { displayUnit } from "./shared/energy-flow-units";
import { guessDeviceIcon } from "./shared/device-icons";
import {
  mosaicLayout,
  mosaicStyles,
  mosaicTileSize,
  powerTone,
  shareTone,
  sheenSeconds,
  steadyReadings,
  tileShowsName,
  type MosaicRect,
} from "./shared/consumer-mosaic";
import { cssValue } from "./shared/css-safe";

console.info(
  `%c M3-TOP-CONSUMERS-CARD %c v${CARD_VERSION} `,
  "color: #222; background: #85b7eb; font-weight: 700; border-radius: 4px 0 0 4px;",
  "color: #85b7eb; background: #222; font-weight: 700; border-radius: 0 4px 4px 0;",
);

const EASING = unsafeCSS(STANDARD_EASING);

interface ConsumerRow {
  key: string;
  entity: string;
  name: string;
  icon: string;
  color: string;
  value: number;
  cost?: number;
  /** The color was set for this device, rather than taken from the palette. */
  ownColor?: boolean;
}

/** Keys of the two mosaic tiles that stand for no single device. */
const UNTRACKED = "#untracked";
const REST = "#rest";

type MosaicTab = "live" | UsagePeriod;

/** What the mosaic shows: power right now, or what a period used. */
interface MosaicView {
  tab: MosaicTab;
  /** In W for the live tab, in Wh for the others. */
  readings: ConsumerTotals;
  usage?: PeriodUsage;
  currency: string;
}

interface HistoricalConsumption {
  key: string;
  consumption: Map<string, number>;
  noDeviceSection?: boolean;
  price?: number;
}

function periodWindow(period: Exclude<TopConsumersPeriod, "live">): { start: Date; end: Date; granularity: "hour" | "day" } {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  if (period === "yesterday") {
    const start = new Date(midnight);
    start.setDate(start.getDate() - 1);
    return { start, end: midnight, granularity: "hour" };
  }
  if (period === "week") {
    const start = new Date(midnight);
    start.setDate(start.getDate() - 6);
    return { start, end: now, granularity: "day" };
  }
  if (period === "month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { start, end: now, granularity: "day" };
  }
  return { start: midnight, end: now, granularity: "hour" };
}

function cleanName(raw: string, patterns: string[]): string {
  let result = raw;
  for (const pattern of patterns) {
    try {
      result = result.replace(new RegExp(pattern), "");
    } catch {
      result = result.split(pattern).join("");
    }
  }
  return result.trim() || raw;
}

@customElement("m3-top-consumers-card")
export class M3TopConsumersCard extends TemplatedCard(LitElement) implements LovelaceCard {
  @property({ attribute: false }) public hass?: HomeAssistant;

  @state() private _config?: M3TopConsumersCardConfig;
  @state() private _expanded = false;
  @state() private _liveSummaryExpanded = false;
  @state() private _history?: HistoricalConsumption;

  // The row wash. Shared by render() (which publishes it as a variable) and by
  // the row builders, which need the resolved value to measure their ink.
  private _rowSurface(): string {
    return tintOn(this, "var(--primary-text-color)", undefined, 6);
  }

  @state() private _mosaicWidth = MOSAIC_DEFAULT_WIDTH;
  /** The tile whose share the header shows. */
  @state() private _selected?: string;
  private _selectTimer?: number;
  @state() private _tab: MosaicTab = "live";
  /** The tab and the readings the tiles are laid out by. */
  private _steadyTab: MosaicTab = "live";
  private _steady: Map<string, number> = new Map();
  private _mosaicEl?: Element;
  private _mosaicObserver?: ResizeObserver;

  private _refreshTimer?: number;
  private _lastFetchKey?: string;
  private _fetchInFlight = false;
  private _rowRects = new Map<string, DOMRect>();

  public static async getConfigElement(): Promise<LovelaceCardEditor> {
    await import("./m3-top-consumers-card-editor");
    return document.createElement(
      "m3-top-consumers-card-editor",
    ) as unknown as LovelaceCardEditor;
  }

  public static getStubConfig(): M3TopConsumersCardConfig {
    return {
      type: "custom:m3-top-consumers-card",
      source: "energy",
      glass_background: true,
      accent_color: NEW_CARD_ACCENT,
    };
  }

  public setConfig(config: M3TopConsumersCardConfig): void {
    if ((this._config?.period === "live") !== (config.period === "live")) {
      this._liveSummaryExpanded = false;
      this._expanded = false;
    }
    this._config = {
      glass_background: true,
      animation: "auto",
      source: "energy",
      period: "today",
      top_count: DEFAULT_TOP_CONSUMERS_COUNT,
      rest_mode: "collapse",
      ...config,
    };
  }

  public getCardSize(): number {
    if (this._mosaicLook) return this._liveSummaryExpanded ? 7 : 4;
    return this._config?.period === "live" && !this._liveSummaryExpanded ? 2 : 5;
  }

  public getGridOptions(): LovelaceGridOptions {
    return {
      columns: "full",
      rows: "auto",
      min_rows: this._config?.period === "live" ? 1 : 5,
    };
  }

  private get _mosaicLook(): boolean {
    return this._config?.period === "live" && this._config.look !== "classic";
  }

  private _toggleLiveSummary(): void {
    this._liveSummaryExpanded = !this._liveSummaryExpanded;
    if (!this._liveSummaryExpanded) this._expanded = false;
  }

  private get _language(): string {
    return this.hass?.locale?.language ?? this.hass?.language ?? "en";
  }

  private _t(key: TranslationKey): string {
    return localize(key, this._language);
  }

  private _formatKwh(value: number): string {
    return formatNumber(this._language, value, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  private _formatValue(value: number, costMode = false, currency = DEFAULT_COST_CURRENCY): string {
    if (costMode) return formatCurrency(value, currency, this._language);
    if (this._config?.period !== "live") return this._formatKwh(value);
    const { label, divisor } = displayUnit("power", value);
    return `${formatNumber(this._language, value / divisor, { maximumFractionDigits: 2 })} ${label}`;
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this._refreshTimer = window.setInterval(() => {
      this._lastFetchKey = undefined;
      this._maybeFetch();
    }, TOP_CONSUMERS_REFRESH_MS);
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._refreshTimer !== undefined) {
      window.clearInterval(this._refreshTimer);
      this._refreshTimer = undefined;
    }
    this._mosaicObserver?.disconnect();
    this._mosaicEl = undefined;
    this._select(undefined);
  }

  protected willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed);
    if (changed.has("hass") || changed.has("_config")) {
      this._maybeFetch();
    }
    this._rowRects = captureRowRects(this.renderRoot);
  }

  protected updated(changed: PropertyValues): void {
    super.updated(changed);
    this._observeMosaic();
    if (shouldAnimate(this._config?.animation)) {
      flipRows(this.renderRoot, this._rowRects, TOP_CONSUMERS_FLIP_DURATION_MS);
    }
  }

  private _historyKey(config = this._config, start?: Date): string | undefined {
    if (!config || config.period === "live") return undefined;
    return JSON.stringify({
      source: config.source,
      entities: config.entities?.map((e) => e.entity),
      period: config.period,
      start: (start ?? periodWindow(config.period ?? "today").start).getTime(),
      unitMode: config.unit_mode,
      priceSource: config.price_source,
      priceEntity: config.price_entity,
      price: config.price,
      priceUnit: config.price_unit,
    });
  }

  private get _currentHistory(): HistoricalConsumption | undefined {
    return this._history?.key === this._historyKey() ? this._history : undefined;
  }

  private _maybeFetch(): void {
    const config = this._config;
    if (!this.hass || !config || config.period === "live" || this._fetchInFlight) return;
    const range = periodWindow(config.period ?? "today");
    const key = this._historyKey(config, range.start);
    if (key === undefined || key === this._lastFetchKey) return;
    this._lastFetchKey = key;
    void this._fetchData(this.hass, config, range, key);
  }

  private async _fetchData(
    hass: HomeAssistant,
    config: M3TopConsumersCardConfig,
    { start, end, granularity }: ReturnType<typeof periodWindow>,
    key: string,
  ): Promise<void> {
    this._fetchInFlight = true;
    try {
      let entityIds: string[];
      if (config.source === "entities") {
        entityIds = (config.entities ?? []).map((e) => e.entity);
      } else {
        const devices = await getEnergyDeviceEntities(hass);
        if (!devices) {
          if (this._historyKey() === key) this._history = { key, consumption: new Map(), noDeviceSection: true };
          return;
        }
        entityIds = devices;
      }
      if (this._historyKey() !== key) return;
      const consumption = await fetchPeriodChangeByEntity(hass, entityIds, start, end, granularity);
      if (this._historyKey() !== key) return;
      const price = config.unit_mode === "cost"
        ? await resolveEffectivePrice(hass, config, start, end, () => this._historyKey() === key)
        : undefined;
      if (price === null) {
        this._lastFetchKey = undefined;
        return;
      }
      if (this._historyKey() === key) this._history = { key, consumption, price };
    } catch (e) {
      console.error("m3-top-consumers-card: failed to load consumption data", e);
    } finally {
      this._fetchInFlight = false;
      if (this._historyKey() !== key && this._lastFetchKey === key) this._lastFetchKey = undefined;
      // Retry if the editor changed the requested period during the fetch.
      this._maybeFetch();
    }
  }

  private _sourceEntities(): TopConsumerEntityConfig[] {
    if (this._config?.period === "live") return this._config.power_entities ?? [];
    if (this._config?.source === "entities") return this._config.entities ?? [];
    return Array.from(this._currentHistory?.consumption.keys() ?? []).map((entity) => ({ entity }));
  }

  private _buildRows(live?: ConsumerTotals): ConsumerRow[] {
    if (!this.hass || !this._config) return [];
    const nameStrip = this._config.name_strip
      ?? (live ? [...DEFAULT_TOP_CONSUMERS_NAME_STRIP, ...TOP_CONSUMERS_LIVE_NAME_STRIP] : DEFAULT_TOP_CONSUMERS_NAME_STRIP);
    const palette = this._config.palette?.length ? this._config.palette : DEFAULT_TOP_CONSUMERS_PALETTE;

    const history = live ? undefined : this._currentHistory;
    const price = this._config.unit_mode === "cost" ? history?.price : undefined;
    const readings = live?.devices ?? history?.consumption;
    const seen = new Set<string>();

    const rows = this._sourceEntities()
      .map((entry, index): ConsumerRow | undefined => {
        const value = readings?.get(entry.entity) ?? 0;
        if (value <= 0 || (live && seen.has(entry.entity))) return undefined;
        if (live) seen.add(entry.entity);
        const state = this.hass!.states[entry.entity];
        const rawName = entry.name || state?.attributes.friendly_name || entry.entity;
        const name = entry.name ? rawName : cleanName(rawName, nameStrip);
        const color = (entry.color ? resolveThemeColor(entry.color) : undefined)
          ?? cssValue(palette[index % palette.length])
          ?? DEFAULT_TOP_CONSUMERS_PALETTE[index % DEFAULT_TOP_CONSUMERS_PALETTE.length];
        return {
          key: entry.entity,
          entity: entry.entity,
          name,
          icon: entry.icon || state?.attributes.icon || (this._mosaicLook ? guessDeviceIcon(name) : "mdi:power-plug"),
          color,
          ownColor: !!entry.color,
          value,
          cost: price !== undefined ? value * price : undefined,
        };
      })
      .filter((r): r is ConsumerRow => !!r);

    rows.sort((a, b) => (price !== undefined ? (b.cost ?? 0) - (a.cost ?? 0) : b.value - a.value));
    return rows;
  }

  private _moreInfo(entityId: string): () => void {
    return () => openEntityDetail(this, entityId);
  }

  /** What the Live period reads besides the power of the devices. */
  private _liveEntities(): (string | undefined)[] {
    const config = this._config;
    if (!config || config.period !== "live") return [];
    const periods = this._mosaicLook ? usagePeriods(config) : [];
    return [
      config.power_entity,
      ...periods.flatMap((period) => [
        config[`${period}_cost`],
        config[`${period}_energy`],
        ...(this.hass ? (config.power_entities ?? []).map((entry) => energySensor(this.hass!, entry, period)) : []),
      ]),
    ];
  }

  protected shouldUpdate(changed: PropertyValues): boolean {
    // In "energy" mode the rows come from fetched statistics rather than from
    // states, so the historical snapshot provides the actual amounts; _sourceEntities
    // covers both that and the configured list.
    return discoveryChangeMatters(
      changed,
      this.hass,
      [
        ...this._sourceEntities().map((e) => e.entity),
        ...this._liveEntities(),
      ],
    );
  }

  protected render() {
    if (!this._config || !this.hass) return nothing;

    const accentColor = this._config.accent_color
      ? resolveThemeColor(this._config.accent_color)
      : DEFAULT_TOP_CONSUMERS_ACCENT;
    const { textColorCss, secondaryTextColorCss, cardBackgroundCss } = resolveCommonColors(
      this._config,
    );

    const radius = resolveCornerRadius(
      this._config.radius ?? DEFAULT_TOP_CONSUMERS_RADIUS,
      this._config.corners,
    );

    const name = this._config.name || this._t("top_consumers_default_name");
    const icon = this._config.icon || DEFAULT_TOP_CONSUMERS_ICON;
    const periodLabel = this._t(`top_consumers_period_${this._config.period ?? "today"}` as TranslationKey);
    const live = this._config.period === "live"
      ? liveConsumers(this.hass.states, this._sourceEntities().map((e) => e.entity), this._config.power_entity)
      : undefined;
    if (live && this._mosaicLook) {
      const vars = buildCssVars({ "m3p-text": textColorCss, "m3p-secondary-text": secondaryTextColorCss });
      return html`
        <ha-card style=${`${vars} border-radius: ${radius};`}>
          <div
            class="card-inner mosaic-look ${glassCardClass(this._config.glass_background)} ${shouldAnimate(this._config.animation) ? "" : "no-animations"}"
            style=${`border-radius: ${radius};${cardBackgroundCss ? ` background: ${cardBackgroundCss};` : ""}`}
          >
            ${this._renderMosaic(live, name)}
          </div>
        </ha-card>
      `;
    }
    const costMode = !live && this._config.unit_mode === "cost";
    const currency = this._config.currency || DEFAULT_COST_CURRENCY;

    // The glyph sits on this well, not on the card, so its contrast has to be
    // measured against the well.
    const iconWellCss = tintOn(this, accentColor, this._config.accent_opacity, 18);
    const rowSurfaceCss = this._rowSurface();
    const cssVars = buildCssVars({
      "tc-row-bg": rowSurfaceCss,
      "m3p-icon-color": foregroundOn(accentColor, iconWellCss),
      "m3p-icon-bg": iconWellCss,
      "m3p-text": textColorCss,
      "m3p-secondary-text": secondaryTextColorCss,
      "tc-accent": accentColor,
      // Fills keep the accent; these twins carry it where it is text.
      ...foregroundVars(this, {
        "tc-accent": accentColor,
      }),
    });

    const history = live ? undefined : this._currentHistory;
    if (history?.noDeviceSection) {
      return html`
        <ha-card style=${`${cssVars} border-radius: ${radius};`}>
          <div
            class="card-inner ${glassCardClass(this._config.glass_background)}"
            style=${`border-radius: ${radius};${cardBackgroundCss ? ` background: ${cardBackgroundCss};` : ""}`}
          >
            ${renderCardHeader({ icon, name, subtitle: periodLabel })}
            <div class="empty-state">
              ${this._t("top_consumers_no_device_section")}
              <a href="/config/energy">${this._t("top_consumers_open_energy_settings")}</a>
            </div>
          </div>
        </ha-card>
      `;
    }

    if (costMode && history && history.price === undefined) {
      return html`
        <ha-card style=${`${cssVars} border-radius: ${radius};`}>
          <div
            class="card-inner ${glassCardClass(this._config.glass_background)}"
            style=${`border-radius: ${radius};${cardBackgroundCss ? ` background: ${cardBackgroundCss};` : ""}`}
          >
            ${renderCardHeader({ icon, name, subtitle: periodLabel })}
            <div class="empty-state">
              ${this._t("cost_no_price_configured")}
              ${this._config.price_source === "energy_dashboard" || !this._config.price_source
                ? html`<a href="/config/energy">${this._t("top_consumers_open_energy_settings")}</a>`
                : nothing}
            </div>
          </div>
        </ha-card>
      `;
    }

    const allRows = this._buildRows(live);
    const topCount = this._config.top_count ?? DEFAULT_TOP_CONSUMERS_COUNT;
    const restMode = this._config.rest_mode ?? "collapse";

    const showAllImmediately = !live && restMode === "show_all";
    const visibleRows = showAllImmediately ? allRows : allRows.slice(0, topCount);
    const restRows = showAllImmediately || restMode === "hide" ? [] : allRows.slice(topCount);
    const showRows = !live || this._liveSummaryExpanded;

    const total = allRows.reduce((sum, r) => sum + (costMode ? (r.cost ?? 0) : r.value), 0);
    const maxValue = Math.max(...visibleRows.map((r) => (costMode ? (r.cost ?? 0) : r.value)), costMode ? 0.01 : 1);
    const restSum = restRows.reduce((sum, r) => sum + (costMode ? (r.cost ?? 0) : r.value), 0);

    const trackedOnly = !!live && (live.total === undefined || live.exceedsTotal);
    const liveTotal = live?.total ?? live?.tracked;
    const liveValue = liveTotal === undefined ? "—" : this._formatValue(liveTotal);
    const liveLabel = this._t(live?.total === undefined ? "top_consumers_tracked_power" : "top_consumers_home_power");
    const renderFullRow = (r: ConsumerRow) =>
      this._renderRow(r, live?.denominator ?? maxValue, live?.denominator ?? total, costMode, currency, trackedOnly);
    const subtitle =
      this._config.subtitle ||
      `${periodLabel} · ${this._t("top_consumers_device_count").replace("{n}", String(allRows.length))}`;

    return html`
      <ha-card style=${`${cssVars} border-radius: ${radius};`}>
        <div
          class="card-inner ${glassCardClass(this._config.glass_background)} ${shouldAnimate(this._config?.animation) ? "" : "no-animations"}"
          style=${`border-radius: ${radius};${cardBackgroundCss ? ` background: ${cardBackgroundCss};` : ""}`}
        >
          ${renderCardHeader({
            icon,
            name,
            subtitle: live
              ? html`${subtitle} <ha-icon class="summary-chevron chevron ${showRows ? "open" : ""}" icon="mdi:chevron-down" aria-hidden="true"></ha-icon>`
              : subtitle,
            expanded: live ? showRows : undefined,
            label: live ? `${name}, ${subtitle}, ${liveLabel}: ${liveValue}` : undefined,
            onClick: live ? () => this._toggleLiveSummary() : undefined,
            right: live
              ? html`<div class="total-value">
                  <div class="total-number">${liveValue}</div>
                  <div class="total-unit">${liveLabel}</div>
                </div>`
              : costMode
              ? html`
                  <div class="total-value">
                    <div class="total-number">${formatCurrency(total, currency, this._language)}</div>
                  </div>
                `
              : html`
                  <div class="total-value">
                    <div class="total-number">${this._formatKwh(total)}</div>
                    <div class="total-unit">${this._t("top_consumers_total_suffix")}</div>
                  </div>
                `,
          })}

          ${live ? this._renderLiveGauge(live, allRows, showRows) : nothing}

          ${!showRows
            ? nothing
            : allRows.length === 0
            ? html`<div class="empty-state">${live ? this._t("top_consumers_live_empty") : this._t("top_consumers_empty").replace("{period}", periodLabel)}</div>`
            : html`
                <div class="row-list">
                  ${repeat(
                    visibleRows,
                    (r) => r.key,
                    renderFullRow,
                  )}
                </div>

                ${restRows.length > 0
                  ? html`
                      <button
                        type="button"
                        aria-expanded=${String(this._expanded)}
                        class="rest-toggle ${this._expanded ? "open" : ""}"
                        @click=${() => (this._expanded = !this._expanded)}
                      >
                        <ha-icon icon="mdi:dots-horizontal"></ha-icon>
                        <span class="rest-label"
                          >${this._t("top_consumers_more_devices").replace("{n}", String(restRows.length))}</span
                        >
                        <span class="rest-sum"
                          >${costMode
                            ? formatCurrency(restSum, currency, this._language)
                            : live ? this._formatValue(restSum) : `${this._formatKwh(restSum)} kWh`}</span
                        >
                        <ha-icon class="chevron" icon="mdi:chevron-down"></ha-icon>
                      </button>
                      ${this._expanded
                        ? html`
                            <div class="row-list">
                              ${repeat(
                                restRows,
                                (r) => r.key,
                                restMode === "show_all" ? renderFullRow : (r) => this._renderCompactRow(r, costMode, currency),
                              )}
                            </div>
                          `
                        : nothing}
                    `
                  : nothing}
              `}
        </div>
      </ha-card>
    `;
  }

  /** Follows the width of the tiles, which decides what fits into them. */
  private _observeMosaic(): void {
    const el = this.renderRoot.querySelector(".mosaic") ?? undefined;
    if (el === this._mosaicEl) return;
    this._mosaicObserver?.disconnect();
    this._mosaicEl = el;
    if (!el || typeof ResizeObserver === "undefined") return;
    this._mosaicObserver ??= new ResizeObserver((entries) => {
      const width = entries[entries.length - 1].contentRect.width;
      if (width > 0 && Math.abs(width - this._mosaicWidth) > 2) this._mosaicWidth = width;
    });
    this._mosaicObserver.observe(el);
  }

  private _select(key: string | undefined): void {
    if (this._selectTimer !== undefined) window.clearTimeout(this._selectTimer);
    this._selectTimer = undefined;
    this._selected = key;
    if (key !== undefined) this._selectTimer = window.setTimeout(() => this._select(undefined), MOSAIC_SELECT_MS);
  }

  /** The first tap shows a device's share in the header, the second opens it. */
  private _tapTile(row: ConsumerRow, { usage }: MosaicView): void {
    if (this._selected !== row.key) return this._select(row.key);
    this._select(undefined);
    if (row.entity) this._moreInfo(usage?.sensors.get(row.key) ?? row.entity)();
  }

  private _power(watts: number): { value: string; unit: string } {
    const { label, divisor } = displayUnit("power", Math.round(watts));
    const value = watts / divisor;
    const digits = divisor === 1 ? (value < 9.95 ? 1 : 0) : value < 9.995 ? 2 : 1;
    return {
      value: formatNumber(this._language, value, { minimumFractionDigits: divisor === 1 ? 0 : digits, maximumFractionDigits: digits }),
      unit: label,
    };
  }

  private _powerText(watts: number): string {
    const { value, unit } = this._power(watts);
    return `${value} ${unit}`;
  }

  private _kwh(wattHours: number): string {
    const value = wattHours / 1000;
    return formatNumber(this._language, value, { maximumFractionDigits: value < 99.995 ? 2 : 0 });
  }

  /** Power for the live tab. For the others what it cost, or the energy while there is no price. */
  private _amount(value: number, { usage, currency }: MosaicView): { value: string; unit: string } {
    if (!usage) return this._power(value);
    if (usage.price === undefined) return { value: this._kwh(value), unit: "kWh" };
    return { value: formatCurrency((value / 1000) * usage.price, currency, this._language), unit: "" };
  }

  private _amountText(amount: number, view: MosaicView): string {
    const { value, unit } = this._amount(amount, view);
    return unit ? `${value} ${unit}` : value;
  }

  private _selectTab(tab: MosaicTab): void {
    this._select(undefined);
    this._tab = tab;
  }

  private _renderMosaic(power: ConsumerTotals, name: string) {
    const config = this._config!;
    const periods = usagePeriods(config);
    const usages = new Map(periods.map((period) => [period, periodUsage(this.hass!, config, period)]));
    const usage = this._tab === "live" ? undefined : usages.get(this._tab);
    const tab = usage ? this._tab : "live";
    const view: MosaicView = {
      tab,
      readings: usage?.readings ?? power,
      usage,
      currency: usageCurrency(this.hass!, config) ?? DEFAULT_COST_CURRENCY,
    };
    const live = view.readings;
    if (tab !== this._steadyTab) {
      this._steadyTab = tab;
      this._steady = new Map();
    }
    const devices = this._buildRows(live);
    const rows = [...devices];
    if (live.untracked > 0) {
      rows.push({ key: UNTRACKED, entity: "", name: this._t("top_consumers_untracked"), icon: "mdi:dots-horizontal-circle-outline", color: "", value: live.untracked });
    }
    const steady = this._steady = steadyReadings(this._steady, new Map(rows.map((r) => [r.key, r.value])));
    const bySize = (a: ConsumerRow, b: ConsumerRow) => steady.get(b.key)! - steady.get(a.key)!;
    // What is not measured goes last, however much it is: it is not one consumer.
    const ranked = [...devices].sort(bySize).concat(rows.slice(devices.length));

    // A lone leftover gets its own tile: "1 more" would take the same room and say less.
    const shown = ranked.length <= MOSAIC_TILES + 1 ? ranked : ranked.slice(0, MOSAIC_TILES);
    const rest = this._config!.rest_mode === "hide" ? [] : ranked.slice(shown.length);
    const restWatts = rest.reduce((sum, r) => sum + r.value, 0);
    const sizes: [string, number][] = shown.map((r) => [r.key, steady.get(r.key)!]);
    if (rest.length) sizes.push([REST, rest.reduce((sum, r) => sum + steady.get(r.key)!, 0)]);
    const layout = mosaicLayout(sizes, this._mosaicWidth);

    // Opened, the card also names the tiles that are too small to do so themselves.
    const listed = ranked.filter((r) => {
      const rect = layout.get(r.key);
      return rest.includes(r) || (rect && !tileShowsName(mosaicTileSize(rect)));
    });
    const open = this._liveSummaryExpanded && listed.length > 0;

    const trackedOnly = live.total === undefined || live.exceedsTotal;
    const shareText = (r: ConsumerRow) =>
      this._t(!trackedOnly ? "top_consumers_share" : usage ? "top_consumers_share_devices" : "top_consumers_share_tracked")
        .replace("{n}", this._percent(r, live))
        .replace("{name}", () => r.name);
    const selected = rows.find((r) => r.key === this._selected);
    const subtitle = selected
      ? shareText(selected)
      : rows.length === 0
        ? this._t("top_consumers_live_empty")
        : this._config!.subtitle || this._t("top_consumers_active").replace("{n}", String(devices.length));
    const note = live.exceedsTotal
      ? this._t("top_consumers_power_mismatch")
      : usage
        ? ""
        : this._config!.power_entity && live.total === undefined
          ? this._t("top_consumers_home_unavailable")
          : "";

    const light = onLightSurface(this);
    const now = power.total ?? power.tracked;
    const totalTone = powerTone(now ?? 0);
    const totalPower = now === undefined ? undefined : this._power(now);
    const restSurface = tintOn(this, "var(--primary-text-color)", undefined, 7);
    const vars = buildCssVars({
      "mosaic-tone": totalTone,
      "mosaic-ink": foregroundColor(this, totalTone),
      "mosaic-rest": restSurface,
      "mosaic-sheen": light ? "rgba(255, 255, 255, 0.42)" : "rgba(255, 255, 255, 0.13)",
    });
    const head = html`
      <span class="mosaic-title">
        <span class="mosaic-name">${name}</span>
        <span class="mosaic-sub"><i class="mosaic-dot"></i><span>${subtitle}</span></span>
      </span>
      <span class="mosaic-total">${totalPower ? html`${totalPower.value}<small>${totalPower.unit}</small>` : "—"}</span>
      ${listed.length ? html`<ha-icon class="mosaic-chevron ${open ? "open" : ""}" icon="mdi:chevron-down" aria-hidden="true"></ha-icon>` : nothing}
    `;
    const toggle = () => this._toggleLiveSummary();
    const toggleHint = this._t(open ? "top_consumers_show_fewer" : "top_consumers_show_all");
    const totalText = now === undefined ? "—" : this._powerText(now);

    // Drawn in the order they are configured: moving an element in the page
    // would cut off the transition that carries it to its new place.
    const tiles = rows.filter((r) => layout.has(r.key));
    const tabs: MosaicTab[] = ["live", ...periods];
    const empty = this._mosaicEmptyText(view, rows.length);
    return html`
      ${periods.length
        ? html`<div class="mosaic-tabs" role="group" aria-label=${name} style=${`${vars} --tabs: ${tabs.length}; --tab: ${tabs.indexOf(tab)};`}>
            <span class="tab-pill"></span>
            ${tabs.map((t) => this._renderTab(t, {
              view,
              watts: now,
              usages,
              active: devices.length,
              selected,
              open: listed.length ? open : undefined,
            }))}
          </div>`
        : listed.length
        ? html`<button type="button" class="mosaic-head" style=${vars} aria-expanded=${String(open)}
            aria-label=${`${name}, ${totalText}, ${subtitle}. ${toggleHint}`} @click=${toggle}>${head}</button>`
        : html`<div class="mosaic-head" style=${vars}>${head}</div>`}
      ${tiles.length === 0
        ? nothing
        : html`<div class="mosaic on-${tab}" style=${vars}>
            ${repeat(this._inConfigOrder(tiles), (r) => r.key, (r) => this._renderTile(r, layout.get(r.key)!, steady.get(r.key)!, shareText(r), light, view))}
            ${rest.length
              ? html`<button type="button" class="tile ${mosaicTileSize(layout.get(REST)!)}"
                  style=${`${this._tilePlace(layout.get(REST)!)} --tile-ink: var(--m3p-secondary-text); background-color: ${restSurface};`}
                  aria-label=${`${this._t("top_consumers_more").replace("{n}", String(rest.length))}, ${this._amountText(restWatts, view)}. ${toggleHint}`}
                  @click=${toggle}
                >${this._renderTileContent("mdi:dots-grid", this._t("top_consumers_more").replace("{n}", String(rest.length)), restWatts, view)}</button>`
              : nothing}
          </div>`}
      ${periods.length && empty ? html`<div class="mosaic-note">${empty}</div>` : nothing}
      ${note && (open || !listed.length) ? html`<div class="mosaic-note">${note}</div>` : nothing}
      ${open
        ? html`<div class="mosaic-list" style=${vars}>
            ${repeat(listed, (r) => r.key, (r) => html`<button type="button"
              class="mosaic-row ${this._selected === r.key ? "selected" : ""}"
              style=${`--tile-ink: ${foregroundOn(this._tileTone(r, r.value, view), restSurface, 3, this)};`}
              aria-label=${`${shareText(r)}, ${this._amountText(r.value, view)}`}
              @click=${() => this._tapTile(r, view)}
            >${this._renderTileLabel(r.name, r.value, view)}</button>`)}
          </div>`
        : nothing}
    `;
  }

  private _percent(row: ConsumerRow, readings: ConsumerTotals): string {
    const percent = readings.denominator > 0 ? Math.round((row.value / readings.denominator) * 100) : 0;
    return percent > 0 ? String(percent) : this._t("top_consumers_under_one");
  }

  private _mosaicEmptyText({ tab, usage }: MosaicView, rows: number): string {
    if (!usage || tab === "live") return rows === 0 ? this._t("top_consumers_live_empty") : "";
    if (usage.sensors.size === 0) return this._t("top_consumers_no_energy_sensors");
    return rows === 0 ? this._t("top_consumers_empty").replace("{period}", this._t(`top_consumers_period_${tab}`)) : "";
  }

  /** One of Now, Today and Month, with its total. Tapped again, the open tab lists the rest. */
  private _renderTab(tab: MosaicTab, { view, watts, usages, active, selected, open }: {
    view: MosaicView;
    watts?: number;
    usages: Map<UsagePeriod, PeriodUsage>;
    active: number;
    selected?: ConsumerRow;
    open?: boolean;
  }) {
    const current = tab === view.tab;
    const money = (amount: number) => formatCurrency(amount, view.currency, this._language);
    let label: string;
    let value = "—";
    let unit = "";
    let detail = "";
    if (tab === "live") {
      label = this._t("top_consumers_tab_now");
      if (watts !== undefined) ({ value, unit } = this._power(watts));
      const price = usages.get("month")?.price ?? usages.get("today")?.price;
      detail = price !== undefined && watts !== undefined
        ? this._t("top_consumers_per_hour").replace("{cost}", () => money((watts / 1000) * price))
        : current ? this._t("top_consumers_on").replace("{n}", String(active)) : "";
    } else {
      label = this._t(tab === "today" ? "usage_today" : "usage_month");
      const { cost, readings } = usages.get(tab)!;
      const energy = readings.total ?? readings.tracked;
      const kwh = energy === undefined ? undefined : this._kwh(energy);
      if (cost !== undefined) {
        value = money(cost);
        detail = kwh ? `${kwh} kWh` : "";
      } else if (kwh && !this._config![`${tab}_cost`]) {
        value = kwh;
        unit = "kWh";
      } else if (kwh) {
        detail = `${kwh} kWh`;
      }
    }
    if (current && selected) {
      detail = this._t("top_consumers_tab_share")
        .replace("{n}", this._percent(selected, view.readings))
        .replace("{name}", () => selected.name);
    }
    const hint = current && open !== undefined ? `. ${this._t(open ? "top_consumers_show_fewer" : "top_consumers_show_all")}` : "";
    return html`<button
      type="button"
      class="mosaic-tab ${tab} ${current ? "on" : ""}"
      aria-pressed=${String(current)}
      aria-label=${`${label}, ${value}${unit ? ` ${unit}` : ""}${detail ? `, ${detail}` : ""}${hint}`}
      @click=${() => (!current ? this._selectTab(tab) : open !== undefined ? this._toggleLiveSummary() : undefined)}
    >
      <span class="tab-label">${tab === "live" ? html`<i class="mosaic-dot"></i>` : nothing}<span>${label}</span></span>
      <span class="tab-value">${value}${unit ? html`<small>${unit}</small>` : nothing}</span>
      <span class="tab-detail">${detail}</span>
    </button>`;
  }

  private _inConfigOrder(rows: ConsumerRow[]): ConsumerRow[] {
    const order = new Map(this._sourceEntities().map((e, index) => [e.entity, index]));
    const at = (r: ConsumerRow) => order.get(r.key) ?? order.size;
    return [...rows].sort((a, b) => at(a) - at(b));
  }

  private _tileTone(row: ConsumerRow, value: number, { usage, readings }: MosaicView): string {
    if (row.key === UNTRACKED) return "var(--primary-text-color)";
    return (row.ownColor ? cssValue(row.color) : undefined)
      ?? (usage ? shareTone(value / readings.denominator) : powerTone(value));
  }

  /** Left and width are shares of the card, so the tiles fill it while it is resized. */
  private _tilePlace({ x, y, w, h }: MosaicRect): string {
    const full = this._mosaicWidth + MOSAIC_GAP;
    const share = (px: number) => `calc((100% + ${MOSAIC_GAP}px) * ${(px / full).toFixed(4)}`;
    return `left: ${share(x)}); top: ${y.toFixed(1)}px; width: ${share(w + MOSAIC_GAP)} - ${MOSAIC_GAP}px); height: ${h.toFixed(1)}px;`;
  }

  private _renderTile(row: ConsumerRow, rect: MosaicRect, steadyWatts: number, share: string, light: boolean, view: MosaicView) {
    const tone = this._tileTone(row, steadyWatts, view);
    const untracked = row.key === UNTRACKED;
    const surface = untracked ? tintOn(this, tone, undefined, 7) : mixOnSurface(this, tone, light ? MOSAIC_TINT_LIGHT : MOSAIC_TINT);
    const style = `${this._tilePlace(rect)} background-color: ${surface}; `
      + `--tile-ink: ${foregroundOn(tone, surface, 3, this)}; --tile-sheen: ${sheenSeconds(steadyWatts)}s;`;
    return html`<button
      type="button"
      class="tile ${mosaicTileSize(rect)} ${untracked || view.usage ? "" : "live"} ${this._selected === row.key ? "selected" : ""}"
      style=${style}
      title=${row.name}
      aria-label=${`${share}, ${this._amountText(row.value, view)}`}
      @click=${() => this._tapTile(row, view)}
    >${this._renderTileContent(row.icon, row.name, row.value, view)}</button>`;
  }

  private _renderTileContent(icon: string, name: string, value: number, view: MosaicView) {
    return html`<ha-icon icon=${icon}></ha-icon><span class="tile-label">${this._renderTileLabel(name, value, view)}</span>`;
  }

  private _renderTileLabel(name: string, amount: number, view: MosaicView) {
    const { value, unit } = this._amount(amount, view);
    return html`<span class="tile-name">${name}</span><span class="tile-power">${value}${unit ? html`<small>${unit}</small>` : nothing}</span>`;
  }

  private _renderLiveGauge(live: ConsumerTotals, rows: ConsumerRow[], showNote: boolean) {
    const note = live.untracked > 0
      ? this._t("top_consumers_untracked_power").replace("{power}", this._formatValue(live.untracked))
      : live.exceedsTotal
        ? this._t("top_consumers_power_mismatch")
        : this._config?.power_entity && live.total === undefined
          ? this._t("top_consumers_home_unavailable")
          : "";
    return html`
      <div class="live-gauge">
        <div class="live-track" aria-hidden="true">
          ${repeat(rows, (r) => r.key, (r) => html`
            <span class="live-segment" title=${`${r.name}: ${this._formatValue(r.value)}`}
              style=${`width:${(r.value / live.denominator) * 100}%;background-color:${cssValue(fillColor(this, r.color)) ?? "var(--tc-accent)"};`}></span>
          `)}
        </div>
        ${showNote && note ? html`<div class="live-note">${note}</div>` : nothing}
      </div>
    `;
  }

  private _renderRow(
    row: ConsumerRow,
    maxValue: number,
    total: number,
    costMode: boolean,
    currency: string,
    trackedOnly: boolean,
  ) {
    const rowValue = costMode ? (row.cost ?? 0) : row.value;
    const barPct = Math.max(0, Math.min(100, (rowValue / maxValue) * 100));
    const pctOfTotal = total > 0 ? Math.round((rowValue / total) * 100) : 0;
    const subtitle = costMode
      ? `${this._formatKwh(row.value)} kWh · ${pctOfTotal} % ${this._t("top_consumers_of_total_cost")}`
      : `${pctOfTotal} % ${this._t(trackedOnly ? "top_consumers_of_tracked_power" : "top_consumers_of_total")}`;
    return html`
      <div
        class="row"
        data-row-key=${row.key}
        role="button"
        tabindex="0"
        aria-label=${row.name}
        @click=${this._moreInfo(row.entity)}
        @keydown=${activateOnKey(this._moreInfo(row.entity))}
        title=${row.name}
      >
        <div class="bar-fill" style=${`width: ${barPct}%; background: ${tintOn(this, row.color, undefined, 22)};`}></div>
        <div class="icon-squircle" style=${`background: ${tintOn(this, row.color, undefined, 20)}; color: ${tintInk(this, row.color, undefined, 20, 3)};`}>
          <ha-icon icon=${row.icon}></ha-icon>
        </div>
        <div class="row-text">
          <div class="row-name">${row.name}</div>
          <div class="row-percent">${subtitle}</div>
        </div>
        <div class="row-value" style=${`color: ${foregroundOn(row.color, this._rowSurface(), 4.5)};`}>
          ${this._formatValue(rowValue, costMode, currency)}
        </div>
      </div>
    `;
  }

  private _renderCompactRow(row: ConsumerRow, costMode: boolean, currency: string) {
    const rowValue = costMode ? (row.cost ?? 0) : row.value;
    return html`
      <div
        class="row compact"
        data-row-key=${row.key}
        role="button"
        tabindex="0"
        aria-label=${row.name}
        @click=${this._moreInfo(row.entity)}
        @keydown=${activateOnKey(this._moreInfo(row.entity))}
        title=${row.name}
      >
        <div class="icon-squircle small" style=${`background: ${tintOn(this, row.color, undefined, 20)}; color: ${tintInk(this, row.color, undefined, 20, 3)};`}>
          <ha-icon icon=${row.icon}></ha-icon>
        </div>
        <div class="row-name">${row.name}</div>
        <div class="row-value" style=${`color: ${foregroundOn(row.color, this._rowSurface(), 4.5)};`}>
          ${this._formatValue(rowValue, costMode, currency)}
        </div>
      </div>
    `;
  }

  static styles = [
    glassCardStyles,
    cardHeaderStyles,
    mosaicStyles,
    css`
      .total-value {
        flex-shrink: 0;
        text-align: right;
      }

      .total-number {
        font-size: 20px;
        font-weight: 700;
        line-height: 1.1;
        color: var(--tc-accent-fg, var(--tc-accent));
      }

      .total-unit {
        font-size: 11px;
        opacity: 0.6;
        color: var(--m3p-secondary-text);
      }

      .live-gauge {
        display: grid;
        gap: 5px;
      }

      .live-track {
        display: flex;
        height: 10px;
        overflow: hidden;
        border-radius: 999px;
        background: var(--divider-color, var(--tc-row-bg));
      }

      .live-segment {
        flex: 0 0 auto;
      }

      .live-note {
        color: var(--m3p-secondary-text);
        font-size: 11px;
        text-align: end;
      }

      .row-list {
        display: flex;
        flex-direction: column;
        gap: ${TOP_CONSUMERS_ROW_GAP}px;
      }

      .row {
        position: relative;
        height: ${TOP_CONSUMERS_ROW_HEIGHT}px;
        border-radius: ${TOP_CONSUMERS_ROW_RADIUS}px;
        background: var(--tc-row-bg);
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 0 12px;
        overflow: hidden;
        cursor: pointer;
        box-sizing: border-box;
        transition: border-radius 350ms ${EASING};
      }

      .row:active {
        border-radius: ${TOP_CONSUMERS_ROW_RADIUS_ACTIVE}px;
      }

      .row:focus-visible {
        outline: 2px solid var(--primary-color);
        outline-offset: 2px;
      }

      .row.compact {
        height: ${TOP_CONSUMERS_COMPACT_ROW_HEIGHT}px;
        border-radius: ${TOP_CONSUMERS_COMPACT_ROW_RADIUS}px;
        opacity: 0.65;
      }

      .bar-fill {
        position: absolute;
        inset: 0 auto 0 0;
        border-radius: inherit;
        pointer-events: none;
      }

      .icon-squircle {
        position: relative;
        flex-shrink: 0;
        width: ${TOP_CONSUMERS_ICON_SIZE}px;
        height: ${TOP_CONSUMERS_ICON_SIZE}px;
        border-radius: ${TOP_CONSUMERS_ICON_RADIUS}px;
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .icon-squircle.small {
        width: 22px;
        height: 22px;
        border-radius: 8px;
      }

      .icon-squircle ha-icon {
        --mdc-icon-size: 17px;
      }

      .icon-squircle.small ha-icon {
        --mdc-icon-size: 13px;
      }

      .row-text {
        position: relative;
        flex: 1;
        min-width: 0;
      }

      .row-name {
        position: relative;
        font-size: 13px;
        font-weight: 500;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: var(--m3p-text);
      }

      .row.compact .row-name {
        flex: 1;
        min-width: 0;
      }

      .row-percent {
        font-size: 10px;
        opacity: 0.5;
        color: var(--m3p-secondary-text);
      }

      .row-value {
        position: relative;
        flex-shrink: 0;
        font-size: 14px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }

      .rest-toggle {
        width: 100%;
        height: ${TOP_CONSUMERS_REST_ROW_HEIGHT}px;
        border-radius: ${TOP_CONSUMERS_REST_ROW_RADIUS}px;
        border: none;
        background: color-mix(in srgb, var(--primary-text-color) 5%, var(--ha-card-background, var(--card-background-color)));
        color: var(--m3p-text);
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 0 14px;
        font-size: 13px;
        font-family: inherit;
        cursor: pointer;
        transition: border-radius 350ms ${EASING};
      }

      .rest-toggle.open {
        border-radius: ${TOP_CONSUMERS_REST_ROW_RADIUS_OPEN}px;
      }

      .rest-toggle ha-icon {
        --mdc-icon-size: 18px;
      }

      .rest-label {
        flex: 1;
        text-align: left;
      }

      .rest-sum {
        font-weight: 700;
      }

      .chevron {
        transition: transform 250ms ${EASING};
      }

      .summary-chevron {
        --mdc-icon-size: 14px;
        vertical-align: middle;
      }

      .summary-chevron.open,
      .rest-toggle.open .chevron {
        transform: rotate(180deg);
      }

      .card-inner.no-animations .rest-toggle,
      .card-inner.no-animations .chevron,
      .card-inner.no-animations .row {
        transition: none;
      }

      .empty-state {
        text-align: center;
        font-size: 13px;
        opacity: 0.6;
        padding: 16px 0;
        color: var(--m3p-secondary-text);
      }

      .empty-state a {
        display: block;
        margin-top: 6px;
        color: var(--tc-accent-fg, var(--tc-accent));
      }

      /* Safari gained color-mix() in 16.2, and an iPod touch 7 or an iPad Air 2
         stops at iOS 15. A plain declaration before each mix cannot serve as the
         fallback: every one of them contains var(), which defers the check until
         after substitution, where failure yields unset rather than the previous
         declaration — the tint did not fade, the fill disappeared entirely. This
         block is the one those browsers alone can see; the tint is what it gives
         up. Backticks are not allowed in here: this is a css template literal. */
      @supports not (color: color-mix(in srgb, red 50%, blue)) {
        .rest-toggle {
          background: var(--ha-card-background, var(--card-background-color));
        }
      }
      `,
  ];
}

declare global {
  interface HTMLElementTagNameMap {
    "m3-top-consumers-card": M3TopConsumersCard;
  }
}

const windowWithCards = window as unknown as {
  customCards: Array<Record<string, unknown>>;
};
windowWithCards.customCards = windowWithCards.customCards || [];
windowWithCards.customCards.push({
  type: "m3-top-consumers-card",
  name: "M3 Top Consumers Card",
  description:
    "Ein Material-3-Ranking der größten Einzelverbraucher aus dem Energie-Dashboard.",
  preview: true,
  documentationURL: "https://github.com/j0sp0r/m3-cards",
});
