import { CAMERA_ZOOM_MAX } from "../const";

/**
 * Which part of a picture is on show: the point of the picture in the middle
 * of the frame, from 0 to 1, and the zoom. At zoom 1 the picture just fills the
 * frame, so below 1 more of a picture with another shape comes into view.
 */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

/** The picture at zoom 1, in widths and heights of the frame. One of them is 1, the other at least that. */
export interface Cover {
  w: number;
  h: number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function coverOf(picture: number, frame: number): Cover {
  return picture > frame ? { w: picture / frame, h: 1 } : { w: 1, h: frame / picture };
}

/** The zoom that shows the whole picture. */
export const wholeZoom = ({ w, h }: Cover): number => 1 / Math.max(w, h);

/** Keeps the zoom in range and the picture from leaving the frame. A side that fits in whole is centered. */
export function keepIn(view: View, cover: Cover): View {
  const zoom = clamp(view.zoom, wholeZoom(cover), CAMERA_ZOOM_MAX);
  const along = (at: number, size: number): number => {
    const half = 0.5 / (size * zoom);
    return half >= 0.5 ? 0.5 : clamp(at, half, 1 - half);
  };
  return { x: along(view.x, cover.w), y: along(view.y, cover.h), zoom };
}

/** Moves the picture by a part of the frame. */
export function dragged(view: View, cover: Cover, dx: number, dy: number): View {
  return keepIn({ ...view, x: view.x - dx / (cover.w * view.zoom), y: view.y - dy / (cover.h * view.zoom) }, cover);
}

/** Zooms and keeps what is at this point of the frame where it is. */
export function zoomedAt(view: View, cover: Cover, zoom: number, px = 0.5, py = 0.5): View {
  const to = clamp(zoom, wholeZoom(cover), CAMERA_ZOOM_MAX);
  const along = (at: number, size: number, p: number): number => at + (p - 0.5) / (size * view.zoom) - (p - 0.5) / (size * to);
  return keepIn({ x: along(view.x, cover.w, px), y: along(view.y, cover.h, py), zoom: to }, cover);
}

/** The transform of an element that has the size of the cover and starts in the frame's corner. In percent, so it fits a frame of any size. */
export function viewTransform({ x, y, zoom }: View, { w, h }: Cover): string {
  const shift = (at: number, size: number): string => `${((0.5 / size - at * zoom) * 100).toFixed(3)}%`;
  return `translate(${shift(x, w)}, ${shift(y, h)}) scale(${zoom.toFixed(4)})`;
}

// ---- remembering ------------------------------------------------------------------

const KEY = "m3-camera-view:";

/** A wide camera is only worth setting once, so the view outlives the page. */
export function loadView(id: string): View | undefined {
  try {
    const view = JSON.parse(window.localStorage.getItem(KEY + id) ?? "null") as View | null;
    return view && [view.x, view.y, view.zoom].every(Number.isFinite) ? view : undefined;
  } catch {
    return undefined;
  }
}

export function saveView(id: string, view: View | undefined): void {
  try {
    if (view) window.localStorage.setItem(KEY + id, JSON.stringify(view));
    else window.localStorage.removeItem(KEY + id);
  } catch {
    // Without storage it lasts as long as the page does.
  }
}
