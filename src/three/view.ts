// SPDX-License-Identifier: MIT
//
// The turntable: view state, where a world point lands on screen, and where a screen point meets the canopy plane.

import { type Basis, fitZoom, viewBasis } from "../core/camera.js";
import type { Vec2 } from "../core/geometry.js";
import { LENS_REACH, LENS_ZOOM, lensFit } from "../core/layout.js";
import type { CanopyLayout, Inset, Params, RegionLayout } from "../core/types.js";

export interface View {
  azimuth: number;
  /** Radians off the vertical, 0..maxTilt. */
  tilt: number;
  /** 1 = the whole grove fits the safe rectangle; at most 12. */
  zoom: number;
  /** Pan, in world units along the screen axes (right, up). Only above zoom 1. */
  center: Vec2;
}

export const DEFAULT_VIEW: View = { azimuth: -0.6, tilt: 0.8, zoom: 1, center: [0, 0] };
export const MAX_ZOOM = 12;

export interface Screen {
  width: number;
  height: number;
  inset: Inset;
  /** While floors turn: how far the floor being left lies above the one that opens, in world units. */
  rise?: number;
  /** How far the camera has gone down to the ground, 0..1. */
  dive?: number;
  /** Pixels kept free at the bottom once the camera is on the ground (the floor switch sits there). */
  foot?: number;
}

export interface Projection {
  basis: Basis;
  /** px per world unit. */
  z: number;
  /** Screen offset of the world origin from the top left corner, before the basis is applied. */
  ox: number;
  oy: number;
}

const NO_INSET: Inset = { top: 0, right: 0, bottom: 0, left: 0 };

export function safeRect(s: Screen): { x: number; y: number; w: number; h: number } {
  const i = s.inset ?? NO_INSET;
  return { x: i.left, y: i.top, w: Math.max(1, s.width - i.left - i.right), h: Math.max(1, s.height - i.top - i.bottom) };
}

/** Keeps a view inside its limits: tilt within [0, maxTilt], zoom within [1, 12], pan so the bed stays in the safe rectangle. */
export function clampView(v: View, p: Pick<Params, "maxTilt" | "bedRadius">): View {
  const tilt = Math.min(p.maxTilt, Math.max(0, v.tilt));
  const zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom));
  const lim = p.bedRadius * (1 - 1 / zoom);
  const center: Vec2 = [Math.min(lim, Math.max(-lim, v.center[0])), Math.min(lim, Math.max(-lim, v.center[1]))];
  return { azimuth: v.azimuth, tilt, zoom, center };
}

/** How much of the stack the view shows: 1 at the overview, 0 once the camera is on one floor. */
export function stackShare(zoom: number): number {
  const t = Math.min(1, Math.max(0, (zoom - 1) / 0.8));
  return 1 - t * t * (3 - 2 * t);
}

const floored = (p: Params) => p.stand !== undefined;

/** The height that lies in the middle of the safe rectangle when the view is not panned. */
function middle(p: Params, s: Screen, zoom: number): number {
  // One canopy: canopy and ground together. Floors: the whole stack at the overview, so it stands still while its
  // floors turn; closer up, the floor being read.
  let h = -p.trunk / 2;
  if (floored(p)) {
    const w = stackShare(zoom);
    h = (w * ((p.stack ?? 0) - p.trunk)) / 2 + (1 - w) * ((s.rise ?? 0) - p.stand! / 2);
  }
  const d = s.dive ?? 0;
  return d ? h + (-p.trunk - h) * d : h;
}

/** px per world unit at a zoom: the stack fits at the overview, one floor alone would fit closer up, the ground alone below. */
function scaleAt(p: Params, s: Screen, tilt: number, zoom: number): number {
  const safe = safeRect(s);
  const size = { width: safe.w, height: safe.h };
  let f = fitZoom(size, tilt, p);
  if (floored(p)) f += (1 - stackShare(zoom)) * (fitZoom(size, tilt, { bedRadius: p.bedRadius, trunk: p.stand! }) - f);
  const d = s.dive ?? 0;
  if (d) f += d * (fitZoom({ width: safe.w, height: Math.max(1, safe.h - (s.foot ?? 0)) }, tilt, { bedRadius: p.bedRadius, trunk: 0 }) - f);
  return f * zoom;
}

export function projection(v: View, s: Screen, p: Params): Projection {
  const safe = safeRect(s);
  const z = scaleAt(p, s, v.tilt, v.zoom);
  const ox = safe.x + safe.w / 2 + v.center[0] * z;
  const oy = safe.y + (safe.h - (s.foot ?? 0) * (s.dive ?? 0)) / 2 + middle(p, s, v.zoom) * Math.sin(v.tilt) * z - v.center[1] * z;
  return { basis: viewBasis(v.azimuth, v.tilt), z, ox, oy };
}

/** World (x, height, z) to screen px (y down). */
export function toScreen(pr: Projection, x: number, y: number, z: number): Vec2 {
  const b = pr.basis;
  const r = x * b.right[0] + y * b.right[1] + z * b.right[2];
  const u = x * b.up[0] + y * b.up[1] + z * b.up[2];
  return [pr.ox + r * pr.z, pr.oy - u * pr.z];
}

/** Screen px to the plan point where the view ray meets the canopy plane (height 0). */
export function toPlan(pr: Projection, sx: number, sy: number): Vec2 {
  const b = pr.basis;
  const r = (sx - pr.ox) / pr.z;
  const u = -(sy - pr.oy) / pr.z;
  // r = x*right.x + z*right.z, u = x*up.x + z*up.z (height 0)
  const det = b.right[0] * b.up[2] - b.right[2] * b.up[0];
  return [(r * b.up[2] - u * b.right[2]) / det, (u * b.right[0] - r * b.up[0]) / det];
}

/** The view after zooming by `factor` with the screen point (sx, sy) kept in place. */
export function zoomAt(v: View, s: Screen, p: Params, factor: number, sx: number, sy: number): View {
  const pr = projection(v, s, p);
  const next = clampView({ ...v, zoom: v.zoom * factor }, p);
  const pr2 = projection({ ...next, center: [0, 0] }, s, p);
  // World coordinates (along right/up) of the point under the pointer stay put.
  const r = (sx - pr.ox) / pr.z;
  const u = -(sy - pr.oy) / pr.z;
  const cx = (sx - pr2.ox) / pr2.z - r;
  const cy = -(sy - pr2.oy) / pr2.z - u;
  return clampView({ ...next, center: [cx, cy] }, p);
}

/** The view that puts world point (x, h, z) at the centre of the safe rectangle at the given zoom. */
export function viewOn(v: View, s: Screen, p: Params, x: number, h: number, z: number, zoom: number): View {
  const next = clampView({ ...v, zoom, center: [0, 0] }, p);
  const b = viewBasis(next.azimuth, next.tilt);
  const r = x * b.right[0] + h * b.right[1] + z * b.right[2];
  const u = x * b.up[0] + h * b.up[1] + z * b.up[2];
  // ox + r*z must be the safe centre: center[0] = -r; oy - u*z likewise, from the height in the middle.
  return clampView({ ...next, center: [-r, -u + middle(p, { ...s, rise: 0 }, next.zoom) * Math.sin(next.tilt)] }, p);
}

/**
 * How far the lens camera moves in on a region (x overview), seen from `at`. The region and the ground under it
 * fill the safe rectangle; when topic names need more, the camera goes a little further, and the rest of the
 * names wait for the zoom.
 */
export function lensZoom(layout: CanopyLayout, r: RegionLayout, at: View, screen: Screen): number {
  const p = layout.params;
  const stand = p.stand ?? p.trunk;
  const fit = lensFit({ bedRadius: p.bedRadius, trunk: stand }, r.poly, r.c);
  const need = Math.max(1, ...layout.tufts.filter((t) => t.region === r.id && t.label && Number.isFinite(t.labelZoom)).map((t) => t.labelZoom));
  let furthest = fit * LENS_REACH.topics;
  if (layout.tufts.some((t) => t.region === r.id && t.city)) {
    // A region with buildings only; a region of plain topics keeps the camera it always had. `lensFit` is the
    // same whichever way the bed is turned. As the view is now the region often leaves room on screen (a wide
    // screen, a region longer one way than the other): names may take the camera that far.
    const flat = projection({ ...at, zoom: 1, center: [0, 0] }, screen, p);
    const mid = toScreen(flat, r.c[0], -stand * 0.35, r.c[1]);
    let w = 1;
    let h = 1;
    for (const q of r.poly) {
      for (const y of [0, -stand * 0.7]) {
        const s = toScreen(flat, q[0], y, q[1]);
        w = Math.max(w, Math.abs(s[0] - mid[0]));
        h = Math.max(h, Math.abs(s[1] - mid[1]));
      }
    }
    const safe = safeRect(screen);
    furthest = Math.max(fit * LENS_REACH.city, Math.min(safe.w / (2 * w), safe.h / (2 * h)) * 0.94);
  }
  return Math.min(LENS_ZOOM, Math.max(1, Math.min(Math.max(fit, need * 1.002), furthest)));
}
