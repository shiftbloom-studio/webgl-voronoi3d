// SPDX-License-Identifier: MIT
//
// Blocks: the buildings of the city level. A block stands on a plot of a quarter's table and is a height
// field like a crown: 0 on the rim of its plot and nowhere steeper than the crown slope, so the rule that
// keeps crowns from hiding each other holds for buildings too. Walls cannot be vertical, so height comes
// from setbacks (a sloped side, a flat terrace, the next side) and from the pitch of a roof.

import { type Facet, type LeafOptions, type LeafSlot, fitSlots, ringFaces, ringSlots } from "./crown.js";
import { type Polygon, type Vec2, clipHalf, incircle, insetOf, insetPoly, polyArea, polyEdges } from "./geometry.js";

/**
 * The forms a building can take:
 * a `house` with a pitched roof, a `row` of houses side by side, a low and broad `hall` with one wide terrace,
 * a `stepped` block of three setbacks, and a `tower` of five narrow ones.
 */
export type BuildingForm = "house" | "row" | "hall" | "stepped" | "tower";

export const BUILDING_FORMS: readonly BuildingForm[] = ["house", "row", "hall", "stepped", "tower"];

/** The form a building of n nodes gets when its region does not ask for one. */
export function formFor(n: number): BuildingForm {
  return n >= 60 ? "tower" : n >= 30 ? "stepped" : n >= 14 ? "hall" : n >= 6 ? "row" : "house";
}

/** One band of a block between two distances from the rim: a sloped side or roof face (`slope` > 0), or a flat terrace. */
export interface BlockRing {
  from: number;
  to: number;
  /** Height at `from`. */
  base: number;
  /** Rise per plan unit toward the middle: tan of the crown slope, or 0. */
  slope: number;
  /** Kept free of leaves: the part of a pitched roof the name sits on. */
  bare?: boolean;
}

/** One body of a block. Most forms have one; a row of houses has one per house. */
export interface BlockPart {
  P: Polygon;
  /** From the rim inward. Past the last ring the part is flat at `top`. */
  rings: BlockRing[];
  /** What is left inside the last ring: the flat top ([] when the rings reach the middle). */
  cap: Polygon;
  top: number;
}

export interface Block {
  form: BuildingForm;
  /** The footprint. */
  P: Polygon;
  /** Where the name sits: centre and inradius of the body that carries it. */
  c: Vec2;
  r: number;
  tan: number;
  parts: BlockPart[];
  /** Distance from the rim of the named body at which its roof (the room for the name) starts. */
  d0: number;
  /** The highest point. */
  height: number;
  /** The room for the name: flat, or the upper part of a pitched roof, which then carries no leaves. */
  roof: Polygon;
  /** Height of the roof's edge; the name is drawn at this height. */
  roofHeight: number;
  /** Radius of the disc around `c` that the roof holds (r - d0). */
  roofRadius: number;
  /** Every face of every body. `part` and `ring` say where a face belongs. */
  facets: Facet[];
}

export interface BlockOptions {
  /** Sides and terraces together as a share of the inradius, at least and at most; the roof gets the rest. */
  minRing?: number;
  maxRing?: number;
  /** No block is taller than this; whatever would rise past it is flat. */
  maxHeight?: number;
}

/** A stretch of a profile from the rim inward: [width, sloped?, bare?]. */
type Segment = [number, boolean, boolean?];

/** Sides and terraces of each form within `d0` of the rim; a pitched roof goes on to the ridge at `r`. */
function profile(form: BuildingForm, d0: number, r: number): Segment[] {
  const steps = (n: number, terrace: number): Segment[] => {
    const side = d0 / (n + (n - 1) * terrace);
    const out: Segment[] = [];
    for (let k = 0; k < n; k++) {
      out.push([side, true]);
      if (k < n - 1) out.push([side * terrace, false]);
    }
    return out;
  };
  switch (form) {
    case "tower":
      return steps(5, 0.3);
    case "stepped":
      return steps(3, 1);
    case "hall":
      return [
        [d0 * 0.24, true],
        [d0 * 0.52, false],
        [d0 * 0.24, true],
      ];
    default:
      // A pitched roof: one face from the rim to the ridge. Its upper part is the room for the name.
      return [
        [d0, true],
        [Math.max(0, r - d0), true, true],
      ];
  }
}

function part(P: Polygon, segments: Segment[], tan: number, maxHeight: number): BlockPart {
  const rings: BlockRing[] = [];
  let at = 0;
  let h = 0;
  for (const [width, sloped, bare] of segments) {
    if (width <= 1e-9) continue;
    // A side that would rise past the cap rises up to it and is flat from there.
    const rise = sloped ? Math.min(width, Math.max(0, (maxHeight - h) / tan)) : 0;
    if (rise > 1e-9) {
      rings.push({ from: at, to: at + rise, base: h, slope: tan, ...(bare ? { bare } : {}) });
      h += tan * rise;
    }
    if (width - rise > 1e-9) rings.push({ from: at + rise, to: at + width, base: h, slope: 0, ...(bare ? { bare } : {}) });
    at += width;
  }
  const cap = insetPoly(P, at);
  return { P, rings, cap: cap.length >= 3 && Math.abs(polyArea(cap)) > 1e-9 ? cap : [], top: h };
}

/** The houses of a row: the plot cut across its longest side into two to four strips. [] when the plot cannot be cut. */
function strips(P: Polygon): Polygon[] {
  const edges = polyEdges(P);
  if (!edges.length) return [];
  const long = edges.reduce((a, b) => (b.len > a.len ? b : a));
  const tx = (long.b[0] - long.a[0]) / long.len;
  const ty = (long.b[1] - long.a[1]) / long.len;
  let lo = Infinity;
  let hi = -Infinity;
  let deep = 0;
  for (const q of P) {
    const s = q[0] * tx + q[1] * ty;
    lo = Math.min(lo, s);
    hi = Math.max(hi, s);
    deep = Math.max(deep, long.nx * (q[0] - long.a[0]) + long.ny * (q[1] - long.a[1]));
  }
  const n = Math.min(4, Math.max(2, Math.round(((hi - lo) / Math.max(deep, 1e-9)) * 1.6)));
  const out: Polygon[] = [];
  for (let k = 0; k < n; k++) {
    const a = lo + ((hi - lo) * k) / n;
    const b = lo + ((hi - lo) * (k + 1)) / n;
    const strip = clipHalf(clipHalf(P, tx, ty, b), -tx, -ty, -a);
    if (strip.length >= 3 && Math.abs(polyArea(strip)) > 1e-9) out.push(strip);
  }
  return out.length >= 2 ? out : [];
}

/**
 * A block of the given form over the convex plot P. Every sloped face has exactly the crown slope, terraces are
 * flat, and the roof (the room for the name) is the plot of the named body moved inward, so it holds a disc of
 * `roofRadius` around that body's incircle centre.
 */
export function block(P: Polygon, slopeRad: number, roofRadius: number, form: BuildingForm, { minRing = 0.5, maxRing = 0.84, maxHeight = Infinity }: BlockOptions = {}): Block {
  const tan = Math.tan(slopeRad);
  // A row is cut into houses; the widest one carries the name. Anything else is one body.
  const cut = form === "row" ? strips(P) : [];
  const circles = cut.map((s) => incircle(s));
  const named = circles.reduce((best, x, i) => (x.r > circles[best]!.r ? i : best), 0);
  const { c, r } = cut.length ? circles[named]! : incircle(P);
  const d0 = Math.min(maxRing * r, Math.max(minRing * r, r - roofRadius));
  // A plot that cannot be cut into a row carries one house.
  const built: BuildingForm = form === "row" && !cut.length ? "house" : form;
  const parts: BlockPart[] = cut.length ? cut.map((s, i) => part(s, i === named ? profile("house", d0, r) : [[circles[i]!.r, true]], tan, maxHeight)) : [part(P, profile(built, d0, r), tan, maxHeight)];
  const main = parts[cut.length ? named : 0]!;

  const facets: Facet[] = [];
  parts.forEach((pt, i) => {
    pt.rings.forEach((ring, k) => {
      // Insetting a convex polygon twice is insetting it once by the sum, so every ring is cut from the body itself.
      const outer = ring.from > 0 ? insetPoly(pt.P, ring.from) : pt.P;
      if (outer.length < 3) return;
      for (const { edge: e, poly } of ringFaces(outer, ring.to - ring.from))
        facets.push({ ...e, tx: (e.b[0] - e.a[0]) / e.len, ty: (e.b[1] - e.a[1]) / e.len, slope: ring.slope, poly, index: facets.length, base: ring.base, width: ring.to - ring.from, part: i, ring: k });
    });
  });
  return {
    form: built,
    P,
    c,
    r,
    tan,
    parts,
    d0,
    height: Math.max(...parts.map((pt) => pt.top)),
    roof: insetPoly(main.P, d0),
    roofHeight: profileHeight(main, d0),
    roofRadius: r - d0,
    facets,
  };
}

function profileHeight(pt: BlockPart, d: number): number {
  if (d <= 0) return 0;
  for (const ring of pt.rings) if (d < ring.to) return ring.base + ring.slope * (d - ring.from);
  return pt.top;
}

/** Height of the block's surface above its plot at the plan point p (0 outside). */
export function blockHeight(b: Block, p: Vec2): number {
  for (const pt of b.parts) {
    const d = insetOf(pt.P, p);
    if (d > 0) return profileHeight(pt, d);
  }
  return 0;
}

/** Height of a point on one face of a block or a crown, measured from what the block or crown stands on. */
export function facetHeight(f: Facet, p: Vec2, width: number = f.width ?? Infinity): number {
  return (f.base ?? 0) + f.slope * Math.max(0, Math.min(width, f.nx * (p[0] - f.a[0]) + f.ny * (p[1] - f.a[1])));
}

export interface BlockSlot extends LeafSlot {
  /** Height of the ring the slot is on, at its outer edge. */
  base: number;
}

/**
 * Slots for leaves on the sides, terraces and roof faces of a block, sorted from the top down. As on a crown, a
 * slot is kept only when the whole leaf lies inside one face, so leaves never overlap and never leave their block.
 */
export function blockSlots(b: Block, pitch: number, opts: LeafOptions = {}): BlockSlot[] {
  const slots: BlockSlot[] = [];
  b.parts.forEach((pt, i) => {
    pt.rings.forEach((ring, k) => {
      if (ring.bare) return;
      for (const s of ringSlots(
        b.facets.filter((f) => f.part === i && f.ring === k),
        ring.to - ring.from,
        pitch,
        opts,
      ))
        slots.push({ ...s, base: ring.base });
    });
  });
  slots.sort((x, y) => y.base - x.base || x.row - y.row || x.facet - y.facet);
  return slots;
}

/** The largest pitch at which the block still has room for n leaves. */
export function fitBlock(b: Block, n: number, opts?: LeafOptions): { pitch: number; slots: BlockSlot[] } {
  const area = Math.abs(polyArea(b.P)) - (b.roof.length ? Math.abs(polyArea(b.roof)) : 0);
  return fitSlots((pitch) => blockSlots(b, pitch, opts), n, area, b.r, opts);
}
