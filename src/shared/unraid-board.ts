import { css, html, nothing, svg, unsafeCSS, type SVGTemplateResult, type TemplateResult } from "lit";
import { STANDARD_EASING } from "./animation";

// The Unraid card's drawing: a circuit board with the processor, the memory,
// the NVMe sticks and the hard drives on it. All motion is CSS, so a card off
// screen costs no frames.

const NVME_CHIPS = 4;

/** How full each chip of an NVMe stick is, 0 to 1. */
export function chipLevels(used: number): number[] {
  return Array.from({ length: NVME_CHIPS }, (_, i) => Math.max(0, Math.min(1, (used / 100) * NVME_CHIPS - i)));
}

/**
 * Seconds a pulse takes along a trace: the busier the processor, the faster.
 * In steps, since a changed duration makes a running animation jump.
 */
export function pulseSeconds(usage: number | undefined): number {
  return Math.round((3.4 - Math.round((usage ?? 0) / 20) * 0.55) * 100) / 100;
}

const TRACES = "M100 45H118M100 60H118M40 100V116M56 100V116";
const LIVE_TRACES = ["M100 30H178L188 49H206", "M104 78H178L188 87H206", "M72 100V104L76 108H262V116"];

/** The copper between the parts. Drawn in px: the left half of the board never stretches. */
export function renderTraces(): SVGTemplateResult {
  return svg`<svg class="traces" aria-hidden="true">
    <path d=${`${TRACES}${LIVE_TRACES.join("")}`}></path>
    ${LIVE_TRACES.map((d) => svg`<path class="pulse" d=${d}></path>`)}
  </svg>`;
}

/** The ring around the processor's lid: how busy it is. */
export function renderCpuRing(usage: number | undefined): SVGTemplateResult {
  return svg`<svg viewBox="0 0 94 94" aria-hidden="true">
    <rect x="4" y="4" width="86" height="86" rx="11"></rect>
    ${usage === undefined
      ? nothing
      : svg`<rect class="ring" x="4" y="4" width="86" height="86" rx="11" pathLength="100" stroke-dasharray=${`${usage.toFixed(1)} 100`}></rect>`}
  </svg>`;
}

/** An NVMe stick. Without a known fill its chips only carry the heat. */
export function renderStick(used: number | undefined): TemplateResult {
  return html`<span class="stick ${used === undefined ? "plain" : ""}"
    >${chipLevels(used ?? 100).map((fill, i) => html`<i style=${`--fill: ${fill.toFixed(2)}; --at: ${i};`}></i>`)}</span
  >`;
}

/** A hard drive's platter, with a ring around it for `percent`. */
export function renderPlatter(percent: number | undefined): TemplateResult {
  return html`<span class="platter"
    ><i></i
    ><svg viewBox="0 0 54 54" aria-hidden="true">
      <circle cx="27" cy="27" r="25"></circle>
      ${percent
        ? svg`<circle class="ring" cx="27" cy="27" r="25" pathLength="100" transform="rotate(-90 27 27)" stroke-dasharray=${`${percent.toFixed(1)} 100`}></circle>`
        : nothing}</svg
    ><span class="arm"></span
  ></span>`;
}

export const boardStyles = css`
  .board {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: 20px;
    overflow: hidden;
    background: var(--m3u-board);
    box-shadow: inset 0 0 0 1px var(--m3u-line);
  }

  .traces {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    fill: none;
    stroke: var(--m3u-trace);
    stroke-width: 2;
    stroke-linejoin: round;
  }

  .pulse {
    stroke: var(--m3u-cpu);
    stroke-width: 2.5;
    stroke-linecap: round;
    stroke-dasharray: 7 220;
    stroke-dashoffset: 8;
    animation: m3u-pulse var(--m3u-beat) linear infinite;
  }

  @keyframes m3u-pulse {
    to {
      stroke-dashoffset: -219;
    }
  }

  .top {
    position: relative;
    display: flex;
    gap: 12px;
    height: 94px;
  }

  .drives {
    position: relative;
    display: flex;
    gap: 18px;
  }

  .part {
    box-sizing: border-box;
    position: relative;
    margin: 0;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    text-align: start;
  }

  button.part {
    cursor: pointer;
  }

  .part:focus-visible {
    outline: 2px solid var(--m3p-text);
    outline-offset: 2px;
  }

  .label {
    font-size: 12.5px;
    line-height: 16px;
    font-weight: 500;
    color: var(--m3u-muted);
    white-space: nowrap;
  }

  .value {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    white-space: nowrap;
  }

  .value small {
    font-size: 0.72em;
    font-weight: 600;
    letter-spacing: 0;
    margin-left: 2px;
  }

  .degrees {
    font-size: 13px;
    line-height: 16px;
    font-weight: 600;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    transition: color 0.6s;
  }

  /* ---- processor ---- */

  .cpu {
    flex: none;
    width: 94px;
    height: 94px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    border-radius: 14px;
    background: var(--m3u-metal-edge);
    box-shadow:
      0 0 0 1px var(--m3u-line),
      0 0 22px color-mix(in srgb, var(--tone) 30%, transparent);
    transition: box-shadow 0.6s;
  }

  .cpu::before {
    content: "";
    position: absolute;
    inset: 8px;
    border-radius: 9px;
    background: linear-gradient(145deg, var(--m3u-metal), var(--m3u-metal-edge));
    box-shadow:
      inset 0 1px 0 var(--m3u-shine),
      0 1px 4px rgba(0, 0, 0, 0.25);
  }

  .cpu > * {
    position: relative;
  }

  .cpu svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    fill: none;
    stroke: var(--m3u-line);
    stroke-width: 4;
  }

  .ring {
    stroke: var(--ring, var(--tone));
    stroke-linecap: round;
    transition:
      stroke-dasharray 1s ${unsafeCSS(STANDARD_EASING)},
      stroke 0.6s;
  }

  .cpu .value {
    font-size: 25px;
    line-height: 27px;
  }

  /* ---- memory ---- */

  .ram {
    flex: 0 0 74px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }

  .ram.wide {
    flex: 1;
  }

  .modules {
    display: flex;
    gap: 4px;
    height: 70px;
  }

  .modules i {
    flex: 1;
    position: relative;
    overflow: hidden;
    border-radius: 4px;
    background: var(--m3u-metal-edge);
    box-shadow: inset 0 0 0 1px var(--m3u-line);
  }

  .modules i::before {
    content: "";
    position: absolute;
    inset: auto 0 0;
    height: var(--fill);
    background: var(--m3u-ram);
    transition: height 1s ${unsafeCSS(STANDARD_EASING)};
  }

  .modules i::after {
    content: "";
    position: absolute;
    inset: 0;
    background: repeating-linear-gradient(180deg, transparent 0 9px, var(--m3u-board) 9px 11px);
  }

  .pair {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 6px;
  }

  .pair .value {
    font-size: 16px;
    line-height: 20px;
  }

  /* ---- NVMe ---- */

  .nvme {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }

  .nvme.single {
    justify-content: center;
    gap: 8px;
  }

  .slot {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    height: 34px;
  }

  .slot .degrees {
    min-width: 25px;
    text-align: end;
  }

  .stick {
    box-sizing: border-box;
    position: relative;
    flex: 1;
    min-width: 0;
    height: 30px;
    display: flex;
    gap: 3px;
    padding: 6px 6px 6px 12px;
    border-radius: 5px;
    background: var(--m3u-metal-edge);
    box-shadow: inset 0 0 0 1px var(--m3u-line);
  }

  .stick::before {
    content: "";
    position: absolute;
    left: 0;
    top: 4px;
    bottom: 4px;
    width: 6px;
    background: repeating-linear-gradient(180deg, #d9a93f 0 2px, transparent 2px 4px);
  }

  .stick i {
    flex: 1;
    position: relative;
    overflow: hidden;
    border-radius: 3px;
    background: var(--m3u-well);
  }

  .stick i::before {
    content: "";
    position: absolute;
    inset: 0;
    background: var(--tone);
    transform: scaleX(var(--fill));
    transform-origin: left;
    transition:
      transform 0.6s,
      background 0.6s;
  }

  .stick.plain i::before {
    opacity: 0.3;
  }

  .stick i::after {
    content: "";
    position: absolute;
    inset: 0;
    background: var(--m3u-shine);
    opacity: 0;
    animation: m3u-access 3.2s calc(var(--at) * 0.7s) infinite;
  }

  @keyframes m3u-access {
    0%,
    12%,
    100% {
      opacity: 0;
    }
    6% {
      opacity: 1;
    }
  }

  /* ---- hard drives ---- */

  .drive {
    flex: 1 1 0;
    min-width: 0;
    height: 70px;
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 0 8px;
    border-radius: 13px;
    background: linear-gradient(160deg, var(--m3u-metal), var(--m3u-metal-edge));
    box-shadow:
      inset 0 1px 0 var(--m3u-shine),
      0 0 0 1px var(--m3u-line),
      0 2px 6px rgba(0, 0, 0, 0.2);
  }

  .drive.parity {
    --ring: var(--m3u-parity);
  }

  .drive-text {
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .drive .label {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .drive .value {
    font-size: 18px;
    line-height: 21px;
  }

  .drive .value.big-degrees {
    color: var(--value-ink, inherit);
  }

  .label.failed {
    color: var(--m3u-failed);
    font-weight: 700;
  }

  .platter {
    position: relative;
    flex: none;
    width: 54px;
    height: 54px;
  }

  .platter > i {
    position: absolute;
    inset: 4px;
    border-radius: 50%;
    background:
      radial-gradient(circle, var(--m3u-metal) 0 5px, var(--tone) 5.5px 8px, transparent 8.5px),
      conic-gradient(from 20deg, #8d949e, #dfe3e8 12%, #8d949e 26%, #b9bfc7 50%, #e6e9ed 62%, #8d949e 78%, #aab0b9, #8d949e);
    animation: m3u-spin 2.6s linear infinite;
  }

  .platter svg {
    position: absolute;
    inset: 0;
    width: 54px;
    height: 54px;
    fill: none;
    stroke: var(--m3u-well);
    stroke-width: 3;
  }

  .arm {
    position: absolute;
    right: 0;
    bottom: 1px;
    width: 25px;
    height: 5px;
    border-radius: 3px;
    background: var(--m3p-text);
    transform-origin: calc(100% - 3px) 50%;
    transform: rotate(62deg);
    animation: m3u-seek 3.4s ease-in-out infinite;
  }

  @keyframes m3u-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @keyframes m3u-seek {
    0%,
    100% {
      transform: rotate(62deg);
    }
    30% {
      transform: rotate(44deg);
    }
    45% {
      transform: rotate(56deg);
    }
    70% {
      transform: rotate(36deg);
    }
  }

  /* The data running between the two drives while a check compares them. */
  .link {
    position: absolute;
    left: calc(50% - 9px);
    top: 27px;
    width: 18px;
    height: 17px;
    background: repeating-linear-gradient(90deg, var(--m3u-parity) 0 5px, transparent 5px 12px) 0 0 / 24px 3px repeat-x,
      repeating-linear-gradient(90deg, var(--m3u-parity) 0 5px, transparent 5px 12px) 0 7px / 24px 3px repeat-x,
      repeating-linear-gradient(90deg, var(--m3u-parity) 0 5px, transparent 5px 12px) 0 14px / 24px 3px repeat-x;
    animation: m3u-link 1s linear infinite;
  }

  @keyframes m3u-link {
    to {
      background-position:
        24px 0,
        24px 7px,
        24px 14px;
    }
  }
`;
