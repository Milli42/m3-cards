import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { CameraConfig, CameraGroupConfig, HomeAssistant, LovelaceCardEditor, M3CameraCardConfig } from "./types";
import { DEFAULT_CAMERA_RADIUS } from "./const";
import { localize, type TranslationKey } from "./localize";
import {
  cornerPresetPatch,
  initAppearanceState,
  radiusPresetPatch,
  renderAppearanceSection,
  type AppearanceState,
} from "./shared/appearance-editor";
import { cameraName, cameraPtz } from "./shared/camera";
import { colorRow, editorStyles, fireEvent, type SchemaEntry } from "./shared/editor-helpers";
import { moveChip } from "./shared/info-chips-editor";
import { radiusLabelMap } from "./shared/radius-editor";

const text = (name: string): SchemaEntry => ({ name, selector: { text: {} } });
const GROUP: SchemaEntry[] = [text("name"), { name: "icon", selector: { icon: {} } }];
const CAMERA: SchemaEntry[] = [
  { name: "entity", selector: { entity: { filter: { domain: "camera" } } } },
  text("url"),
  text("name"),
  { name: "motion", selector: { entity: { multiple: true, filter: { domain: ["binary_sensor", "input_boolean"] } } } },
];
const PTZ: SchemaEntry[] = ["left", "right", "up", "down", "zoom_in", "zoom_out", "home", "stop"].map((name) => ({
  name,
  selector: { entity: { filter: { domain: ["button", "input_button", "script", "switch", "scene"] } } },
}));

const LABELS: Record<string, TranslationKey> = {
  name: "editor_name",
  icon: "editor_icon",
  entity: "editor_camera_entity",
  url: "editor_camera_url",
  motion: "editor_camera_motion",
  left: "camera_left",
  right: "camera_right",
  up: "camera_up",
  down: "camera_down",
  zoom_in: "camera_zoom_in",
  zoom_out: "camera_zoom_out",
  home: "camera_home",
  stop: "editor_camera_stop",
  start: "editor_camera_start",
  aspect_ratio: "editor_camera_aspect",
  fit: "editor_camera_fit",
  animation: "editor_progress_animation",
  glass_background: "editor_glass_background",
  ...radiusLabelMap,
};

type ColorField = "accent_color" | "text_color" | "secondary_text_color" | "card_background";

/** Drops what a cleared field leaves behind, so that it does not count as set. */
function prune<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== "" && v !== undefined && v !== null && !(Array.isArray(v) && !v.length)),
  ) as T;
}

@customElement("m3-camera-card-editor")
export class M3CameraCardEditor extends LitElement implements LovelaceCardEditor {
  @property({ attribute: false }) public hass?: HomeAssistant;

  @state() private _config?: M3CameraCardConfig;
  @state() private _appearance: AppearanceState = { showCustomRadius: false, showCorners: false, cornerCustom: {} };

  public setConfig(config: M3CameraCardConfig): void {
    this._config = config;
    this._appearance = initAppearanceState(config, DEFAULT_CAMERA_RADIUS);
  }

  private _t(key: TranslationKey): string {
    return localize(key, this.hass?.locale?.language ?? this.hass?.language ?? "en");
  }

  private _computeLabel = (schema: SchemaEntry): string => {
    const key = LABELS[schema.name];
    return key ? this._t(key) : schema.name;
  };

  private _save(config: M3CameraCardConfig): void {
    this._config = config;
    fireEvent(this, "config-changed", { config });
  }

  private _valueChanged(ev: CustomEvent): void {
    if (this._config) this._save(prune({ ...this._config, ...ev.detail.value }));
  }

  // ---- buttons and cameras ----------------------------------------------------------

  private get _groups(): CameraGroupConfig[] {
    return this._config?.groups ?? [];
  }

  private _cameras(group: CameraGroupConfig): CameraConfig[] {
    return (group.cameras ?? []).map((c) => (typeof c === "string" ? { entity: c } : c));
  }

  private _setGroups(groups: CameraGroupConfig[]): void {
    if (this._config) this._save({ ...this._config, groups });
  }

  private _patchGroup(index: number, patch: Partial<CameraGroupConfig>): void {
    this._setGroups(this._groups.map((g, i) => (i === index ? { ...prune({ ...g, ...patch }), cameras: patch.cameras ?? g.cameras ?? [] } : g)));
  }

  private _patchCamera(group: number, index: number, patch: Partial<CameraConfig>): void {
    const cameras = this._cameras(this._groups[group]);
    this._patchGroup(group, { cameras: cameras.map((c, i) => (i === index ? prune({ ...c, ...patch }) : c)) });
  }

  private _form(schema: SchemaEntry[], data: object, changed: (value: Record<string, unknown>) => void) {
    return html`<ha-form
      .hass=${this.hass}
      .data=${data}
      .schema=${schema}
      .computeLabel=${this._computeLabel}
      @value-changed=${(ev: CustomEvent) => {
        ev.stopPropagation();
        changed(ev.detail.value as Record<string, unknown>);
      }}
    ></ha-form>`;
  }

  private _arrows(index: number, count: number, move: (by: -1 | 1) => void) {
    const arrow = (by: -1 | 1, label: TranslationKey, disabled: boolean) => html`<ha-icon-button
      .label=${this._t(label)}
      .disabled=${disabled}
      @click=${() => move(by)}
      ><ha-icon icon=${by < 0 ? "mdi:arrow-up" : "mdi:arrow-down"}></ha-icon
    ></ha-icon-button>`;
    return count < 2
      ? nothing
      : html`${arrow(-1, "editor_chips_move_up", index === 0)}${arrow(1, "editor_chips_move_down", index === count - 1)}`;
  }

  private _renderPtz(camera: CameraConfig, group: number, index: number) {
    const ptz = cameraPtz(camera, this.hass) ?? {};
    // A block copied from a WebRTC Camera card has no place in entity fields.
    const yaml = Object.keys(ptz).some((key) => key === "service" || /^(service|data)_/.test(key));
    return html`<ha-expansion-panel outlined .header=${this._t("editor_camera_ptz")}>
      <div class="panel-content">
        ${yaml
          ? html`<div class="hint">${this._t("editor_camera_ptz_yaml")}</div>`
          : html`${this._form(PTZ, ptz, (value) => {
                const next = prune({ ...ptz, ...value });
                this._patchCamera(group, index, { ptz: Object.keys(next).length ? next : undefined });
              })}
              <div class="hint">${this._t("editor_camera_ptz_hint")}</div>`}
      </div>
    </ha-expansion-panel>`;
  }

  private _renderCamera(camera: CameraConfig, group: number, index: number, cameras: CameraConfig[]) {
    const title = cameraName(camera, this.hass) || this._t("editor_camera_camera").replace("{n}", String(index + 1));
    const data = { ...camera, motion: typeof camera.motion === "string" ? [camera.motion] : (camera.motion ?? []) };
    return html`<div class="entry">
      <div class="entry-head">
        <span class="entry-title">${title}</span>
        ${this._arrows(index, cameras.length, (by) => {
          const next = moveChip(cameras, index, by);
          if (next) this._patchGroup(group, { cameras: next });
        })}
      </div>
      ${this._form(CAMERA, data, (value) => this._patchCamera(group, index, value))}${this._renderPtz(camera, group, index)}
      <ha-button class="remove" @click=${() => this._patchGroup(group, { cameras: cameras.filter((_, i) => i !== index) })}
        >${this._t("editor_camera_remove_camera")}</ha-button
      >
    </div>`;
  }

  private _renderGroup(group: CameraGroupConfig, index: number) {
    const cameras = this._cameras(group);
    const title =
      group.name || (cameras[0] && cameraName(cameras[0], this.hass)) || this._t("editor_camera_group").replace("{n}", String(index + 1));
    return html`<ha-expansion-panel outlined .header=${title}>
      <ha-icon slot="leading-icon" icon=${group.icon || "mdi:cctv"}></ha-icon>
      <div class="panel-content">
        ${this._form(GROUP, group, (value) => this._patchGroup(index, value))}
        ${cameras.map((camera, i) => this._renderCamera(camera, index, i, cameras))}
        <ha-button raised @click=${() => this._patchGroup(index, { cameras: [...cameras, {}] })}
          >${this._t("editor_camera_add_camera")}</ha-button
        >
        <div class="entry-head foot">
          <ha-button class="remove" @click=${() => this._setGroups(this._groups.filter((_, i) => i !== index))}
            >${this._t("editor_camera_remove_group")}</ha-button
          >
          <span class="entry-title"></span>
          ${this._arrows(index, this._groups.length, (by) => {
            const next = moveChip(this._groups, index, by);
            if (next) this._setGroups(next);
          })}
        </div>
      </div>
    </ha-expansion-panel>`;
  }

  // ---- appearance -------------------------------------------------------------------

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

  private _panel(title: TranslationKey, icon: string, body: unknown, expanded = false) {
    return html`<ha-expansion-panel outlined .header=${this._t(title)} ?expanded=${expanded}>
      <ha-icon slot="leading-icon" icon=${icon}></ha-icon>
      <div class="panel-content">${body}</div>
    </ha-expansion-panel>`;
  }

  private _select(name: string, options: [string, TranslationKey][]): SchemaEntry {
    return {
      name,
      selector: { select: { mode: "dropdown", options: options.map(([value, label]) => ({ value, label: this._t(label) })) } },
    };
  }

  protected render() {
    if (!this.hass || !this._config) return nothing;
    const cfg = this._config;
    const save = (value: Record<string, unknown>) => this._save(prune({ ...cfg, ...value }));
    const colors: [ColorField, TranslationKey][] = [
      ["accent_color", "editor_camera_accent"],
      ["text_color", "editor_progress_text_color"],
      ["secondary_text_color", "editor_progress_secondary_text_color"],
      ["card_background", "editor_progress_card_background"],
    ];

    return html`
      <div class="editor">
        ${this._panel(
          "editor_camera_groups",
          "mdi:cctv",
          html`<div class="hint">${this._t("editor_camera_groups_hint")}</div>
            ${this._groups.map((group, i) => this._renderGroup(group, i))}
            <ha-button raised @click=${() => this._setGroups([...this._groups, { cameras: [{}] }])}
              >${this._t("editor_camera_add_group")}</ha-button
            >`,
          true,
        )}
        ${this._panel(
          "editor_camera_view",
          "mdi:aspect-ratio",
          this._form(
            [
              this._select("start", [
                ["first", "editor_camera_start_first"],
                ["closed", "editor_camera_start_closed"],
              ]),
              this._select("fit", [
                ["cover", "editor_camera_fit_cover"],
                ["contain", "editor_camera_fit_contain"],
              ]),
              text("aspect_ratio"),
            ],
            { start: cfg.start ?? "first", fit: cfg.fit ?? "cover", aspect_ratio: String(cfg.aspect_ratio ?? "") },
            save,
          ),
        )}
        ${this._panel(
          "editor_progress_colors",
          "mdi:palette-outline",
          colors.map(([field, label]) => colorRow(this._t(label), cfg[field], (v) => this._colorChanged(field, v))),
        )}
        ${this._panel(
          "editor_progress_animation",
          "mdi:wave",
          this._form(
            [
              this._select("animation", [
                ["auto", "editor_progress_animation_auto"],
                ["on", "editor_progress_animation_on"],
                ["off", "editor_progress_animation_off"],
              ]),
            ],
            { animation: cfg.animation ?? "auto" },
            save,
          ),
        )}
        ${renderAppearanceSection({
          hass: this.hass,
          language: this.hass.locale?.language ?? this.hass.language ?? "en",
          config: cfg,
          defaultRadius: DEFAULT_CAMERA_RADIUS,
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

  static styles = [
    editorStyles,
    css`
      .entry {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 12px;
        border: 1px solid rgba(127, 127, 127, 0.3);
        border-radius: 12px;
      }

      .entry-head {
        display: flex;
        align-items: center;
        gap: 2px;
      }

      .entry-title {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 13px;
        font-weight: 600;
        color: var(--primary-text-color);
      }

      .entry-head ha-icon-button {
        --mdc-icon-button-size: 32px;
        --mdc-icon-size: 18px;
      }

      .remove {
        align-self: flex-end;
        --mdc-theme-primary: var(--error-color, #e57368);
      }
    `,
  ];
}

declare global {
  interface HTMLElementTagNameMap {
    "m3-camera-card-editor": M3CameraCardEditor;
  }
}
