import { LitElement, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { localize, type TranslationKey } from "./localize";
import { stampVersion } from "./shared/config-migration";
import { editorStyles, fireEvent, type SchemaEntry } from "./shared/editor-helpers";
import type { HomeAssistant, LovelaceCardEditor, M3BlindsOverviewCardConfig } from "./types";

const LABELS = {
  name: "editor_name",
  icon: "editor_icon",
  view: "editor_lights_view",
  include_entities: "editor_lights_include_entities",
  exclude_entities: "editor_lights_exclude_entities",
  include_area: "editor_lights_include_area",
  exclude_area: "editor_lights_exclude_area",
  include_labels: "editor_lights_include_labels",
  exclude_labels: "editor_lights_exclude_labels",
  show_header: "editor_show_header",
  glass_background: "editor_glass_background",
} as const satisfies Record<string, TranslationKey>;

@customElement("m3-blinds-overview-card-editor")
export class M3BlindsOverviewCardEditor extends LitElement implements LovelaceCardEditor {
  @property({ attribute: false }) public hass?: HomeAssistant;
  @state() private _config?: M3BlindsOverviewCardConfig;

  public setConfig(config: M3BlindsOverviewCardConfig): void { this._config = config; }

  private _t(key: TranslationKey): string {
    return localize(key, this.hass?.locale?.language ?? this.hass?.language ?? "en");
  }

  private _computeLabel = ({ name }: SchemaEntry): string => this._t(LABELS[name as keyof typeof LABELS]);

  private _valueChanged(event: CustomEvent<{ value: Partial<M3BlindsOverviewCardConfig> }>): void {
    if (!this._config) return;
    const config = { ...this._config };
    const value = event.detail.value;
    const fields = Object.keys(LABELS) as (keyof typeof LABELS)[];
    for (const field of fields) delete config[field];
    this._config = stampVersion({ ...config, ...Object.fromEntries(fields.map((field) => [field, value[field]]).filter(([, item]) => item !== undefined)) });
    fireEvent(this, "config-changed", { config: this._config });
  }

  protected render() {
    if (!this.hass || !this._config) return nothing;
    const covers = { entity: { domain: ["cover"], multiple: true } };
    const area = { area: { multiple: true } };
    const labels = { label: { multiple: true } };
    const schema: SchemaEntry[] = [
      { name: "name", selector: { text: {} } },
      { name: "icon", selector: { icon: {} } },
      { name: "view", selector: { select: { mode: "dropdown", options: [
        { value: "rooms", label: this._t("editor_lights_view_rooms") },
        { value: "entities", label: this._t("editor_blinds_view_entities") },
      ] } } },
      { name: "include_entities", selector: covers },
      { name: "exclude_entities", selector: covers },
      { name: "include_area", selector: area },
      { name: "exclude_area", selector: area },
      { name: "include_labels", selector: labels },
      { name: "exclude_labels", selector: labels },
      { name: "show_header", selector: { boolean: {} } },
      { name: "glass_background", selector: { boolean: {} } },
    ];
    const cfg = this._config;
    const data = {
      name: cfg.name, icon: cfg.icon, view: cfg.view ?? "rooms",
      include_entities: cfg.include_entities, exclude_entities: cfg.exclude_entities,
      include_area: cfg.include_area, exclude_area: cfg.exclude_area,
      include_labels: cfg.include_labels, exclude_labels: cfg.exclude_labels,
      show_header: cfg.show_header ?? true, glass_background: cfg.glass_background ?? true,
    };
    return html`<div class="editor"><ha-form .hass=${this.hass} .data=${data} .schema=${schema}
      .computeLabel=${this._computeLabel} @value-changed=${this._valueChanged}></ha-form></div>`;
  }

  static styles = editorStyles;
}

declare global {
  interface HTMLElementTagNameMap { "m3-blinds-overview-card-editor": M3BlindsOverviewCardEditor; }
}
