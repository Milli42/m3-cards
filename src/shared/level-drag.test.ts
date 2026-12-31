import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TapHoldListeners } from "./gestures";
import { LevelDrag, dragLevel } from "./level-drag";

const tile = {
  getBoundingClientRect: () => ({ left: 0, right: 200 }),
  setPointerCapture: () => {},
};

function ev(x: number, y = 0, pointerId = 1): PointerEvent {
  return { clientX: x, clientY: y, pointerId, isPrimary: true, button: 0, currentTarget: tile } as unknown as PointerEvent;
}

function setup(level: number, extra: { live?: (level: number) => void; busy?: () => boolean } = {}) {
  const host = { requestUpdate: vi.fn() };
  const drag = new LevelDrag(host);
  const commit = vi.fn();
  const tap = Object.fromEntries(
    ["@pointerdown", "@pointermove", "@pointerup", "@pointercancel", "@contextmenu", "@keydown"].map((name) => [name, vi.fn()]),
  ) as unknown as TapHoldListeners;
  return { drag, commit, tap, on: drag.listeners({ key: "a", level, commit, ...extra }, tap) };
}

describe("dragLevel", () => {
  it("moves on from where the level stands", () => {
    expect(dragLevel(40, 100, 100, 0, 200)).toBe(40);
  });

  it("reaches both ends at the edges of the tile, wherever the drag began", () => {
    expect(dragLevel(0, 100, 200, 0, 200)).toBe(100);
    expect(dragLevel(90, 80, 0, 0, 200)).toBe(0);
    expect(dragLevel(50, 100, 400, 0, 200)).toBe(100);
    expect(dragLevel(50, 100, -90, 0, 200)).toBe(0);
  });

  it("stays controllable next to an edge", () => {
    expect(dragLevel(0, 195, 200, 0, 200)).toBeLessThan(10);
  });
});

describe("LevelDrag", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("leaves a press that stays put to tap and hold", () => {
    const { commit, tap, on } = setup(40);
    on["@pointerdown"](ev(50));
    on["@pointermove"](ev(54, 2));
    on["@pointerup"](ev(54, 2));
    expect(tap["@pointerup"]).toHaveBeenCalledOnce();
    expect(commit).not.toHaveBeenCalled();
  });

  it("leaves an upright or slanted swipe to the page, even if it turns sideways later", () => {
    const { drag, commit, on } = setup(40);
    on["@pointerdown"](ev(50));
    on["@pointermove"](ev(59, 9));
    on["@pointermove"](ev(150, 12));
    expect(drag.dragging("a")).toBe(false);
    on["@pointerup"](ev(150, 12));
    expect(commit).not.toHaveBeenCalled();
  });

  it("takes the press away from tap and hold once it goes sideways", () => {
    const { drag, commit, tap, on } = setup(40);
    on["@pointerdown"](ev(90));
    on["@pointermove"](ev(100));
    expect(tap["@pointercancel"]).toHaveBeenCalledOnce();
    expect(drag.level("a", 40)).toBe(40);
    on["@pointermove"](ev(150));
    expect(drag.level("a", 40)).toBe(70);
    on["@pointerup"](ev(200));
    expect(tap["@pointerup"]).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledExactlyOnceWith(100);
  });

  it("sends nothing when the browser takes the gesture", () => {
    const { drag, commit, on } = setup(40);
    on["@pointerdown"](ev(90));
    on["@pointermove"](ev(100));
    on["@pointermove"](ev(150));
    on["@pointercancel"](ev(150));
    expect(commit).not.toHaveBeenCalled();
    expect(drag.level("a", 40)).toBe(40);
  });

  it("shows the released value until it is reported, but not forever", () => {
    let busy = true;
    const { drag, on } = setup(40, { busy: () => busy });
    on["@pointerdown"](ev(90));
    on["@pointermove"](ev(100));
    on["@pointerup"](ev(200));
    expect(drag.level("a", 40)).toBe(100);
    vi.advanceTimersByTime(3500);
    expect(drag.level("a", 55)).toBe(100);
    busy = false;
    vi.advanceTimersByTime(3500);
    expect(drag.level("a", 55)).toBe(55);
  });

  it("finishes with the lights it started with", () => {
    const { drag, commit, tap, on } = setup(0);
    on["@pointerdown"](ev(90));
    on["@pointermove"](ev(100));
    const later = vi.fn();
    drag.listeners({ key: "a", level: 30, commit: later }, tap)["@pointerup"](ev(200));
    expect(commit).toHaveBeenCalledOnce();
    expect(later).not.toHaveBeenCalled();
  });
});
