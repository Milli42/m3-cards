import { css, html, nothing, svg, unsafeCSS, type TemplateResult } from "lit";
import {
  LEVEL_DOTS_MAX,
  LEVEL_FILL_TINT,
  LEVEL_FILL_TINT_LIGHT,
  LEVEL_GRID_GAP,
  LEVEL_GRID_MIN_COL,
  LEVEL_GRID_ROOMY_COL,
  LEVEL_MIN_FILL,
  LEVEL_OFF_TINT,
  LEVEL_SEGMENTS_MAX,
  LEVEL_TILE_HEIGHT,
  LEVEL_TILE_RADIUS_ON,
  LEVEL_TILE_RADIUS_PRESSED,
  LIGHTS_OVERVIEW_COLOR_OFF,
} from "../const";
import { STANDARD_EASING } from "./animation";
import { foregroundColor, foregroundOn, onLightSurface, tintOn } from "./color-config";
import { SLIDER_TOUCH_ACTION } from "./slider-intent";

// The "Level" look shared by the Lights, Blinds and Switches Overview cards
// and the Openings card: a one-line header with a rolling count, and compact
// tiles that fill up to what they stand for. Every card has its own leading
// edge, so they match without being mistaken for one another: a wave for
// light, slats for blinds, a door left ajar for openings, and one segment per
// switch.

export type LevelEdge = "wave" | "slats" | "ajar";

export interface LevelTileContent {
  icon: string;
  name: string;
  value?: string;
  /** Second line under the name. */
  sub?: string | TemplateResult;
  edge?: LevelEdge;
  /** One dot per entity under the name, lit for those that are on. */
  dots?: { on: number; total: number };
  /** Split the fill into one segment per entity instead of a single level. */
  segments?: { on: number; total: number };
  spin?: boolean;
  trailing?: TemplateResult;
}

/** The color of a tile's fill, `tint` percent of it or the look's own share. */
export function levelFill(host: HTMLElement, color: string, tint?: number): string {
  return tintOn(host, color, tint, onLightSurface(host) ? LEVEL_FILL_TINT_LIGHT : LEVEL_FILL_TINT);
}

/**
 * Inline style of a tile. The tile keeps its resting surface whether it is on
 * or off; what changes is how far the fill reaches across it.
 */
export function levelTileStyle(
  host: HTMLElement,
  options: { color: string; offColor?: string; on: boolean; level: number; tint?: number },
): string {
  const { color, on, tint } = options;
  const offColor = options.offColor ?? LIGHTS_OVERVIEW_COLOR_OFF;
  const surface = tintOn(host, on ? offColor : color, on ? undefined : tint, LEVEL_OFF_TINT);
  const fill = on ? levelFill(host, color, tint) : surface;
  const level = on ? Math.max(LEVEL_MIN_FILL, Math.min(100, options.level)) : 0;
  return `--tile-color: ${color}; --tile-ink: ${foregroundOn(color, fill, 3, host)}; --tile-fill: ${fill}; `
    + `--tile-level: ${level}%; background: ${surface};`;
}

const WAVE_HEIGHT = 88;
const WAVE_LENGTH = 22;
const WAVE_PATH = (() => {
  let d = "M0 0";
  for (let y = 0; y <= WAVE_HEIGHT; y += 2) {
    d += `L${(4.2 + 3.6 * Math.sin((y / WAVE_LENGTH) * Math.PI * 2)).toFixed(2)} ${y}`;
  }
  return `${d}L0 ${WAVE_HEIGHT}Z`;
})();

function renderEdge(edge: LevelEdge) {
  if (edge === "slats") return html`<span class="level-edge slats"><s></s><s></s><s></s><s></s></span>`;
  if (edge === "ajar") return html`<span class="level-edge ajar"></span>`;
  return html`<span class="level-edge wave">
    <svg width="9" height=${WAVE_HEIGHT} viewBox="0 0 9 ${WAVE_HEIGHT}">${svg`<path d=${WAVE_PATH}></path>`}</svg>
  </span>`;
}

function marks(on: number, total: number) {
  return Array.from({ length: total }, (_, index) => html`<s class=${index < on ? "lit" : ""}></s>`);
}

export function renderLevelContent(tile: LevelTileContent): TemplateResult {
  const { dots, segments } = tile;
  const split = segments && segments.total > 0 && segments.total <= LEVEL_SEGMENTS_MAX;
  const second = tile.sub
    ? html`<span class="tile-sub">${tile.sub}</span>`
    : dots && dots.total > 1 && dots.total <= LEVEL_DOTS_MAX
      ? html`<span class="tile-dots">${marks(dots.on, dots.total)}</span>`
      : nothing;
  return html`
    ${split
      ? html`<span class="level-segments" aria-hidden="true">${marks(segments.on, segments.total)}</span>`
      : html`<span class="level-fill" aria-hidden="true">${tile.edge ? renderEdge(tile.edge) : nothing}</span>`}
    <ha-icon class="tile-icon ${tile.spin ? "spin" : ""}" icon=${tile.icon}></ha-icon>
    <span class="tile-text"><span class="tile-name">${tile.name}</span>${second}</span>
    ${tile.value ? html`<span class="tile-value">${tile.value}</span>` : nothing}
    ${tile.trailing ?? nothing}
  `;
}

const DIGITS = Array.from({ length: 10 }, (_, digit) => html`<span>${digit}</span>`);

/** A count whose digits roll to the next value. Decorative: the caller labels it. */
function renderRollingCount(count: number) {
  return [...String(count)].map((digit) => html`<span class="roll"
    ><span style=${`transform: translateY(${-10 * Number(digit)}%)`}>${DIGITS}</span></span>`);
}

export function renderLevelHeader(header: {
  host: HTMLElement;
  icon: string;
  name: string;
  accent: string;
  count?: number;
  /** The word after the count, "on" or "open". */
  unit?: string;
  extra?: string;
  /** The whole summary in words, for screen readers and as a tooltip. */
  summary: string;
}): TemplateResult {
  return html`
    <div class="level-header" style=${`--level-accent: ${foregroundColor(header.host, header.accent, 3)}`}>
      <ha-icon icon=${header.icon}></ha-icon>
      <div class="level-title">${header.name}</div>
      ${header.count === undefined
        ? nothing
        : html`<div class="level-summary" role="img" aria-label=${header.summary} title=${header.summary}>
            <span class="level-count">${renderRollingCount(header.count)}</span>
            <span class="level-count">${header.unit}</span>
            ${header.extra ? html`<span class="level-extra">· ${header.extra}</span>` : nothing}
          </div>`}
    </div>
  `;
}

export const levelTileStyles = css`
  .card-inner {
    gap: 8px;
  }

  .level-header {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 28px;
    padding: 0 6px 0 8px;
  }

  .level-header > ha-icon {
    --mdc-icon-size: 20px;
    flex-shrink: 0;
    color: var(--level-accent);
  }

  .level-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 16px;
    font-weight: 700;
    line-height: 1.25;
    color: var(--m3p-text);
  }

  .level-summary {
    display: flex;
    flex-shrink: 0;
    gap: 4px;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
  }

  .level-count {
    display: inline-flex;
    color: var(--level-accent);
  }

  .level-extra {
    font-weight: 500;
    opacity: 0.7;
    color: var(--m3p-secondary-text);
  }

  .roll {
    height: 1.2em;
    overflow: hidden;
    font-variant-numeric: tabular-nums;
  }

  .roll > span {
    display: block;
    transition: transform 500ms ${unsafeCSS(STANDARD_EASING)};
  }

  .roll > span > span {
    display: block;
    height: 1.2em;
  }

  .room-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(max(min(100%, ${LEVEL_GRID_MIN_COL}px), min(40%, ${LEVEL_GRID_ROOMY_COL}px)), 1fr));
    gap: ${LEVEL_GRID_GAP}px;
  }

  .room-tile {
    position: relative;
    isolation: isolate;
    display: flex;
    align-items: center;
    gap: 8px;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    min-height: ${LEVEL_TILE_HEIGHT}px;
    padding: 4px 13px 4px 12px;
    border: 0;
    border-radius: ${LEVEL_TILE_HEIGHT / 2}px;
    overflow: hidden;
    font: inherit;
    text-align: start;
    cursor: pointer;
    /* iOS would otherwise answer a long press with the text-selection
       magnifier and its own share/copy callout. */
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    -webkit-tap-highlight-color: transparent;
    transition:
      transform 150ms ease-out,
      border-radius 350ms ${unsafeCSS(STANDARD_EASING)},
      background-color 350ms ease;
  }

  .room-tile.is-on {
    border-radius: ${LEVEL_TILE_RADIUS_ON}px;
  }

  /* Without this the hold is invisible until the popup appears, which
     reads as an unresponsive tile. */
  .room-tile.pressed,
  .room-tile:active:not(.dragging):not(.unavailable) {
    transform: scale(0.97);
    border-radius: ${LEVEL_TILE_RADIUS_PRESSED}px;
  }

  .room-tile.draggable {
    touch-action: ${unsafeCSS(SLIDER_TOUCH_ACTION)};
  }

  .room-tile:focus-visible {
    outline: 2px solid var(--tile-ink);
    outline-offset: 2px;
  }

  .room-tile.unavailable {
    opacity: 0.4;
    cursor: default;
  }

  .room-tile.not-switchable {
    cursor: default;
  }

  /* The fill is wider than the tile and slides, rather than growing: that
     stays off the layout, and the overhang on the left is what an overshoot
     uncovers. */
  .level-fill {
    position: absolute;
    z-index: -1;
    inset: 0 auto 0 -25%;
    width: 125%;
    background: var(--tile-fill);
    transform: translateX(calc((var(--tile-level) - 100%) * 0.8 - 32px));
    transition:
      transform 550ms cubic-bezier(0.3, 1.25, 0.5, 1),
      background-color 350ms ease;
  }

  .is-on > .level-fill {
    transform: translateX(calc((var(--tile-level) - 100%) * 0.8));
  }

  .dragging > .level-fill {
    transition: none;
  }

  .level-edge {
    position: absolute;
    top: 0;
    left: calc(100% - 1px);
    height: 100%;
    color: var(--tile-fill);
  }

  .level-edge.wave {
    width: 9px;
    overflow: hidden;
  }

  .level-edge.wave svg {
    display: block;
    fill: currentColor;
  }

  .is-on .level-edge.wave svg {
    animation: level-wave 2.6s linear infinite;
  }

  @keyframes level-wave {
    to {
      transform: translateY(-${WAVE_LENGTH}px);
    }
  }

  .level-edge.slats {
    display: flex;
    gap: 3px;
    padding-left: 4px;
  }

  .level-edge.slats s {
    width: 6px;
    border-radius: 2px;
    background: currentColor;
    opacity: 0.7;
  }

  .level-edge.slats s:nth-child(2) {
    width: 4px;
  }

  .level-edge.slats s:nth-child(3) {
    width: 3px;
  }

  .level-edge.slats s:nth-child(4) {
    width: 2px;
  }

  .level-edge.ajar::before {
    content: "";
    position: absolute;
    inset: -4px auto -4px -8px;
    width: 16px;
    background: currentColor;
    transform: skewX(-13deg);
    transform-origin: 0 0;
    animation: level-ajar 3.4s ease-in-out infinite;
  }

  @keyframes level-ajar {
    0%,
    100% {
      transform: skewX(-6deg);
    }
    50% {
      transform: skewX(-20deg);
    }
  }

  .level-segments {
    position: absolute;
    z-index: -1;
    inset: 0;
    display: flex;
    gap: 2px;
  }

  .level-segments s {
    flex: 1;
    transition: background-color 350ms ease;
  }

  .level-segments s.lit {
    background: var(--tile-fill);
  }

  .tile-icon {
    --mdc-icon-size: 18px;
    display: flex;
    flex-shrink: 0;
    color: var(--tile-ink);
    transition: color 300ms ease;
  }

  .is-on .tile-icon.spin {
    animation: level-spin 2.4s linear infinite;
  }

  @keyframes level-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .tile-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .tile-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13.5px;
    font-weight: 600;
    line-height: 16px;
    letter-spacing: -0.1px;
    opacity: 0.82;
    color: var(--m3p-text);
  }

  .tile-sub {
    margin-top: -4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    font-weight: 500;
    line-height: 14px;
    opacity: 0.75;
    color: var(--m3p-secondary-text);
  }

  .tile-value {
    flex-shrink: 0;
    max-width: 50%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13px;
    font-weight: 600;
    line-height: 16px;
    font-variant-numeric: tabular-nums;
    opacity: 0.65;
    color: var(--m3p-secondary-text);
  }

  .is-on .tile-name,
  .is-on .tile-value {
    opacity: 1;
  }

  .is-on .tile-sub {
    opacity: 0.9;
  }

  .tile-dots {
    display: flex;
    gap: 3px;
  }

  .tile-dots s {
    width: 5px;
    height: 5px;
    border-radius: 3px;
    background: color-mix(in srgb, var(--m3p-text) 24%, transparent);
    transition:
      width 350ms ${unsafeCSS(STANDARD_EASING)},
      background-color 350ms ease;
  }

  .tile-dots s.lit {
    width: 10px;
    background: var(--tile-ink);
  }

  /* Two columns on half an unfolded phone: tighten up before cutting names. */
  .room-tile {
    container-type: inline-size;
  }

  @container (max-width: 117px) {
    .tile-icon {
      --mdc-icon-size: 16px;
      margin-inline: -3px -3px;
    }

    .tile-name {
      font-size: 12.5px;
      letter-spacing: -0.25px;
    }

    .tile-sub {
      font-size: 11px;
    }

    .tile-value {
      font-size: 12px;
      margin-inline: -4px;
    }
  }

  .empty-state {
    text-align: center;
    font-size: 13px;
    opacity: 0.6;
    padding: 16px 0;
    color: var(--m3p-secondary-text);
  }

  .no-animations .room-tile,
  .no-animations .room-tile *,
  .no-animations .level-edge.ajar::before,
  .no-animations .roll > span {
    animation: none !important;
    transition: none !important;
  }

  @media (prefers-reduced-motion: reduce) {
    .room-tile,
    .room-tile *,
    .level-edge.ajar::before,
    .roll > span {
      animation: none !important;
      transition: none !important;
    }
  }
`;
