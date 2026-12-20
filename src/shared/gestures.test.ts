import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Node has no window; the gesture only needs timers and scroll events from it.
const win = new EventTarget() as EventTarget & typeof globalThis;
Object.assign(win, { setTimeout, clearTimeout });
vi.stubGlobal("window", win);

const { TapHoldGesture } = await import("./gestures");

const at = (x: number, y: number) =>
  ({ clientX: x, clientY: y, preventDefault: () => {} }) as unknown as PointerEvent;

describe("TapHoldGesture taps", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    const onTap = vi.fn();
    const l = new TapHoldGesture().listeners({ onTap, onHold: vi.fn() });
    return { onTap, l };
  };

  it("fires on a still press and release", () => {
    const { onTap, l } = setup();
    l["@pointerdown"](at(50, 50));
    l["@pointerup"](at(52, 51));
    expect(onTap).toHaveBeenCalledOnce();
  });

  it("ignores a swipe that reports its movement", () => {
    const { onTap, l } = setup();
    l["@pointerdown"](at(50, 50));
    l["@pointermove"](at(50, 80));
    l["@pointerup"](at(50, 52));
    expect(onTap).not.toHaveBeenCalled();
  });

  it("ignores a swipe whose release is far from the press", () => {
    const { onTap, l } = setup();
    l["@pointerdown"](at(50, 50));
    l["@pointerup"](at(50, 20));
    expect(onTap).not.toHaveBeenCalled();
  });

  it("ignores a release after the page scrolled under the finger", () => {
    const { onTap, l } = setup();
    l["@pointerdown"](at(50, 50));
    window.dispatchEvent(new Event("scroll"));
    l["@pointerup"](at(50, 50));
    expect(onTap).not.toHaveBeenCalled();
  });

  it("ignores a press that stops a fling, then accepts the next tap", () => {
    const { onTap, l } = setup();
    window.dispatchEvent(new Event("scroll"));
    l["@pointerdown"](at(50, 50));
    l["@pointerup"](at(50, 50));
    expect(onTap).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    l["@pointerdown"](at(50, 50));
    l["@pointerup"](at(50, 50));
    expect(onTap).toHaveBeenCalledOnce();
  });

  it("guards cards without a hold action too", () => {
    const onTap = vi.fn();
    const l = new TapHoldGesture().listeners({ onTap });
    l["@pointerdown"](at(50, 50));
    l["@pointermove"](at(50, 90));
    l["@pointerup"](at(50, 90));
    expect(onTap).not.toHaveBeenCalled();
  });
});
