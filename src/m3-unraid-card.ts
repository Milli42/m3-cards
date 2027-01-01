import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type {
  HaActionConfig,
  HomeAssistant,
  LovelaceCard,
  LovelaceCardEditor,
  LovelaceGridOptions,
  M3UnraidCardConfig,
  UnraidParityAction,
} from "./types";
import {
  CARD_VERSION,
  DEFAULT_UNRAID_RADIUS,
  UNRAID_BOARD,
  UNRAID_COLOR_NEUTRAL,
  UNRAID_COLOR_PARITY,
  UNRAID_COLOR_RAM,
  UNRAID_METAL,
  UNRAID_METAL_EDGE,
  UNRAID_PENDING_MS,
  resolveCornerRadius,
} from "./const";
import { localize, type TranslationKey } from "./localize";
import { handleAction } from "./shared/actions";
import { shouldAnimate } from "./shared/animation";
import {
  buildCssVars,
  fillColor,
  foregroundColor,
  foregroundOn,
  onLightSurface,
  resolveCommonColors,
  resolveThemeColor,
  tintInk,
  tintOn,
} from "./shared/color-config";
import { openEntityDetail } from "./shared/entity-detail";
import { formatNumber } from "./shared/formatting";
import { glassCardClass, glassCardStyles } from "./shared/glass-card";
import { hassChangeMatters } from "./shared/should-update";
import { TemplatedCard } from "./shared/templated-card";
import {
  HOT,
  heatTone,
  pressService,
  resolveServer,
  sizeParts,
  unraidEntities,
  type ServerDrive,
  type ServerParity,
  type ServerReadings,
  type Temperature,
} from "./shared/unraid";
import { boardStyles, pulseSeconds, renderCpuRing, renderPlatter, renderStick, renderTraces } from "./shared/unraid-board";

console.info(
  `%c M3-UNRAID-CARD %c v${CARD_VERSION} `,
  "color: #222; background: #a98bff; font-weight: 700; border-radius: 4px 0 0 4px;",
  "color: #a98bff; background: #222; font-weight: 700; border-radius: 0 4px 4px 0;",
);

const BUTTON_TINT = 20;

/**
 * One Unraid server, drawn as its own hardware: every reading sits on the part
 * it belongs to. Color is heat, fill is how much is in use, violet is parity.
 */
@customElement("m3-unraid-card")
export class M3UnraidCard extends TemplatedCard(LitElement) implements LovelaceCard {
  @property({ attribute: false }) public hass?: HomeAssistant;

  @state() private _config?: M3UnraidCardConfig;
  /** What the button last asked for, until the server reports it. */
  @state() private _pending?: "start" | "stop";
  private _pendingTimer?: ReturnType<typeof setTimeout>;

  public static async getConfigElement(): Promise<LovelaceCardEditor> {
    await import("./m3-unraid-card-editor");
    return document.createElement("m3-unraid-card-editor") as unknown as LovelaceCardEditor;
  }

  public static getStubConfig(): M3UnraidCardConfig {
    return { type: "custom:m3-unraid-card" };
  }

  public setConfig(config: M3UnraidCardConfig): void {
    if (!config) throw new Error("m3-unraid-card: invalid configuration");
    this._config = config;
  }

  public getCardSize(): number {
    return 5;
  }

  public getGridOptions(): LovelaceGridOptions {
    return { columns: 12, min_columns: 9 };
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._settle();
  }

  protected shouldUpdate(changed: PropertyValues): boolean {
    return hassChangeMatters(changed, this.hass, unraidEntities(this._config));
  }

  protected willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed);
    if (!this._pending || !this.hass || !this._config) return;
    const running = !!resolveServer(this.hass, this._config).parity?.running;
    if (running === (this._pending === "start")) this._settle();
  }

  private _settle(): void {
    clearTimeout(this._pendingTimer);
    this._pending = undefined;
  }

  private get _language(): string {
    return this.hass?.locale?.language ?? this.hass?.language ?? "en";
  }

  private _t(key: TranslationKey): string {
    return localize(key, this._language);
  }

  private _percentText(value: number | undefined): string {
    return value === undefined ? "–" : `${Math.round(value)}%`;
  }

  private _degrees(t: Temperature | undefined): string {
    return t ? `${Math.round(t.shown)}°` : "–";
  }

  private _size(gigabytes: number | undefined, suffix = ""): TemplateResult {
    if (gigabytes === undefined) return html`<span class="value">–</span>`;
    const { value, digits, unit } = sizeParts(gigabytes);
    const number = formatNumber(this._language, value, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return html`<span class="value">${number}<small>${unit}${suffix}</small></span>`;
  }

  private _sizeText(gigabytes: number): string {
    const { value, digits, unit } = sizeParts(gigabytes);
    return `${formatNumber(this._language, value, { maximumFractionDigits: digits })} ${unit} ${this._t("unraid_free")}`;
  }

  /** The heat color of a part, and the same as ink on the surface it is on. */
  private _heatVars(t: Temperature | undefined, surface: string): string {
    const tone = t ? heatTone(t.heat) : UNRAID_COLOR_NEUTRAL;
    return buildCssVars({ tone, ink: foregroundOn(tone, surface, 4.5, this) });
  }

  // ---- parity check -----------------------------------------------------------

  /** The action behind Start or Stop, or undefined when there is none. */
  private _parityAction(start: boolean): HaActionConfig | undefined {
    const cfg = this._config!;
    // One switch does both, so it need not be entered twice.
    const own: UnraidParityAction | undefined = start ? cfg.parity_start : cfg.parity_stop;
    const shared = !start && typeof cfg.parity_start === "string" && /^(switch|input_boolean)\./.test(cfg.parity_start) ? cfg.parity_start : undefined;
    const source = own || shared;
    if (!source) return undefined;
    const confirmation =
      cfg.parity_confirm === false ? undefined : { text: this._t(start ? "unraid_start_confirm" : "unraid_stop_confirm") };
    if (typeof source !== "string") return { ...(confirmation ? { confirmation } : {}), ...source };
    const service = pressService(source, start);
    return service
      ? { action: "perform-action", perform_action: service, target: { entity_id: source }, ...(confirmation ? { confirmation } : {}) }
      : undefined;
  }

  private _toggleCheck(start: boolean, action: HaActionConfig): void {
    if (!this.hass) return;
    // The confirmation is answered inside handleAction, which does not say how.
    // A service call is the only sign that it went ahead.
    let sent = false;
    const hass = {
      ...this.hass,
      callService: (...args: Parameters<HomeAssistant["callService"]>) => {
        sent = true;
        return this.hass!.callService(...args);
      },
    } as HomeAssistant;
    handleAction(this, hass, action);
    if (!sent) return;
    clearTimeout(this._pendingTimer);
    this._pending = start ? "start" : "stop";
    this._pendingTimer = setTimeout(() => this._settle(), UNRAID_PENDING_MS);
  }

  private _renderButton(parity: ServerParity | undefined, offline: boolean, color: string) {
    if (!parity || offline) return nothing;
    const start = !parity.running;
    const action = this._parityAction(start);
    if (!action) return nothing;
    const key: TranslationKey = this._pending
      ? this._pending === "start"
        ? "unraid_starting"
        : "unraid_stopping"
      : start
        ? "unraid_start"
        : "unraid_stop";
    return html`<button
      class="check ${parity.running ? "running" : ""}"
      style=${`background: ${tintOn(this, color, undefined, BUTTON_TINT)}; color: ${tintInk(this, color, undefined, BUTTON_TINT)};`}
      ?disabled=${!!this._pending}
      @click=${() => this._toggleCheck(start, action)}
    >
      <ha-icon icon=${start ? "mdi:play" : "mdi:stop"}></ha-icon><span>${this._t(key)}</span>
    </button>`;
  }

  // ---- header -------------------------------------------------------------------

  /** The part closest to its limit. It colors the dot, and is named when hot. */
  private _hottest(server: ServerReadings): { name: string; temperature: Temperature } | undefined {
    const several = server.nvme.length > 1;
    const parts: [string, Temperature | undefined][] = [
      [this._t("unraid_cpu"), server.cpu?.temperature],
      ...server.nvme.map((d, i): [string, Temperature | undefined] => [
        several ? this._t("unraid_nvme_n").replace("{n}", String(i + 1)) : this._t("unraid_nvme"),
        d.temperature,
      ]),
      [this._hddName, server.hdd?.temperature],
      [this._t("unraid_parity"), server.parity?.temperature],
    ];
    let top: { name: string; temperature: Temperature } | undefined;
    for (const [name, temperature] of parts) {
      if (temperature && temperature.heat > (top?.temperature.heat ?? -1)) top = { name, temperature };
    }
    return top;
  }

  private get _hddName(): string {
    return this._config?.hdd_name || this._t("unraid_hdd");
  }

  private _subtitle(server: ServerReadings, hottest: { name: string; temperature: Temperature } | undefined): string {
    if (server.offline) return this._t("unraid_offline");
    if (hottest && hottest.temperature.heat >= HOT) {
      return this._t("unraid_hot").replace("{name}", hottest.name).replace("{t}", this._degrees(hottest.temperature));
    }
    const parity = server.parity;
    if (parity?.running) {
      return parity.progress === undefined
        ? this._t("unraid_checking_parity")
        : this._t("unraid_checking_progress").replace("{n}", String(Math.round(parity.progress)));
    }
    if (parity?.status) {
      const word = this._language.startsWith("de") ? parity.status : parity.status.toLowerCase();
      return this._t("unraid_check_status").replace("{status}", word);
    }
    return hottest ? this._t("unraid_cool") : "";
  }

  // ---- the board ------------------------------------------------------------------

  /** A part of the board: a button when a tap has something to open. */
  private _part(cls: string, style: string, label: string, entity: string | undefined, body: unknown) {
    return entity
      ? html`<button class="part ${cls}" style=${style} aria-label=${label} @click=${() => openEntityDetail(this, entity)}>${body}</button>`
      : html`<div class="part ${cls}" style=${style}>${body}</div>`;
  }

  private _renderNvme(drives: ServerDrive[], board: string) {
    const known = drives.filter((d) => d.free !== undefined);
    const wantsFree = !!(this._config?.nvme_free || this._config?.nvme_2_free);
    const free = known.length ? known.reduce((sum, d) => sum + d.free!, 0) : undefined;
    return html`<div class="nvme ${drives.length === 1 ? "single" : ""}">
      <span class="pair"
        ><span class="label">${this._t("unraid_nvme")}</span>${wantsFree
          ? this._size(free, ` ${this._t("unraid_free")}`)
          : nothing}</span
      >
      ${drives.map((d, i) => {
        const name = drives.length > 1 ? this._t("unraid_nvme_n").replace("{n}", String(i + 1)) : this._t("unraid_nvme");
        const label = [name, this._degrees(d.temperature), d.free === undefined ? "" : this._sizeText(d.free)].filter(Boolean).join(", ");
        return this._part(
          "slot",
          this._heatVars(d.temperature, board),
          label,
          d.entity,
          html`${renderStick(d.used)}<span class="degrees">${this._degrees(d.temperature)}</span>`,
        );
      })}
    </div>`;
  }

  private _renderHdd(drive: ServerDrive, metal: string) {
    const hasFree = !!this._config?.hdd_free;
    const label = [this._hddName, drive.free === undefined ? "" : this._sizeText(drive.free), this._degrees(drive.temperature)]
      .filter(Boolean)
      .join(", ");
    return this._part(
      "drive",
      this._heatVars(drive.temperature, metal),
      label,
      drive.entity,
      html`${renderPlatter(drive.used)}<span class="drive-text"
          ><span class="label">${this._hddName}</span>${hasFree
            ? html`${this._size(drive.free)}<span class="label"
                  >${this._t("unraid_free")} ${this._config?.hdd_temperature
                    ? html`<span class="degrees">${this._degrees(drive.temperature)}</span>`
                    : nothing}</span
                >`
            : html`<span class="value">${this._degrees(drive.temperature)}</span>`}</span
        >`,
    );
  }

  private _renderParity(parity: ServerParity, metal: string) {
    const status = parity.running
      ? parity.progress === undefined
        ? this._t("unraid_checking")
        : this._percentText(parity.progress)
      : (parity.status ?? (parity.idle ? this._t("unraid_idle") : ""));
    const name = this._t("unraid_parity");
    const hot = (parity.temperature?.heat ?? 0) >= HOT;
    return this._part(
      `drive parity`,
      `${this._heatVars(parity.temperature, metal)}${hot ? " --value-ink: var(--ink);" : ""}`,
      [name, this._degrees(parity.temperature), status].filter(Boolean).join(", "),
      parity.entity,
      html`${renderPlatter(parity.running ? Math.max(1, parity.progress ?? 100) : undefined)}<span class="drive-text"
          ><span class="label">${name}</span
          >${this._config?.parity_temperature
            ? html`<span class="value big-degrees">${this._degrees(parity.temperature)}</span>`
            : nothing}<span class="label ${parity.failed ? "failed" : ""}">${status}</span></span
        >`,
    );
  }

  protected render() {
    if (!this._config || !this.hass) return nothing;
    const cfg = this._config;
    const server = resolveServer(this.hass, cfg);
    const light = onLightSurface(this);
    const board = light ? UNRAID_BOARD.light : UNRAID_BOARD.dark;
    const metal = light ? UNRAID_METAL.light : UNRAID_METAL.dark;
    const colors = resolveCommonColors(cfg);
    const radius = resolveCornerRadius(cfg.radius ?? DEFAULT_UNRAID_RADIUS, cfg.corners);
    const violet = cfg.accent_color ? resolveThemeColor(cfg.accent_color) : UNRAID_COLOR_PARITY;
    const hottest = this._hottest(server);
    const hot = !!hottest && hottest.temperature.heat >= HOT;
    const tone = hottest ? heatTone(hottest.temperature.heat) : UNRAID_COLOR_NEUTRAL;
    const { cpu, ram, nvme, hdd, parity } = server;
    const empty = !cpu && !ram && !nvme.length && !hdd && !parity;

    const subtitle = this._subtitle(server, hottest);
    const vars = buildCssVars({
      "m3p-text": colors.textColorCss,
      "m3u-tone": tone,
      "m3u-tone-ink": foregroundColor(this, tone),
      "m3u-cpu": cpu?.temperature ? heatTone(cpu.temperature.heat) : UNRAID_COLOR_NEUTRAL,
      "m3u-ram": UNRAID_COLOR_RAM,
      "m3u-parity": fillColor(this, violet),
      "m3u-failed": foregroundOn(heatTone(1), metal, 4.5, this),
      "m3u-beat": `${pulseSeconds(cpu?.usage)}s`,
      "m3u-board": board,
      "m3u-metal": metal,
      "m3u-metal-edge": light ? UNRAID_METAL_EDGE.light : UNRAID_METAL_EDGE.dark,
      "m3u-line": light ? "rgba(0, 0, 0, 0.08)" : "rgba(255, 255, 255, 0.08)",
      "m3u-shine": light ? "#ffffff" : "rgba(255, 255, 255, 0.13)",
      "m3u-well": light ? "rgba(20, 40, 35, 0.13)" : "rgba(0, 0, 0, 0.36)",
      "m3u-trace": light ? "rgba(20, 90, 65, 0.2)" : "rgba(140, 220, 190, 0.17)",
      "m3u-muted": cfg.secondary_text_color ? colors.secondaryTextColorCss : light ? "#51565d" : "#a9adb4",
    });

    return html`
      <ha-card style=${`${vars} border-radius: ${radius};`}>
        <div
          class="card-inner unraid ${glassCardClass(cfg.glass_background)} ${shouldAnimate(cfg.animation) ? "" : "no-animations"}"
          style=${`border-radius: ${radius};${colors.cardBackgroundCss ? ` background: ${colors.cardBackgroundCss};` : ""}`}
        >
          <div class="head">
            <div class="title">
              <div class="name">${cfg.name || this._t("unraid_default_name")}</div>
              ${subtitle
                ? html`<div class="subtitle ${hot ? "hot" : ""}" role="status"><i></i><span>${subtitle}</span></div>`
                : nothing}
            </div>
            ${this._renderButton(parity, server.offline, violet)}
          </div>
          ${empty
            ? html`<div class="board empty">${this._t("unraid_empty")}</div>`
            : html`<div class="board">
                ${cpu && ram && nvme.length > 1 ? renderTraces() : nothing}
                ${cpu || ram || nvme.length
                  ? html`<div class="top">
                      ${cpu
                        ? this._part(
                            "cpu",
                            this._heatVars(cpu.temperature, metal),
                            `${this._t("unraid_cpu")}, ${this._percentText(cpu.usage)}, ${this._degrees(cpu.temperature)}`,
                            cpu.entity,
                            html`${renderCpuRing(cpu.usage)}<span class="label">${this._t("unraid_cpu")}</span
                              ><span class="value">${cfg.cpu_usage ? this._percentText(cpu.usage) : this._degrees(cpu.temperature)}</span
                              >${cfg.cpu_usage && cfg.cpu_temperature
                                ? html`<span class="degrees">${this._degrees(cpu.temperature)}</span>`
                                : nothing}`,
                          )
                        : nothing}
                      ${ram
                        ? this._part(
                            `ram ${nvme.length ? "" : "wide"}`,
                            `--fill: ${(ram.usage ?? 0).toFixed(1)}%;`,
                            `${this._t("unraid_ram")}, ${this._percentText(ram.usage)}`,
                            ram.entity,
                            html`<span class="modules"><i></i><i></i><i></i><i></i></span
                              ><span class="pair"
                                ><span class="label">${this._t("unraid_ram")}</span
                                ><span class="value">${this._percentText(ram.usage)}</span></span
                              >`,
                          )
                        : nothing}
                      ${nvme.length ? this._renderNvme(nvme, board) : nothing}
                    </div>`
                  : nothing}
                ${hdd || parity
                  ? html`<div class="drives">
                      ${hdd ? this._renderHdd(hdd, metal) : nothing}${parity ? this._renderParity(parity, metal) : nothing}
                      ${hdd && parity?.running ? html`<span class="link" aria-hidden="true"></span>` : nothing}
                    </div>`
                  : nothing}
              </div>`}
        </div>
      </ha-card>
    `;
  }

  static styles = [
    glassCardStyles,
    boardStyles,
    css`
      .unraid {
        gap: 8px;
        color: var(--m3p-text);
      }

      .head {
        display: flex;
        align-items: center;
        gap: 8px;
        min-height: 44px;
        padding-left: 6px;
      }

      .title {
        flex: 1;
        min-width: 0;
      }

      .name,
      .subtitle span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .name {
        font-size: 16px;
        line-height: 20px;
        font-weight: 700;
      }

      .subtitle {
        display: flex;
        align-items: center;
        gap: 6px;
        min-height: 18px;
        font-size: 13px;
        line-height: 18px;
        color: var(--m3u-muted);
        font-variant-numeric: tabular-nums;
      }

      .subtitle.hot {
        color: var(--m3u-tone-ink);
        font-weight: 600;
      }

      .subtitle i {
        position: relative;
        flex: none;
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--m3u-tone);
      }

      .subtitle i::after {
        content: "";
        position: absolute;
        inset: 0;
        border-radius: 50%;
        background: var(--m3u-tone);
        animation: m3u-beacon 2s ease-out infinite;
      }

      @keyframes m3u-beacon {
        from {
          transform: scale(1);
          opacity: 0.7;
        }
        to {
          transform: scale(2.6);
          opacity: 0;
        }
      }

      .board.empty {
        padding: 20px;
        font-size: 14px;
        line-height: 20px;
        text-align: center;
        color: var(--m3u-muted);
      }

      .check {
        flex: none;
        display: flex;
        align-items: center;
        gap: 6px;
        height: 44px;
        padding: 0 16px 0 12px;
        border: none;
        border-radius: 22px;
        font: inherit;
        font-size: 14px;
        font-weight: 600;
        white-space: nowrap;
        cursor: pointer;
        touch-action: manipulation;
        transition: border-radius 0.3s;
        --mdc-icon-size: 20px;
      }

      .check.running,
      .check:active {
        border-radius: 13px;
      }

      .check:disabled {
        cursor: default;
        opacity: 0.7;
      }

      .check:focus-visible {
        outline: 2px solid var(--m3p-text);
        outline-offset: 2px;
      }

      .no-animations *,
      .no-animations *::before,
      .no-animations *::after {
        animation: none !important;
        transition: none !important;
      }

      @media (prefers-reduced-motion: reduce) {
        .unraid *,
        .unraid *::before,
        .unraid *::after {
          animation: none !important;
          transition: none !important;
        }
      }
    `,
  ];
}

declare global {
  interface HTMLElementTagNameMap {
    "m3-unraid-card": M3UnraidCard;
  }
}

const windowWithCards = window as unknown as { customCards: Array<Record<string, unknown>> };
windowWithCards.customCards = windowWithCards.customCards || [];
windowWithCards.customCards.push({
  type: "m3-unraid-card",
  name: "M3 Unraid Card",
  description: "An Unraid server as its own hardware: CPU, RAM, NVMe and hard drives with their temperatures, and the parity check.",
  preview: true,
  documentationURL: "https://github.com/j0sp0r/m3-cards",
});
