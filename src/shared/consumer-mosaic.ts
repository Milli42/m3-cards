import { css, unsafeCSS } from "lit";
import { MOSAIC_GAP, MOSAIC_HEIGHT } from "../const";
import { STANDARD_EASING } from "./animation";
import { mixColors, parseColor, toHex, type Rgb } from "./contrast";

// The Top Consumers card's live look: one tile per circuit, sized and colored
// by the power it draws. Here are the layout, the color scale and the styles;
// the card decides what goes into the tiles.

/** Power in W, and the color there. In between it is mixed, on a log scale. */
const TONE_STOPS: readonly (readonly [number, string])[] = [
  [30, "#57c3cf"],
  [180, "#54d5ab"],
  [600, "#a4d854"],
  [1400, "#f1cb1c"],
  [3600, "#ff9127"],
  [12000, "#ff534b"],
];

const TONES: readonly (readonly [number, Rgb])[] = TONE_STOPS.map(([w, hex]) => [Math.log(w), parseColor(hex)!] as const);

/** Teal for a trickle, through green, yellow and orange, to red for a big load. */
export function powerTone(watts: number): string {
  const at = Math.log(Math.max(watts, 1));
  const next = TONES.findIndex(([stop]) => stop >= at);
  if (next === 0) return toHex(TONES[0][1]);
  if (next < 0) return toHex(TONES[TONES.length - 1][1]);
  const [a, from] = TONES[next - 1];
  const [b, to] = TONES[next];
  return toHex(mixColors(to, from, (at - a) / (b - a)));
}

/** The same scale for a share of a day's or a month's use: a quarter is yellow, two thirds are orange. */
const SHARE_WATTS = 6000;

export function shareTone(share: number): string {
  return powerTone(share * SHARE_WATTS);
}

/** Seconds the sheen takes to cross a tile: the more power, the faster. */
export function sheenSeconds(watts: number): number {
  const seconds = 7 - Math.log10(Math.max(watts, 10) / 10) * 2;
  return Math.round(Math.max(0.9, Math.min(7, seconds)) * 10) / 10;
}

/** A reading has to move this much, in share and in W, before its tile does. */
const STEADY_SHARE = 0.12;
const STEADY_WATTS = 3;

/**
 * The readings the layout is built from. Live power never holds still, and
 * tiles that followed every watt would never stop moving or trading places, so
 * a tile keeps the size it has until its reading has moved far enough.
 */
export function steadyReadings(previous: ReadonlyMap<string, number>, now: ReadonlyMap<string, number>): Map<string, number> {
  return new Map([...now].map(([key, watts]) => {
    const held = previous.get(key);
    const moved = held === undefined || Math.abs(watts - held) > Math.max(STEADY_WATTS, held * STEADY_SHARE);
    return [key, moved ? watts : held];
  }));
}

export interface MosaicRect {
  /** All four in px, without the gap around them. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Tile sizes follow the power, but softened: next to a charging car every other
 * circuit would otherwise be a sliver. The floor keeps the smallest visible.
 */
const SIZE_EXPONENT = 0.62;
const SIZE_FLOOR = 0.055;

const shortestSide = (layout: Map<string, MosaicRect>) => Math.min(...[...layout.values()].map(({ w, h }) => Math.min(w, h)));

/**
 * Fills the area with one tile per reading. The last tile tends to be left with
 * a thin strip, so it also tries to sit with the ones before it, and the layout
 * whose narrowest tile is wider wins.
 */
export function mosaicLayout(readings: readonly (readonly [string, number])[], width: number, height = MOSAIC_HEIGHT): Map<string, MosaicRect> {
  const own = squarify(readings, width, height, false);
  const joined = squarify(readings, width, height, true);
  return shortestSide(joined) > shortestSide(own) ? joined : own;
}

/** Squarified treemap: tiles as close to square as they can be. */
function squarify(readings: readonly (readonly [string, number])[], width: number, height: number, joinLast: boolean): Map<string, MosaicRect> {
  const out = new Map<string, MosaicRect>();
  const sized = readings.filter(([, watts]) => watts > 0).map(([key, watts]) => [key, Math.pow(watts, SIZE_EXPONENT)] as const);
  const sum = sized.reduce((total, [, size]) => total + size, 0);
  const floored = sized.map(([key, size]) => ({ key, size: Math.max(size, sum * SIZE_FLOOR) })).sort((a, b) => b.size - a.size);
  const flooredSum = floored.reduce((total, tile) => total + tile.size, 0);
  // One gap is added to each side and taken off every tile, so none is left at the edges.
  const fullW = width + MOSAIC_GAP;
  const fullH = height + MOSAIC_GAP;
  const queue = floored.map((tile) => ({ key: tile.key, area: (tile.size / flooredSum) * fullW * fullH }));

  let x = 0;
  let y = 0;
  let w = fullW;
  let h = fullH;
  const areaOf = (row: typeof queue) => row.reduce((total, tile) => total + tile.area, 0);
  const worst = (row: typeof queue, side: number) => {
    const area = areaOf(row);
    const areas = row.map((tile) => tile.area);
    return Math.max((side * side * Math.max(...areas)) / (area * area), (area * area) / (side * side * Math.min(...areas)));
  };
  while (queue.length) {
    const column = w >= h * 0.9;
    const side = column ? h : w;
    const row = [queue.shift()!];
    while (queue.length && worst([...row, queue[0]], side) <= worst(row, side)) row.push(queue.shift()!);
    if (joinLast && queue.length === 1) row.push(queue.shift()!);
    const depth = areaOf(row) / side;
    let along = 0;
    for (const { key, area } of row) {
      const length = area / depth;
      out.set(key, {
        x: column ? x : x + along,
        y: column ? y + along : y,
        w: (column ? depth : length) - MOSAIC_GAP,
        h: (column ? length : depth) - MOSAIC_GAP,
      });
      along += length;
    }
    if (column) {
      x += depth;
      w -= depth;
    } else {
      y += depth;
      h -= depth;
    }
  }
  return out;
}

export type MosaicTileSize = "large" | "medium" | "corner" | "plain" | "line" | "stack" | "icon";

/** What fits into a tile. Only the first four have room for the name. */
export function mosaicTileSize({ w, h }: MosaicRect): MosaicTileSize {
  if (w >= 108 && h >= 92) return "large";
  if (w >= 74 && h >= 76) return "medium";
  if (w >= 74 && h >= 66) return "corner";
  if (w >= 74 && h >= 42) return "plain";
  if (w >= 72 && h >= 20) return "line";
  if (w >= 44 && h >= 44) return "stack";
  return "icon";
}

const NAMED: ReadonlySet<MosaicTileSize> = new Set(["large", "medium", "corner", "plain"]);

export function tileShowsName(size: MosaicTileSize): boolean {
  return NAMED.has(size);
}

const EASING = unsafeCSS(STANDARD_EASING);
const SPRING = unsafeCSS("cubic-bezier(0.3, 1.15, 0.5, 1)");

export const mosaicStyles = css`
  .card-inner.mosaic-look {
    gap: 8px;
  }

  .mosaic-look button {
    font: inherit;
    color: inherit;
    border: 0;
    margin: 0;
    text-align: start;
    cursor: pointer;
  }

  .mosaic-look button:focus-visible {
    outline: 2px solid var(--m3p-text);
    outline-offset: -2px;
  }

  .mosaic-look .mosaic-head {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    min-height: 44px;
    box-sizing: border-box;
    padding: 0 2px 0 6px;
    border-radius: 14px;
    background: none;
    color: var(--m3p-text);
  }

  .mosaic-title {
    flex: 1;
    min-width: 0;
  }

  .mosaic-name {
    display: block;
    font-size: 16px;
    line-height: 20px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .mosaic-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    line-height: 18px;
    color: var(--m3p-secondary-text);
  }

  .mosaic-sub > span {
    opacity: 0.7;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .mosaic-dot {
    position: relative;
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--mosaic-tone);
  }

  .mosaic-dot::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: inherit;
    opacity: 0;
    animation: mosaic-ping 2s ease-out infinite;
  }

  @keyframes mosaic-ping {
    from {
      transform: scale(1);
      opacity: 0.7;
    }
    to {
      transform: scale(2.6);
      opacity: 0;
    }
  }

  .mosaic-total {
    flex: none;
    font-size: 30px;
    line-height: 36px;
    font-weight: 700;
    letter-spacing: -0.03em;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--mosaic-ink);
    transition: color 500ms;
  }

  .mosaic-total small {
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0;
    margin-inline-start: 3px;
  }

  .mosaic-chevron {
    --mdc-icon-size: 22px;
    flex: none;
    opacity: 0.7;
    transition: transform 350ms ${EASING};
  }

  .mosaic-chevron.open {
    transform: rotate(180deg);
  }

  /* Now, Today and Month, in place of the header. */
  .mosaic-tabs {
    position: relative;
    display: grid;
    grid-template-columns: repeat(var(--tabs), minmax(0, 1fr));
    gap: 4px;
    margin-bottom: -2px;
  }

  .tab-pill {
    position: absolute;
    inset-block: 0;
    inset-inline-start: calc((100% + 4px) / var(--tabs) * var(--tab));
    width: calc((100% + 4px) / var(--tabs) - 4px);
    border-radius: 18px;
    background: var(--mosaic-rest);
    transition: inset-inline-start 500ms ${SPRING};
  }

  .mosaic-look .mosaic-tab {
    position: relative;
    min-width: 0;
    height: 64px;
    box-sizing: border-box;
    padding: 7px 4px 7px 12px;
    border-radius: 18px;
    background: none;
    color: var(--m3p-text);
    touch-action: manipulation;
  }

  .mosaic-tab > span {
    display: block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }

  .mosaic-tab > .tab-label {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow: visible;
    font-size: 12px;
    line-height: 14px;
    font-weight: 600;
    color: var(--m3p-secondary-text);
  }

  .mosaic-tab > .tab-value {
    font-size: 19px;
    line-height: 22px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  .mosaic-tab.live > .tab-value {
    color: var(--mosaic-ink);
    transition: color 500ms;
  }

  .tab-value small {
    font-size: 13px;
    line-height: 1;
    font-weight: 600;
    letter-spacing: 0;
    margin-inline-start: 2px;
  }

  .tab-label > span,
  .mosaic-tab > .tab-detail {
    opacity: 0.7;
  }

  .mosaic-tab > .tab-detail {
    min-height: 14px;
    font-size: 12px;
    line-height: 14px;
    color: var(--m3p-secondary-text);
  }

  .mosaic {
    position: relative;
    flex: none;
    height: ${MOSAIC_HEIGHT}px;
  }

  .mosaic-look .tile {
    position: absolute;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    box-sizing: border-box;
    padding: 9px 11px;
    overflow: hidden;
    isolation: isolate;
    border-radius: 16px;
    color: var(--m3p-text);
    touch-action: manipulation;
    animation: mosaic-in 350ms ${EASING};
    transition:
      left 650ms ${SPRING},
      top 650ms ${SPRING},
      width 650ms ${SPRING},
      height 650ms ${SPRING},
      background-color 600ms,
      border-radius 300ms ${EASING};
  }

  @keyframes mosaic-in {
    from {
      opacity: 0;
      transform: scale(0.8);
    }
  }

  .mosaic-look .tile:active,
  .mosaic-look .tile.selected {
    border-radius: 24px;
  }

  .mosaic-look .tile.selected {
    box-shadow: inset 0 0 0 2px var(--tile-ink);
  }

  /* The sheen that crosses a tile, faster the more power it draws. */
  .tile.live::before {
    content: "";
    position: absolute;
    z-index: -1;
    inset: -20% auto -20% 0;
    width: 90px;
    background: linear-gradient(90deg, transparent, var(--mosaic-sheen), transparent);
    transform: translateX(-120px) skewX(-16deg);
    animation: mosaic-sheen var(--tile-sheen) linear infinite;
  }

  @keyframes mosaic-sheen {
    to {
      transform: translateX(420px) skewX(-16deg);
    }
  }

  .tile ha-icon {
    --mdc-icon-size: 20px;
    display: block;
    flex: none;
    width: 20px;
    height: 20px;
    color: var(--tile-ink);
  }

  .tile-label {
    display: block;
    min-width: 0;
  }

  .tile-name {
    display: block;
    font-size: 13px;
    line-height: 16px;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tile-power {
    display: block;
    font-size: 16px;
    line-height: 19px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  /* One name per tab, so that the numbers come in again on every switch. */
  .on-live .tile-power {
    animation: mosaic-swap-live 300ms ${EASING};
  }

  .on-today .tile-power {
    animation: mosaic-swap-today 300ms ${EASING};
  }

  .on-month .tile-power {
    animation: mosaic-swap-month 300ms ${EASING};
  }

  @keyframes mosaic-swap-live {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }

  @keyframes mosaic-swap-today {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }

  @keyframes mosaic-swap-month {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }

  .tile-power small {
    font-size: 0.72em;
    font-weight: 600;
    margin-inline-start: 2px;
  }

  .tile.large .tile-name {
    font-size: 14px;
    line-height: 18px;
    font-weight: 600;
  }

  .tile.large .tile-power {
    font-size: 30px;
    line-height: 32px;
    letter-spacing: -0.03em;
  }

  .mosaic-look .tile.medium,
  .mosaic-look .tile.corner,
  .mosaic-look .tile.plain {
    padding: 8px 10px;
  }

  .mosaic-look .tile.corner {
    justify-content: flex-end;
  }

  .tile.corner ha-icon {
    position: absolute;
    top: 8px;
    inset-inline-end: 9px;
  }

  .tile.plain ha-icon,
  .tile.line .tile-name,
  .tile.stack .tile-name,
  .tile.icon .tile-label {
    display: none;
  }

  .mosaic-look .tile.plain {
    justify-content: center;
  }

  .mosaic-look .tile.line {
    flex-direction: row;
    align-items: center;
    justify-content: flex-start;
    gap: 7px;
    padding: 0 9px;
  }

  .mosaic-look .tile.stack,
  .mosaic-look .tile.icon {
    align-items: center;
    justify-content: center;
    gap: 3px;
    padding: 2px;
  }

  .tile.line .tile-power,
  .tile.stack .tile-power {
    font-size: 13px;
    line-height: 16px;
  }

  .mosaic-note {
    padding: 0 6px;
    font-size: 12px;
    opacity: 0.7;
    color: var(--m3p-secondary-text);
  }

  .mosaic-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(108px, 1fr));
    gap: 5px;
    animation: mosaic-unfold 350ms ${EASING};
  }

  @keyframes mosaic-unfold {
    from {
      opacity: 0;
      transform: translateY(-8px);
    }
  }

  .mosaic-look .mosaic-row {
    min-width: 0;
    height: 48px;
    box-sizing: border-box;
    padding: 0 8px 0 12px;
    border-radius: 18px;
    background: var(--mosaic-rest);
    color: var(--m3p-text);
    touch-action: manipulation;
    transition: border-radius 300ms ${EASING};
  }

  .mosaic-look .mosaic-row:active,
  .mosaic-look .mosaic-row.selected {
    border-radius: 10px;
  }

  .mosaic-look .mosaic-row.selected {
    box-shadow: inset 0 0 0 2px var(--tile-ink);
  }

  .mosaic-row .tile-name {
    font-size: 12.5px;
  }

  .mosaic-row .tile-name::before {
    content: "";
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-inline-end: 6px;
    border-radius: 3px;
    background: var(--tile-ink);
  }

  .no-animations .mosaic-dot::after,
  .no-animations .tile,
  .no-animations .tile.live::before,
  .no-animations .tile-power,
  .no-animations .mosaic-list {
    animation: none;
  }

  .no-animations .mosaic-total,
  .no-animations .mosaic-chevron,
  .no-animations .tab-pill,
  .no-animations .tab-value,
  .mosaic-look.no-animations .tile,
  .mosaic-look.no-animations .mosaic-row {
    transition: none;
  }

  /* The card picks no-animations when it renders; this also catches the
     setting being switched on while it is on screen. */
  @media (prefers-reduced-motion: reduce) {
    .mosaic-look,
    .mosaic-look *,
    .mosaic-look *::before,
    .mosaic-look *::after {
      animation: none !important;
      transition: none !important;
    }
  }
`;
