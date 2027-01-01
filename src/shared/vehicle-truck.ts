import { css, svg, type SVGTemplateResult } from "lit";
import { parseColor, toHex, type Rgb } from "./contrast";

// The vehicle card's truck: the drawing, and the colour it takes from the
// charge. Parked it stands still, charging the cable feeds it, and driving the
// wheels turn. All motion is CSS, so a card off screen costs no frames.

/** Charge in %, and the colour there. Between two stops the colour is mixed. */
const TONE_STOPS: readonly (readonly [number, string])[] = [
  [6, "#ff4d4a"],
  [20, "#fd7c32"],
  [32, "#f9a62b"],
  [46, "#f4d32b"],
  [62, "#a9e04a"],
  [80, "#66d16f"],
  [100, "#33d9b2"],
];

const TONES: readonly (readonly [number, Rgb])[] = TONE_STOPS.map(([at, hex]) => [at, parseColor(hex)!] as const);

/** Red when empty, through orange, yellow and green, to teal when full. */
export function batteryTone(percent: number): string {
  const first = TONES[0];
  const last = TONES[TONES.length - 1];
  if (percent <= first[0]) return toHex(first[1]);
  if (percent >= last[0]) return toHex(last[1]);
  const next = TONES.findIndex(([at]) => at >= percent);
  const [a, from] = TONES[next - 1];
  const [b, to] = TONES[next];
  const t = (percent - a) / (b - a);
  return toHex([0, 1, 2].map((i) => Math.round(from[i] + (to[i] - from[i]) * t)) as Rgb);
}

export const PACK_CELLS = 10;
const CELL_PITCH = 9.3;
const CELL_WIDTH = 7.9;
const PACK_X = 70.5;

/** How full each cell of the pack is, 0 to 1, front to back. */
export function packCells(percent: number | undefined): number[] {
  const level = (percent ?? 0) / (100 / PACK_CELLS);
  return Array.from({ length: PACK_CELLS }, (_, i) => Math.max(0, Math.min(1, level - i)));
}

const BODY =
  "M7 43Q7 36.5 13 36L62 32.5Q66 32 68 29.5L84.5 11.5Q88 8 94 8L138 8Q143 8 144.5 12L150.5 31.5Q151 33 153 33L230 33Q234 33 234 37L234 60Q234 66 228 66L206.1 66A20.5 20.5 0 0 0 165.9 66L63.1 66A20.5 20.5 0 0 0 22.9 66L12 66Q7 66 7 60Z";
const WINDOWS =
  "M73 31.5L87.5 15Q90 12 94 12L111.5 12L111.5 31.5ZM115.5 12L136.5 12Q140 12 141 15L146 31.5L115.5 31.5Z";
const SEAMS = "M113.5 33L113.5 53M151.5 33L151.5 53M69 33L69 53M118 38.5L125 38.5M74 38.5L81 38.5M157 36.5L229 36.5";
const CABLE = "M-700 87L-16 87C4 87 -12 50 17 49";

const wheel = (cx: number): SVGTemplateResult => svg`<g class="truck-wheel">
  <circle class="truck-tyre" cx=${cx} cy="70.5" r="16.5"></circle>
  <circle class="truck-rim" cx=${cx} cy="70.5" r="9.5"></circle>
  <path class="truck-spokes" d=${`M${cx} 61.5V79.5M${cx - 7.8} 66L${cx + 7.8} 75M${cx + 7.8} 66L${cx - 7.8} 75`}></path>
  <circle class="truck-tyre" cx=${cx} cy="70.5" r="2.5"></circle>
</g>`;

/** The truck, its battery pack, the road, and the cable when it is plugged in. */
export function renderTruck(percent: number | undefined, plugged: boolean): SVGTemplateResult {
  return svg`<svg class="truck" viewBox="0 0 240 92" aria-hidden="true">
    <line class="truck-road" x1="-700" y1="87" x2="240" y2="87"></line>
    <g class="truck-body">
      <path class="truck-shell" d=${BODY}></path>
      <path class="truck-glass" d=${WINDOWS}></path>
      <path class="truck-seams" d=${SEAMS}></path>
      <path class="truck-line" d="M15 43.5L229 43.5"></path>
      <path class="truck-lamp front" d="M11 43L11 53"></path>
      <path class="truck-lamp rear" d="M231.5 41L231.5 52"></path>
      <rect class="truck-glass" x="67" y="53" width="98" height="14" rx="4.5"></rect>
      ${packCells(percent).map(
        (fill, i) => svg`<rect
          class="truck-cell"
          x=${(PACK_X + i * CELL_PITCH).toFixed(1)}
          y="56"
          width=${(fill * CELL_WIDTH).toFixed(2)}
          height="8"
          rx="1.8"
          style=${`animation-delay: ${(i * 0.13).toFixed(2)}s;`}
        ></rect>`,
      )}
    </g>
    ${wheel(43)} ${wheel(186)}
    ${plugged
      ? svg`<path class="truck-cable" d=${CABLE}></path><path class="truck-current" d=${CABLE}></path>
          <circle class="truck-cell plug" cx="18" cy="49" r="3.5"></circle>`
      : svg``}
  </svg>`;
}

export const truckStyles = css`
  .scene {
    position: relative;
    display: block;
    width: 100%;
    height: 88px;
    margin: 0;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
    overflow-x: clip;
  }

  .scene:focus-visible {
    outline: 2px solid var(--m3v-accent);
    outline-offset: 2px;
    border-radius: 12px;
  }

  .scene-text {
    position: absolute;
    left: 6px;
    top: 4px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .scene .figure.compact .figure-num {
    font-size: 46px;
    letter-spacing: -0.04em;
  }

  .scene .figure.compact .figure-unit {
    font-size: 22px;
    margin-left: 2px;
  }

  .scene-range {
    font-size: 14px;
    font-weight: 600;
    color: var(--m3p-text);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .scene-glow {
    position: absolute;
    right: -6px;
    bottom: -16px;
    width: min(240px, calc(100% - 100px));
    height: 44px;
    background: radial-gradient(closest-side, var(--m3v-accent), transparent);
    opacity: 0.36;
  }

  .truck {
    position: absolute;
    right: 0;
    bottom: 0;
    width: min(226px, calc(100% - 112px));
    height: auto;
    overflow: visible;
    fill: none;
  }

  .truck-road {
    stroke: var(--m3p-secondary-text, var(--secondary-text-color));
    stroke-opacity: 0.35;
    stroke-width: 1.5;
  }

  .truck-shell {
    fill: var(--m3v-truck);
    stroke: rgba(255, 255, 255, 0.22);
  }

  .truck-glass {
    fill: #0f1114;
  }

  .truck-seams {
    stroke: rgba(255, 255, 255, 0.22);
  }

  .truck-line {
    stroke: var(--m3v-accent);
    stroke-width: 1.6;
    stroke-linecap: round;
    opacity: 0.75;
  }

  .truck-lamp {
    stroke-width: 3;
    stroke-linecap: round;
  }

  .truck-lamp.front {
    stroke: #fff;
  }

  .truck-lamp.rear {
    stroke: #ff5247;
  }

  .truck-tyre {
    fill: #101215;
  }

  .truck-rim {
    fill: #9aa1ab;
  }

  .truck-spokes {
    stroke: #101215;
    stroke-width: 2.2;
  }

  .truck-wheel {
    transform-box: fill-box;
    transform-origin: center;
  }

  .truck-cell {
    fill: var(--m3v-accent);
    transition: fill 0.4s, width 0.6s;
  }

  .truck-cable,
  .truck-current {
    stroke: var(--m3v-accent);
  }

  .truck-cable {
    stroke-width: 2.5;
    stroke-opacity: 0.4;
  }

  .truck-current {
    display: none;
    stroke-width: 3.5;
    stroke-linecap: round;
    stroke-dasharray: 0.1 13;
  }

  .scene.charging .truck-current {
    display: inline;
  }

  .scene.driving .truck-road {
    stroke-opacity: 0.7;
    stroke-dasharray: 14 12;
  }

  @keyframes m3v-glow {
    50% {
      opacity: 0.66;
    }
  }

  @keyframes m3v-cell {
    50% {
      opacity: 0.45;
    }
  }

  @keyframes m3v-current {
    to {
      stroke-dashoffset: -13.1;
    }
  }

  @keyframes m3v-road {
    to {
      stroke-dashoffset: -26;
    }
  }

  @keyframes m3v-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @keyframes m3v-bounce {
    50% {
      transform: translateY(0.8px);
    }
  }

  .scene.charging .scene-glow {
    animation: m3v-glow 2.6s ease-in-out infinite;
  }

  .scene.charging .truck-cell:not(.plug) {
    animation: m3v-cell 1.6s ease-in-out infinite;
  }

  .scene.charging .truck-current {
    animation: m3v-current 0.7s linear infinite;
  }

  .scene.driving .truck-road {
    animation: m3v-road 0.5s linear infinite;
  }

  .scene.driving .truck-wheel {
    animation: m3v-spin 0.7s linear infinite reverse;
  }

  .scene.driving .truck-body {
    animation: m3v-bounce 0.45s ease-in-out infinite;
  }
`;
