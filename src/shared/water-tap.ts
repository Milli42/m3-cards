import { css, html, unsafeCSS, type TemplateResult } from "lit";
import {
  FLOW_TAP_HEIGHT,
  FLOW_TAP_HEIGHT_BARE,
  FLOW_TAP_HEIGHT_NARROW,
  FLOW_TAP_NARROW_PX,
  FLOW_TAP_POOL,
  FLOW_TAP_POOL_BARE,
  FLOW_TAP_POOL_NARROW,
  FLOW_TAP_TINY_PX,
} from "../const";
import { mixColors, parseColor, toHex, type Rgb } from "./contrast";

// The water card's tap: the drawing, and the colour it takes from the flow.
// Shut it holds a drop over still water; open, the handle turns, the stream
// widens and the pool gets choppier. All motion is CSS, so a card off screen
// costs no frames.

/** Aqua for a trickle, blue in between, deep blue at full flow. */
const TONES = {
  /** The water on a dark card, which carries light text. */
  dark: ["#006a80", "#006391", "#2e5a9a"],
  /** The water on a light card, which carries dark text. */
  light: ["#6dcee1", "#7ec8f2", "#98c0fb"],
  /** Highlights on a dark card: ripples, drops and the header icon. */
  ink: ["#52d1e9", "#6cc9fd", "#8fc0ff"],
};

const STOPS = Object.fromEntries(
  Object.entries(TONES).map(([key, hexes]) => [key, hexes.map((hex) => parseColor(hex)!)]),
) as Record<keyof typeof TONES, Rgb[]>;

/** `flow` is the share of the scale maximum, 0 to 1. */
export function waterTone(kind: keyof typeof TONES, flow: number): string {
  const [low, mid, high] = STOPS[kind];
  const at = Math.max(0, Math.min(1, flow)) * 2;
  return toHex(at <= 1 ? mixColors(mid, low, at) : mixColors(high, mid, at - 1));
}

/**
 * How far the tap is open, 0 to 1. Household flows sit in the lower quarter of
 * the scale, so the curve rises early: a faucet already looks different from a
 * shower, and a shower from the sprinklers.
 */
export function tapOpening(flow: number): number {
  return Math.pow(Math.max(0, Math.min(1, flow)), 0.6);
}

const REST = 20;
const STEP = 6;
const WAVE_SPAN = 2400;

/** A wave that repeats every `period` px, wide enough for any card. */
function wavePath(period: number, height: number, phase: number): string {
  const steps = period / STEP;
  const y = (i: number) => {
    const t = (i / steps) * 2 * Math.PI;
    return height * (Math.sin(t + phase) + 0.32 * Math.sin(2 * t + phase * 2.3));
  };
  let one = "";
  for (let i = 1; i <= steps; i++) one += `l${STEP} ${(y(i - 1) - y(i)).toFixed(2)}`;
  const periods = Math.ceil(WAVE_SPAN / period) + 1;
  return `M0 ${(REST - y(0)).toFixed(2)}${one.repeat(periods)}V1400H0Z`;
}

const WAVES = [
  { cls: "back", d: wavePath(132, 6, 4) },
  { cls: "mid", d: wavePath(204, 8, 2.1) },
  { cls: "front", d: wavePath(168, 7, 0) },
] as const;

/** The pool's surface, as three layers sliding past each other. */
export function renderPool(): TemplateResult[] {
  return WAVES.map(
    (w) => html`<div class="tap-wave ${w.cls}">
      <svg width=${WAVE_SPAN} height="1400" aria-hidden="true" focusable="false"><path d=${w.d}></path></svg>
    </div>`,
  );
}

/** The pipe, its handle, the stream and the drop. Goes behind the pool. */
export function renderTap(): TemplateResult {
  return html`<svg class="tap-art" viewBox="0 0 176 112" aria-hidden="true" focusable="false">
    <g class="tap-stream">
      <path class="tap-water" d="M54 50H70L68.5 96H55.5Z"></path>
      <path class="tap-glint" stroke-dasharray="9 13" stroke-width="2" d="M59 50L59.5 94"></path>
      <path class="tap-glint" stroke-dasharray="5 17" stroke-width="1.6" d="M65 50L64.5 94"></path>
    </g>
    <path class="tap-joint-line" d="M118 30V16"></path>
    <g class="tap-handle">
      <rect class="tap-metal" x="97" y="9.5" width="42" height="7" rx="3.5"></rect>
      <rect class="tap-shine" x="100" y="10.7" width="36" height="1.8" rx="0.9"></rect>
    </g>
    <circle class="tap-joint" cx="118" cy="14" r="5"></circle>
    <path class="tap-pipe" d="M176 31H84Q62 31 62 50"></path>
    <path class="tap-pipe-shine" d="M150 26.5H84Q60 26.5 57.5 44"></path>
    <rect class="tap-joint" x="107" y="20" width="22" height="22" rx="5"></rect>
    <rect class="tap-joint" x="156" y="15" width="8" height="32" rx="3"></rect>
    <rect class="tap-joint" x="51" y="45" width="22" height="7" rx="2.5"></rect>
    <path class="tap-drop" d="M62 54C60.5 56.5 58.6 58.6 58.6 60.8a3.4 3.4 0 0 0 6.8 0C65.4 58.6 63.5 56.5 62 54Z"></path>
  </svg>`;
}

/** Rings and splashes where the stream lands. Goes in front of the pool. */
export function renderSplash(): TemplateResult {
  return html`<svg class="tap-art tap-splash" viewBox="0 0 176 112" aria-hidden="true" focusable="false">
    <ellipse class="tap-ring" cx="62" cy="89" rx="40" ry="5.5"></ellipse>
    <ellipse class="tap-ring late" cx="62" cy="89" rx="40" ry="5.5"></ellipse>
    <circle class="tap-spray" cx="58" cy="87" r="1.9"></circle>
    <circle class="tap-spray late" cx="56" cy="87" r="1.3"></circle>
    <circle class="tap-spray right" cx="66" cy="87" r="1.7"></circle>
    <circle class="tap-spray right late" cx="68" cy="87" r="1.3"></circle>
  </svg>`;
}

const px = (value: number) => unsafeCSS(`${value}px`);

export const waterTapStyles = css`
  /* The pool runs to the card's edge, so the frame brings no padding of its
     own and the layout inside sets every distance. */
  .card-inner.water-card {
    container: water-card / inline-size;
    padding: 0;
    gap: 0;
    overflow: hidden;
  }
  .tap-scene {
    --pool: ${px(FLOW_TAP_POOL)};
    position: relative;
    isolation: isolate;
    flex: 1;
    min-height: ${px(FLOW_TAP_HEIGHT)};
    text-align: start;
  }
  .tap-scene.bare {
    --pool: ${px(FLOW_TAP_POOL_BARE)};
    min-height: ${px(FLOW_TAP_HEIGHT_BARE)};
  }
  .tap-reading {
    position: absolute;
    inset: 0 0 var(--pool);
    box-sizing: border-box;
    width: 100%;
    /* A plain button centres its content, and a card stretched by a taller
       neighbour would push the name down into the tap. */
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    align-items: stretch;
    padding: 12px 18px 0;
    text-align: start;
    color: var(--m3p-text);
  }
  .tap-head {
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: calc(100% - 118px);
    font-size: 14px;
    line-height: 18px;
    white-space: nowrap;
    --mdc-icon-size: 17px;
  }
  .tap-head ha-icon {
    flex: none;
    color: var(--tap-icon);
  }
  .tap-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 700;
  }
  .tap-status {
    flex: none;
    color: var(--m3p-secondary-text);
    opacity: 0.75;
  }
  .tap-rate {
    display: block;
    margin-top: 5px;
    font-size: 50px;
    font-weight: 700;
    line-height: 1;
    letter-spacing: -0.045em;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .tap-unit {
    margin-inline-start: 5px;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0;
  }

  .tap-pool {
    position: absolute;
    z-index: -1;
    inset: auto 0 0;
    height: var(--pool);
    clip-path: inset(-20px 0 0);
  }
  .tap-wave {
    position: absolute;
    left: 0;
    top: -${px(REST)};
    transform-origin: 0 ${px(REST)};
    transform: scaleY(var(--tap-chop));
    transition: transform 0.9s ease-out;
  }
  .tap-wave svg { display: block; }
  .tap-wave path { transition: fill 0.6s; }
  .tap-wave.back { margin-top: -7px; fill: var(--tap-water-back); }
  .tap-wave.mid { margin-top: -3px; fill: var(--tap-water-mid); }
  .tap-wave.front { fill: var(--tap-water); }

  .tap-art {
    position: absolute;
    z-index: -1;
    right: 0;
    bottom: calc(var(--pool) - 24px);
    width: 176px;
    height: 112px;
    overflow: visible;
    fill: none;
    pointer-events: none;
  }
  .tap-water { fill: var(--tap-water); transition: fill 0.6s; }
  .tap-metal { fill: var(--tap-metal); }
  .tap-shine { fill: var(--tap-shine); }
  .tap-joint { fill: var(--tap-joint); }
  .tap-joint-line { stroke: var(--tap-joint); stroke-width: 5; }
  .tap-pipe { stroke: var(--tap-metal); stroke-width: 15; }
  .tap-pipe-shine { stroke: var(--tap-shine); stroke-width: 2.5; stroke-linecap: round; }
  .tap-drop { fill: var(--tap-icon); transition: opacity 0.3s; }
  .tap-scene.on .tap-drop,
  .tap-scene.unknown .tap-drop { opacity: 0; }
  .tap-handle {
    transform-origin: 118px 14px;
    transform: rotate(var(--tap-turn));
    transition: transform 0.7s cubic-bezier(0.3, 1.5, 0.5, 1);
  }
  .tap-stream {
    transform-origin: 62px 0;
    transform: scaleX(var(--tap-stream));
    transition: transform 0.6s cubic-bezier(0.2, 0, 0, 1);
  }
  .tap-glint { stroke: var(--tap-crest); stroke-linecap: round; stroke-opacity: 0.75; }
  .tap-ring {
    stroke: var(--tap-crest);
    stroke-width: 1.5;
    opacity: 0;
    transform-box: fill-box;
    transform-origin: center;
  }
  .tap-spray { fill: var(--tap-crest); opacity: 0; }

  .tap-totals {
    position: absolute;
    inset: auto 0 0;
    height: var(--pool);
    display: flex;
    justify-content: space-between;
    color: var(--tap-on-water);
  }
  .tap-total {
    box-sizing: border-box;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 0 18px;
    white-space: nowrap;
  }
  .tap-total-label { font-size: 13.5px; font-weight: 500; opacity: 0.86; }
  .tap-total-value {
    font-size: 19px;
    font-weight: 700;
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
  }
  .tap-total-unit { margin-inline-start: 3px; font-size: 13px; font-weight: 600; letter-spacing: 0; }

  .tap-scene.water-moving .back svg { animation: tap-wave-back 5.2s linear infinite; }
  .tap-scene.water-moving .mid svg { animation: tap-wave-mid 4.4s linear infinite reverse; }
  .tap-scene.water-moving .front svg { animation: tap-wave-front 2.9s linear infinite; }
  .tap-scene.water-moving .tap-glint { animation: tap-glint 0.5s linear infinite; }
  .tap-scene.water-moving .tap-ring { animation: tap-ring 1.5s ease-out infinite; }
  .tap-scene.water-moving .tap-ring.late { animation-delay: -0.75s; }
  .tap-scene.water-moving .tap-spray { animation: tap-spray-left 0.75s ease-out infinite; }
  .tap-scene.water-moving .tap-spray.right { animation-name: tap-spray-right; animation-delay: -0.18s; }
  .tap-scene.water-moving .tap-spray.late { animation-delay: -0.4s; }
  @keyframes tap-wave-back { to { transform: translateX(-132px); } }
  @keyframes tap-wave-mid { to { transform: translateX(-204px); } }
  @keyframes tap-wave-front { to { transform: translateX(-168px); } }
  @keyframes tap-glint { to { stroke-dashoffset: -22; } }
  @keyframes tap-ring {
    from { transform: scale(0.25); opacity: 0.9; }
    to { transform: scale(1); opacity: 0; }
  }
  @keyframes tap-spray-left {
    from { opacity: 0.95; }
    50% { transform: translate(-12px, -13px); }
    to { transform: translate(-20px, 2px); opacity: 0; }
  }
  @keyframes tap-spray-right {
    from { opacity: 0.95; }
    50% { transform: translate(11px, -16px); }
    to { transform: translate(19px, 2px); opacity: 0; }
  }

  @container water-card (max-width: ${px(FLOW_TAP_NARROW_PX)}) {
    .tap-scene:not(.bare) {
      --pool: ${px(FLOW_TAP_POOL_NARROW)};
      min-height: ${px(FLOW_TAP_HEIGHT_NARROW)};
    }
    .tap-reading { padding: 12px 14px 0; }
    .tap-head { max-width: 100%; }
    .tap-status { display: none; }
    .tap-rate { margin-top: 2px; font-size: 38px; }
    .tap-rate.long { margin-top: 5px; font-size: 32px; line-height: 35px; }
    .tap-unit { display: block; margin: 3px 0 0; font-size: 13px; line-height: 15px; }
    .tap-art { right: -20px; bottom: calc(var(--pool) - 17px); width: 130px; height: 83px; }
    .tap-total { flex: 1; flex-direction: column; align-items: flex-start; justify-content: center; gap: 0; padding: 0 4px 0 14px; }
    .tap-total + .tap-total { padding-inline: 4px 8px; }
    .tap-total-label { font-size: 12px; line-height: 15px; }
    .tap-total-value { font-size: 16px; line-height: 20px; }
    .tap-total-unit { margin-inline-start: 2px; font-size: 11.5px; }
  }
  /* A third of a phone's width has no room for the tap beside the number. */
  @container water-card (max-width: ${px(FLOW_TAP_TINY_PX)}) {
    .tap-scene:not(.bare):not(.single) { --pool: 92px; min-height: 182px; }
    .tap-art { display: none; }
    .tap-rate,
    .tap-rate.long { font-size: 30px; }
    .tap-totals { flex-direction: column; justify-content: center; }
    .tap-total,
    .tap-total + .tap-total { flex: 0 0 44px; padding: 0 4px 0 14px; }
  }

  .tap-scene.no-animations,
  .tap-scene.no-animations * {
    animation: none !important;
    transition: none !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .tap-scene,
    .tap-scene * {
      animation: none !important;
      transition: none !important;
    }
  }
`;
