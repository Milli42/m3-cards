import { DragThrottle } from "./drag-throttle";
import type { TapHoldListeners } from "./gestures";

// Setting a level by dragging sideways across a tile that is also a button.
//
// The slider in slider-intent.ts owns its whole surface, so it can jump to
// wherever it is touched. A tile cannot: it has a tap and a hold of its own,
// and it sits in the middle of a page people scroll. So the drag here starts
// only once a finger (or mouse) has clearly gone sideways, moves the level
// from where it stands instead of jumping to the finger, and takes the press
// away from tap and hold the moment it starts.

/** Sideways travel before a press becomes a drag. */
const DRAG_SLOP_PX = 8;
/** Sideways has to beat up-and-down by this much: a slanted scroll is a scroll. */
const DRAG_DOMINANCE = 1.5;
/** Shortest run to either end, for a press that begins close to an edge. */
const MIN_RUN_PX = 60;
/** How long the released value stands in for the one not yet reported. */
const HOLD_MS = 3000;

/**
 * The level while the finger is at `x`, for a drag that began at `x0` with
 * `start`. Both ends stay in reach from anywhere on the tile: 100 is at its
 * right edge and 0 at its left, whatever the level was to begin with.
 */
export function dragLevel(start: number, x0: number, x: number, left: number, right: number): number {
  const dx = x - x0;
  const level = dx >= 0
    ? start + ((100 - start) * dx) / Math.max(MIN_RUN_PX, right - x0)
    : start + (start * dx) / Math.max(MIN_RUN_PX, x0 - left);
  return Math.round(Math.min(100, Math.max(0, level)));
}

export interface LevelDragTarget {
  key: string;
  /** Where the tile stands now, 0 to 100. */
  level: number;
  /** Called on release, and never for a drag the browser took away. */
  commit: (level: number) => void;
  /** Called while dragging, at most once per `liveMs`. Leave out for motors. */
  live?: (level: number) => void;
  liveMs?: number;
  /** Still on its way, so the released value may stand in for longer. */
  busy?: () => boolean;
}

interface Press {
  /** As it was when pressed. What a drag acts on must not change halfway,
   *  as the lights it turns on start to report. */
  target: LevelDragTarget;
  key: string;
  id: number;
  x: number;
  y: number;
  dragging: boolean;
  start: number;
  left: number;
  right: number;
  level: number;
  throttle?: DragThrottle<number>;
}

export class LevelDrag {
  private _press?: Press;
  private readonly _held = new Map<string, { level: number; timer: ReturnType<typeof setTimeout> }>();

  constructor(private readonly _host: { requestUpdate(): void }) {}

  get active(): boolean {
    return !!this._press?.dragging;
  }

  dragging(key: string): boolean {
    return !!this._press?.dragging && this._press.key === key;
  }

  /** What the tile should show: the finger's value, then the released one until it is reported. */
  level(key: string, reported: number): number {
    if (this.dragging(key)) return this._press!.level;
    const held = this._held.get(key);
    if (!held) return reported;
    if (Math.abs(held.level - reported) > 1) return held.level;
    this._release(key);
    return reported;
  }

  /** Stop standing in for the reported value, e.g. because the command failed. */
  drop(key: string): void {
    this._release(key);
    this._host.requestUpdate();
  }

  clear(): void {
    this._press?.throttle?.clear();
    this._press = undefined;
    for (const key of [...this._held.keys()]) this._release(key);
  }

  private _release(key: string): void {
    const held = this._held.get(key);
    if (held) clearTimeout(held.timer);
    this._held.delete(key);
  }

  private _hold(target: LevelDragTarget, level: number): void {
    const { key } = target;
    this._release(key);
    const timer = setTimeout(() => {
      if (target.busy?.()) {
        this._hold(target, level);
        return;
      }
      this._held.delete(key);
      this._host.requestUpdate();
    }, HOLD_MS);
    this._held.set(key, { level, timer });
  }

  /** The tile's tap and hold listeners with the drag laid over them. */
  listeners(target: LevelDragTarget, tap: TapHoldListeners): TapHoldListeners {
    const mine = (e: PointerEvent) => this._press?.id === e.pointerId && this._press.key === target.key;
    return {
      ...tap,
      "@pointerdown": (e) => {
        if (!e.isPrimary && this._press) return;
        this._press?.throttle?.clear();
        this._press = undefined;
        if (e.isPrimary && e.button === 0) {
          const { left, right } = (e.currentTarget as HTMLElement).getBoundingClientRect();
          this._press = {
            target, key: target.key, id: e.pointerId, x: e.clientX, y: e.clientY,
            dragging: false, start: target.level, level: target.level, left, right,
          };
        }
        tap["@pointerdown"](e);
      },
      "@pointermove": (e) => {
        if (!mine(e)) {
          tap["@pointermove"](e);
          return;
        }
        const press = this._press!;
        if (!press.dragging) {
          const dx = Math.abs(e.clientX - press.x);
          const dy = Math.abs(e.clientY - press.y);
          if (dy >= DRAG_SLOP_PX && dy * DRAG_DOMINANCE > dx) this._press = undefined;
          if (dx < DRAG_SLOP_PX || dx < dy * DRAG_DOMINANCE) {
            tap["@pointermove"](e);
            return;
          }
          tap["@pointercancel"](e);
          press.dragging = true;
          press.x = e.clientX;
          const { live, liveMs = 200 } = press.target;
          if (live) press.throttle = new DragThrottle(live, liveMs);
          try {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          } catch {
            /* the pointer is already gone; the drag ends with the next event */
          }
          this._host.requestUpdate();
          return;
        }
        const level = dragLevel(press.start, press.x, e.clientX, press.left, press.right);
        if (level === press.level) return;
        press.level = level;
        press.throttle?.call(level);
        this._host.requestUpdate();
      },
      "@pointerup": (e) => {
        if (!mine(e) || !this._press!.dragging) {
          if (mine(e)) {
            this._press = undefined;
            // A tap changes the level too, and is not to be talked over.
            this._release(target.key);
          }
          tap["@pointerup"](e);
          return;
        }
        const press = this._press!;
        this._press = undefined;
        press.throttle?.clear();
        const level = dragLevel(press.start, press.x, e.clientX, press.left, press.right);
        if (level !== press.start || press.level !== press.start) {
          this._hold(press.target, level);
          press.target.commit(level);
        }
        this._host.requestUpdate();
      },
      "@pointercancel": (e) => {
        if (mine(e)) {
          this._press!.throttle?.clear();
          this._press = undefined;
          this._host.requestUpdate();
        }
        tap["@pointercancel"](e);
      },
    };
  }
}
