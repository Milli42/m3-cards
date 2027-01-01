import { LitElement, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { HomeAssistant, LovelaceCardEditor, M3UnraidCardConfig } from "./types";
import { DEFAULT_UNRAID_CPU_HOT, DEFAULT_UNRAID_HDD_HOT, DEFAULT_UNRAID_NVME_HOT, DEFAULT_UNRAID_RADIUS } from "./const";
import { localize, type TranslationKey } from "./localize";
import {
  cornerPresetPatch,
  initAppearanceState,
  radiusPresetPatch,
  renderAppearanceSection,
  type AppearanceState,
} from "./shared/appearance-editor";
import { colorRow, editorStyles, fireEvent, type SchemaEntry } from "./shared/editor-helpers";
import { radiusLabelMap } from "./shared/radius-editor";

// Any sensor, for temperatures too: a template, MQTT or command line sensor
// often has no device class, and a filter on it would hide the right one.
const sensor = (name: string): SchemaEntry => ({ name, selector: { entity: { filter: { domain: "sensor" } } } });
const number = (name: string, unit: string, max: number): SchemaEntry => ({
  name,
  selector: { number: { min: 0, max, step: 1, mode: "box", unit_of_measurement: unit } },
});
const press = (name: string): SchemaEntry => ({
  name,
  selector: { entity: { filter: { domain: ["button", "input_button", "script", "switch", "input_boolean"] } } },
});
const drive = (key: string): SchemaEntry[] => [
  sensor(`${key}_temperature`),
  sensor(`${key}_free`),
  sensor(`${key}_used`),
  number(`${key}_size`, "GB", 1000000),
];

const SYSTEM = [sensor("cpu_usage"), sensor("cpu_temperature"), sensor("ram_usage")];
const NVME = [...drive("nvme"), ...drive("nvme_2")];
const HDD = [{ name: "hdd_name", selector: { text: {} } }, ...drive("hdd")];
const PARITY: SchemaEntry[] = [
  sensor("parity_temperature"),
  { name: "parity_status", selector: { entity: { filter: { domain: ["sensor", "binary_sensor"] } } } },
  sensor("parity_progress"),
  press("parity_start"),
  press("parity_stop"),
  { name: "parity_confirm", selector: { boolean: {} } },
];
const LIMITS = [number("cpu_hot", "°C", 120), number("nvme_hot", "°C", 120), number("hdd_hot", "°C", 120)];

/** The fields of the server itself, for the test. */
export const UNRAID_SCHEMA: SchemaEntry[] = [...SYSTEM, ...NVME, ...HDD, ...PARITY];

const LABELS: Record<string, TranslationKey> = {
  name: "editor_name",
  cpu_usage: "editor_unraid_cpu_usage",
  cpu_temperature: "editor_unraid_cpu_temperature",
  ram_usage: "editor_unraid_ram_usage",
  hdd_name: "editor_name",
  parity_temperature: "editor_unraid_parity_temperature",
  parity_status: "editor_unraid_parity_status",
  parity_progress: "editor_unraid_parity_progress",
  parity_start: "editor_unraid_parity_start",
  parity_stop: "editor_unraid_parity_stop",
  parity_confirm: "editor_unraid_parity_confirm",
  cpu_hot: "editor_unraid_cpu_hot",
  nvme_hot: "editor_unraid_nvme_hot",
  hdd_hot: "editor_unraid_hdd_hot",
  animation: "editor_progress_animation",
  glass_background: "editor_glass_background",
  ...radiusLabelMap,
};

const DRIVE_LABELS: Record<string, TranslationKey> = {
  temperature: "editor_unraid_temperature",
  free: "editor_unraid_free",
  used: "editor_unraid_used",
  size: "editor_unraid_size",
};

type ColorField = "accent_color" | "text_color" | "secondary_text_color" | "card_background";

@customElement("m3-unraid-card-editor")
export class M3UnraidCardEditor extends LitElement implements LovelaceCardEditor {
  @property({ attribute: false }) public hass?: HomeAssistant;

  @state() private _config?: M3UnraidCardConfig;
  @state() private _appearance: AppearanceState = { showCustomRadius: false, showCorners: false, cornerCustom: {} };

  public setConfig(config: M3UnraidCardConfig): void {
    this._config = config;
    this._appearance = initAppearanceState(config, DEFAULT_UNRAID_RADIUS);
  }

  private get _language(): string {
    return this.hass?.locale?.language ?? this.hass?.language ?? "en";
  }

  private _t(key: TranslationKey): string {
    return localize(key, this._language);
  }

  private _computeLabel = (schema: SchemaEntry): string => {
    const key = LABELS[schema.name];
    if (key) return this._t(key);
    const part = schema.name.match(/^(?:nvme|hdd)(_2)?_(temperature|free|used|size)$/);
    if (!part) return schema.name;
    const label = this._t(DRIVE_LABELS[part[2]]);
    return part[1] ? this._t("editor_unraid_second").replace("{label}", label) : label;
  };

  private _save(config: M3UnraidCardConfig): void {
    this._config = config;
    fireEvent(this, "config-changed", { config });
  }

  private _valueChanged(ev: CustomEvent): void {
    if (!this._config) return;
    // A cleared field comes back empty. Left in, it would be an entity called "".
    const next = { ...this._config, ...ev.detail.value } as Record<string, unknown>;
    for (const [key, value] of Object.entries(next)) if (value === "" || value === undefined || value === null) delete next[key];
    this._save(next as unknown as M3UnraidCardConfig);
  }

  private _colorChanged(field: ColorField, value: string): void {
    if (!this._config) return;
    const { [field]: _removed, ...rest } = this._config;
    this._save(value ? { ...rest, [field]: value } : rest);
  }

  private _radiusPresetChanged(ev: CustomEvent): void {
    if (!this._config) return;
    const patch = radiusPresetPatch(ev.detail.value.radius_preset as string);
    this._appearance = { ...this._appearance, showCustomRadius: patch.showCustomRadius };
    if (patch.radius !== undefined) this._save({ ...this._config, radius: patch.radius });
  }

  private _cornersToggleChanged(ev: CustomEvent): void {
    if (!this._config) return;
    const showCorners = ev.detail.value.use_corners as boolean;
    this._appearance = { ...this._appearance, showCorners };
    if (!showCorners) {
      const { corners: _dropped, ...rest } = this._config;
      this._save(rest);
    }
  }

  private _cornerPresetChanged(key: string, ev: CustomEvent): void {
    if (!this._config) return;
    const patch = cornerPresetPatch(ev.detail.value[key] as string);
    this._appearance = { ...this._appearance, cornerCustom: { ...this._appearance.cornerCustom, [key]: patch.custom } };
    if (patch.px !== undefined) this._save({ ...this._config, corners: { ...(this._config.corners ?? {}), [key]: patch.px } });
  }

  private _cornerValueChanged(key: string, ev: CustomEvent): void {
    if (!this._config) return;
    this._save({ ...this._config, corners: { ...(this._config.corners ?? {}), [key]: ev.detail.value[key] as number } });
  }

  private _form(schema: SchemaEntry[], defaults: Record<string, unknown> = {}) {
    const config = this._config as unknown as Record<string, unknown>;
    return html`<ha-form
      .hass=${this.hass}
      .data=${Object.fromEntries(schema.map(({ name }) => [name, config[name] ?? defaults[name]]))}
      .schema=${schema}
      .computeLabel=${this._computeLabel}
      @value-changed=${this._valueChanged}
    ></ha-form>`;
  }

  private _panel(title: TranslationKey, icon: string, body: unknown, expanded = false) {
    return html`<ha-expansion-panel outlined .header=${this._t(title)} ?expanded=${expanded}>
      <ha-icon slot="leading-icon" icon=${icon}></ha-icon>
      <div class="panel-content">${body}</div>
    </ha-expansion-panel>`;
  }

  protected render() {
    if (!this.hass || !this._config) return nothing;
    const cfg = this._config;
    // A start or stop written as a full action in YAML has no place in an
    // entity field, so the field stays away and the action is kept.
    const parity = PARITY.filter(
      ({ name }) => !((name === "parity_start" || name === "parity_stop") && typeof cfg[name] === "object"),
    );
    const colors: [ColorField, TranslationKey][] = [
      ["accent_color", "editor_unraid_accent"],
      ["text_color", "editor_progress_text_color"],
      ["secondary_text_color", "editor_progress_secondary_text_color"],
      ["card_background", "editor_progress_card_background"],
    ];
    const animation: SchemaEntry = {
      name: "animation",
      selector: {
        select: {
          mode: "dropdown",
          options: (["auto", "on", "off"] as const).map((value) => ({
            value,
            label: this._t(`editor_progress_animation_${value}`),
          })),
        },
      },
    };

    return html`
      <div class="editor">
        ${this._form([{ name: "name", selector: { text: {} } }])}
        ${this._panel("editor_unraid_system", "mdi:cpu-64-bit", this._form(SYSTEM), true)}
        ${this._panel(
          "editor_unraid_nvme",
          "mdi:expansion-card-variant",
          html`${this._form(NVME)}
            <div class="hint">${this._t("editor_unraid_size_hint")}</div>`,
        )}
        ${this._panel(
          "editor_unraid_hdd",
          "mdi:harddisk",
          html`${this._form(HDD)}
            <div class="hint">${this._t("editor_unraid_size_hint")}</div>`,
        )}
        ${this._panel("editor_unraid_parity", "mdi:shield-sync", this._form(parity, { parity_confirm: true }))}
        ${this._panel(
          "editor_nas_thresholds",
          "mdi:thermometer",
          html`${this._form(LIMITS, {
              cpu_hot: DEFAULT_UNRAID_CPU_HOT,
              nvme_hot: DEFAULT_UNRAID_NVME_HOT,
              hdd_hot: DEFAULT_UNRAID_HDD_HOT,
            })}
            <div class="hint">${this._t("editor_unraid_hot_hint")}</div>`,
        )}
        ${this._panel(
          "editor_progress_colors",
          "mdi:palette-outline",
          colors.map(([field, label]) => colorRow(this._t(label), cfg[field], (v) => this._colorChanged(field, v))),
        )}
        ${this._panel("editor_progress_animation", "mdi:wave", this._form([animation], { animation: "auto" }))}
        ${renderAppearanceSection({
          hass: this.hass,
          language: this._language,
          config: cfg,
          defaultRadius: DEFAULT_UNRAID_RADIUS,
          state: this._appearance,
          computeLabel: this._computeLabel,
          onValueChanged: this._valueChanged.bind(this),
          onRadiusPresetChanged: this._radiusPresetChanged.bind(this),
          onCornersToggleChanged: this._cornersToggleChanged.bind(this),
          onCornerPresetChanged: this._cornerPresetChanged.bind(this),
          onCornerValueChanged: this._cornerValueChanged.bind(this),
        })}
      </div>
    `;
  }

  static styles = editorStyles;
}

declare global {
  interface HTMLElementTagNameMap {
    "m3-unraid-card-editor": M3UnraidCardEditor;
  }
}
