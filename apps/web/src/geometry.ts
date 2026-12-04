import type { Pos, Rect } from './codeMapModel';

export type Camera = { x: number; y: number; z: number };
/** Far enough out to see a whole board of several large frames at once. */
export const MIN_ZOOM = 0.03;

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const boundsOf = (rects: Rect[]): Rect => { const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y)); return { x, y, w: Math.max(...rects.map(r => r.x + r.w)) - x, h: Math.max(...rects.map(r => r.y + r.h)) - y }; };
export const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
export const rectContains = (outer: Rect, inner: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
export const overlapArea = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** A card belongs to a frame while the centre of its header (top 60 px) lies inside the frame. */
export const centerInside = (outer: Rect, inner: Rect) => { const cx = inner.x + inner.w / 2, cy = inner.y + Math.min(inner.h, 60) / 2; return cx >= outer.x && cx <= outer.x + outer.w && cy >= outer.y && cy <= outer.y + outer.h; };
/** Zoom by `factor` keeping the screen point (sx, sy) fixed. */
export const zoomAt = (cam: Camera, factor: number, sx: number, sy: number): Camera => { const z = clamp(cam.z * factor, MIN_ZOOM, 2.5); return { z, x: sx - (sx - cam.x) * z / cam.z, y: sy - (sy - cam.y) * z / cam.z }; };
export const screenToWorld = (cam: Camera, sx: number, sy: number): Pos => ({ x: (sx - cam.x) / cam.z, y: (sy - cam.y) / cam.z });

/** Bezier from a caller line (left/right edge of its card) to the callee card's title; loops round the right side when the cards overlap horizontally. */
export function route(from: Rect, startY: number, to: Rect) {
  const endY = to.y + 26;
  let sx: number, ex: number, c1: number, c2: number;
  if (to.x >= from.x + from.w - 20) { sx = from.x + from.w; ex = to.x - 3; const d = Math.max(50, (ex - sx) / 2); c1 = sx + d; c2 = ex - d; }
  else if (to.x + to.w <= from.x + 20) { sx = from.x; ex = to.x + to.w + 3; const d = Math.max(50, (sx - ex) / 2); c1 = sx - d; c2 = ex + d; }
  else { sx = from.x + from.w; ex = to.x + to.w + 3; const out = Math.max(sx, ex) + 70 + Math.min(120, Math.abs(endY - startY) * 0.12); c1 = out; c2 = out; }
  const angle = ex >= c2 ? 0 : Math.PI;
  const head = (a: number) => `${ex - 11 * Math.cos(angle + a)},${endY - 11 * Math.sin(angle + a)}`;
  return { d: `M ${sx} ${startY} C ${c1} ${startY}, ${c2} ${endY}, ${ex} ${endY}`, head: `M ${head(-0.45)} L ${ex},${endY} L ${head(0.45)} Z`, start: { x: sx, y: startY }, mid: { x: (sx + ex) / 2 + (c1 === c2 ? c1 - Math.max(sx, ex) : 0) * 0.75, y: (startY + endY) / 2 } };
}
