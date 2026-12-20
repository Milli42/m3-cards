import { activateOnKey } from "./a11y";

const HOLD_MS = 500;
const MOVE_CANCEL_PX = 16;
const DOUBLE_TAP_WINDOW_MS = 250;
// A finger that travels further than this between press and release was
// scrolling or swiping, not tapping. Smaller than MOVE_CANCEL_PX because a
// tap should be still; a hold only needs to stay roughly in place.
const TAP_SLOP_PX = 10;
// A press this soon after the page last scrolled is the finger catching a
// fling to stop it, not a tap on whatever tile happened to be underneath.
const SCROLL_SETTLE_MS = 150;

let lastScrollAt = 0;
let scrollWatchInstalled = false;
function watchScroll(): void {
  if (scrollWatchInstalled || typeof window === "undefined") return;
  scrollWatchInstalled = true;
  window.addEventListener("scroll", () => {
    lastScrollAt = Date.now();
  }, { passive: true, capture: true });
}

export interface TapHoldHandlers {
  onTap?: () => void;
  onHold?: () => void;
  onDoubleTap?: () => void;
  /** Fires true the moment a hold starts (not when it fires) and false when
   * it ends, so a tile can show a pressed state while the hold is pending —
   * without it the hold reads as unresponsive until the action appears. */
  onPressChange?: (pressed: boolean) => void;
}

export interface TapHoldListeners {
  "@pointerdown": (e: PointerEvent) => void;
  "@pointermove": (e: PointerEvent) => void;
  "@pointerup": (e: PointerEvent) => void;
  "@pointercancel": (e: PointerEvent) => void;
  "@contextmenu": (e: Event) => void;
  "@keydown": (e: KeyboardEvent) => void;
}

interface GestureState {
  startX: number;
  startY: number;
  held: boolean;
  /** The press can no longer become a tap: it moved, the page scrolled
   * under it, or it began while a scroll was still settling. */
  tapCancelled: boolean;
  lastTapAt: number;
  holdTimer?: number;
  tapTimer?: number;
}

// Tap / hold / double-tap over pointer events, for tile grids that need all
// three on one element (m3-lights-overview: tap toggles, hold opens a popup).
// One instance is shared across a tile's listeners, not re-created per
// render — it owns pending timers.
export class TapHoldGesture {
  private _state: GestureState = { startX: 0, startY: 0, held: false, tapCancelled: false, lastTapAt: 0 };
  private _scrollHandler?: () => void;

  constructor() {
    watchScroll();
  }

  // Call from disconnectedCallback so a pending hold/tap timer doesn't fire
  // (or leave a dangling pressed state) after the element is gone.
  cancel(): void {
    this._detachScrollGuard();
    if (this._state.holdTimer !== undefined) window.clearTimeout(this._state.holdTimer);
    if (this._state.tapTimer !== undefined) window.clearTimeout(this._state.tapTimer);
    this._state.holdTimer = undefined;
    this._state.tapTimer = undefined;
  }

  // A touch scroll does not reliably fire pointermove before the browser
  // takes the gesture over, and on some phones it still ends in pointerup
  // rather than pointercancel, so the scroll itself is watched as a second
  // cancel path for both a pending hold and the tap.
  private _attachScrollGuard(onCancel: () => void): void {
    this._detachScrollGuard();
    this._scrollHandler = () => {
      onCancel();
      this._detachScrollGuard();
    };
    window.addEventListener("scroll", this._scrollHandler, { passive: true, capture: true });
  }

  private _detachScrollGuard(): void {
    if (this._scrollHandler) {
      window.removeEventListener("scroll", this._scrollHandler, { capture: true });
      this._scrollHandler = undefined;
    }
  }

  listeners(handlers: TapHoldHandlers): TapHoldListeners {
    const resolveTap = (): void => {
      if (!handlers.onDoubleTap) {
        handlers.onTap?.();
        return;
      }
      const now = Date.now();
      if (now - this._state.lastTapAt < DOUBLE_TAP_WINDOW_MS) {
        this._state.lastTapAt = 0;
        if (this._state.tapTimer !== undefined) window.clearTimeout(this._state.tapTimer);
        this._state.tapTimer = undefined;
        handlers.onDoubleTap();
        return;
      }
      // First tap of a possible pair: wait out the window before committing
      // to onTap, so a fast second tap can still upgrade it to onDoubleTap.
      this._state.lastTapAt = now;
      this._state.tapTimer = window.setTimeout(() => {
        this._state.tapTimer = undefined;
        handlers.onTap?.();
      }, DOUBLE_TAP_WINDOW_MS);
    };

    return {
      "@pointerdown": (e) => {
        this.cancel();
        this._state.held = false;
        this._state.startX = e.clientX;
        this._state.startY = e.clientY;
        this._state.tapCancelled = Date.now() - lastScrollAt < SCROLL_SETTLE_MS;
        const cancelHold = (): void => {
          if (this._state.holdTimer === undefined) return;
          window.clearTimeout(this._state.holdTimer);
          this._state.holdTimer = undefined;
          handlers.onPressChange?.(false);
        };
        this._attachScrollGuard(() => {
          this._state.tapCancelled = true;
          cancelHold();
        });
        if (!handlers.onHold) return;
        handlers.onPressChange?.(true);
        this._state.holdTimer = window.setTimeout(() => {
          this._state.holdTimer = undefined;
          this._state.held = true;
          handlers.onPressChange?.(false);
          navigator.vibrate?.(15);
          handlers.onHold?.();
        }, HOLD_MS);
      },
      "@pointermove": (e) => {
        const dx = Math.abs(e.clientX - this._state.startX);
        const dy = Math.abs(e.clientY - this._state.startY);
        if (dx > TAP_SLOP_PX || dy > TAP_SLOP_PX) this._state.tapCancelled = true;
        if (this._state.holdTimer === undefined) return;
        if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
          window.clearTimeout(this._state.holdTimer);
          this._state.holdTimer = undefined;
          handlers.onPressChange?.(false);
        }
      },
      "@pointerup": (e) => {
        this._detachScrollGuard();
        handlers.onPressChange?.(false);
        if (this._state.holdTimer !== undefined) {
          window.clearTimeout(this._state.holdTimer);
          this._state.holdTimer = undefined;
        }
        if (this._state.held) {
          this._state.held = false;
          e.preventDefault();
          return;
        }
        // pointermove isn't guaranteed to report every step of a swipe, so
        // the release point is checked against the press point as well.
        const moved =
          Math.abs(e.clientX - this._state.startX) > TAP_SLOP_PX ||
          Math.abs(e.clientY - this._state.startY) > TAP_SLOP_PX;
        if (this._state.tapCancelled || moved) {
          this._state.tapCancelled = false;
          return;
        }
        resolveTap();
      },
      "@pointercancel": () => {
        this.cancel();
        this._state.held = false;
        handlers.onPressChange?.(false);
      },
      // A hold is meant to trigger onHold, not the browser's own long-press
      // context menu racing it.
      "@contextmenu": (e) => {
        if (handlers.onHold) e.preventDefault();
      },
      "@keydown": activateOnKey(() => handlers.onTap?.()),
    };
  }
}
