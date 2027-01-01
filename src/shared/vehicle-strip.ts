import { css, html, type TemplateResult } from "lit";

// The vehicle card's dash strip: the 12 V battery as a small gauge, and the
// odometer as digits that roll when the car reports a new distance.

/** A whole number of miles or km as an odometer shows it: rounded down, never below 0. */
export function odometerDigits(value: number): string {
  return String(Math.max(0, Math.floor(value)));
}

const REEL = html`${Array.from({ length: 10 }, (_, d) => html`<i>${d}</i>`)}`;

export function renderOdometer(value: number): TemplateResult {
  return html`<span class="reels"
    >${[...odometerDigits(value)].map((d) => html`<span class="reel"><span style=${`--m3v-digit: ${d};`}>${REEL}</span></span>`)}</span
  >`;
}

export function renderGauge(percent: number | undefined, color: string): TemplateResult {
  return html`<span class="gauge"><span style=${`width: ${percent ?? 0}%; background: ${color};`}></span></span>`;
}

export const stripStyles = css`
  .strip {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    column-gap: 12px;
    padding: 0 14px;
    border-radius: 18px;
    background: color-mix(in srgb, var(--m3p-text, currentColor) 8%, transparent);
  }

  .strip-item {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 36px;
    margin: 0;
    padding: 0;
    border: none;
    border-radius: 10px;
    background: none;
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    color: var(--m3p-secondary-text, var(--secondary-text-color));
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    --mdc-icon-size: 18px;
  }

  button.strip-item {
    cursor: pointer;
  }

  /* Taller than it looks, for a finger. */
  button.strip-item::before {
    content: "";
    position: absolute;
    inset: -3px -6px;
  }

  .strip-item:focus-visible {
    outline: 2px solid var(--m3v-accent);
    outline-offset: 2px;
  }

  .strip-value {
    font-size: 14px;
    color: var(--m3p-text);
  }

  .gauge {
    position: relative;
    box-sizing: border-box;
    width: 44px;
    height: 16px;
    margin-top: 3px;
    padding: 2px;
    border-radius: 5px;
    background: #0f1114;
    box-shadow: 0 0 0 1px currentColor;
  }

  .gauge::before,
  .gauge::after {
    content: "";
    position: absolute;
    top: -4px;
    width: 7px;
    height: 3px;
    border-radius: 1.5px 1.5px 0 0;
    background: currentColor;
  }

  .gauge::before {
    left: 7px;
  }

  .gauge::after {
    right: 7px;
  }

  .gauge > span {
    display: block;
    height: 100%;
    border-radius: 3px;
    transition: width 0.6s, background 0.4s;
  }

  .strip.fed .gauge > span {
    animation: m3v-fed 2s ease-in-out infinite;
  }

  @keyframes m3v-fed {
    50% {
      opacity: 0.5;
    }
  }

  .reels {
    display: flex;
    gap: 2px;
    font-size: 14px;
    font-weight: 700;
    line-height: 18px;
    color: #ecedef;
  }

  .reel {
    width: 16px;
    height: 18px;
    overflow: hidden;
    border-radius: 4px;
    background: #0f1114;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1);
  }

  .reel > span {
    display: block;
    transform: translateY(calc(var(--m3v-digit) * -18px));
    transition: transform 0.7s cubic-bezier(0.3, 1.2, 0.5, 1);
  }

  .reel i {
    display: block;
    height: 18px;
    font-style: normal;
    text-align: center;
  }

  .no-animations .strip * {
    animation: none !important;
    transition: none !important;
  }

  @media (prefers-reduced-motion: reduce) {
    .strip * {
      animation: none !important;
      transition: none !important;
    }
  }
`;
