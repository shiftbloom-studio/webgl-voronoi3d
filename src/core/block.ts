// SPDX-License-Identifier: MIT
//
// Blocks: the buildings of the city level. A block stands on a lot of a quarter's table and is a height
// field like a crown: 0 on the rim of its footprint and nowhere steeper than the crown slope, so the rule
// that keeps crowns from hiding each other holds for buildings too. Walls cannot be vertical, so height
// comes from setbacks (a sloped side, a flat terrace, the next side) and from the pitch of a roof, and the
// forms differ in what a camera sees from above: ridge lines, sawtooth roofs, tiers and a crown.

import { type Facet, type LeafOptions, type LeafSlot, fitSlots, ringFaces, ringSlots } from "./crown.js";
import { type Polygon, type Vec2, clipHalf, polyArea, polyEdges } from "./geometry.js";

/**
 * The forms a building can take:
 * a `house` under a ridge roof, a `row` of such houses side by side, a low `hall` with a flat roof and
 * sawtooth skylights, a `stepped` block of three tiers, and a `tower` of four narrow tiers with a crown.
 */
export type BuildingForm = "house" | "row" | "hall" | "stepped" | "tower";

export const BUILDING_FORMS: readonly BuildingForm[] = ["house", "row", "hall", "stepped", "tower"];

/** The form a building of n nodes gets when its region does not ask for one. */
export function formFor(n: number): BuildingForm {
  return n >= 60 ? "tower" : n >= 30 ? "stepped" : n >= 14 ? "hall" : n >= 6 ? "row" : "house";
}

/** What a face is, for the renderer: it picks the tone, and walls get windows. */
export type FaceLook = "wall" | "roof" | "terrace" | "glass" | "crown";

/** A flat top of a block: the roof of a tower, the floor a skylight stands on. */
export interface BlockCap {
  poly: Polygon;
  /** Height above what the block stands on. */
  h: number;
  look: FaceLook;
  tier: number;
}

/** The footprint of a block: a rectangle on its lot, `a` long along `t` and `b` wide (both half sizes). */
export interface BlockRect {
  c: Vec2;
  t: Vec2;
  a: number;
  b: number;
}

export interface Block {
  form: BuildingForm;
  /** The footprint: a rectangle. */
  P: Polygon;
  rect: BlockRect;
  /** Where the name sits: centre and inradius of the body that carries it. */
  c: Vec2;
  r: number;
  tan: number;
  /** Distance from the rim of the named body at which its roof (the room for the name) starts. */
  d0: number;
  /** The highest point. */
  height: number;
  /** The room for the name: flat, or the upper part of a ridge roof, which then carries no leaves. */
  roof: Polygon;
  /** Height of the roof's edge; the name is drawn at this height. */
  roofHeight: number;
  /** Radius of the disc around `c` that the roof holds. */
  roofRadius: number;
  /** Every sloped or stepped face. `look` and `tier` say what it is; `bare` faces carry no leaves. */
  facets: Facet[];
  /** The flat tops. */
  caps: BlockCap[];
}

export interface BlockOptions {
  /** Sides and terraces together as a share of the inradius, at least and at most; the roof gets the rest. */
  minRing?: number;
  maxRing?: number;
  /** No block is taller than this; whatever would rise past it is flat. */
  maxHeight?: number;
}

/** How long a footprint may be for its width, at least and at most, per form. */
const ASPECT: Record<BuildingForm, [number, number]> = { house: [1.25, 1.7], row: [2, 3.4], hall: [1.7, 2.8], stepped: [1, 1.5], tower: [1, 1.2] };

/**
 * The largest rectangle of a form's proportions on the convex lot, with its long side along the lot's longest
 * side. null when the lot is empty.
 */
export function footprint(lot: Polygon, form: BuildingForm): BlockRect | null {
  const edges = polyEdges(lot);
  if (edges.length < 3) return null;
  const long = edges.reduce((x, y) => (y.len > x.len + 1e-12 ? y : x), edges[0]!);
  const t: Vec2 = [(long.b[0] - long.a[0]) / long.len, (long.b[1] - long.a[1]) / long.len];
  const n: Vec2 = [-t[1], t[0]];
  // Centres to try: the middle of the lot's corners, and two points over the middle of its longest side.
  let lo = Infinity;
  let hi = -Infinity;
  let deep = 0;
  let sx = 0;
  let sy = 0;
  for (const q of lot) {
    const s = q[0] * t[0] + q[1] * t[1];
    lo = Math.min(lo, s);
    hi = Math.max(hi, s);
    deep = Math.max(deep, long.nx * (q[0] - long.a[0]) + long.ny * (q[1] - long.a[1]));
    sx += q[0];
    sy += q[1];
  }
  const along = (lo + hi) / 2 - (long.a[0] * t[0] + long.a[1] * t[1]);
  const centres: Vec2[] = [
    [sx / lot.length, sy / lot.length],
    [long.a[0] + t[0] * along + long.nx * deep * 0.45, long.a[1] + t[1] * along + long.ny * deep * 0.45],
    [long.a[0] + t[0] * along + long.nx * deep * 0.32, long.a[1] + t[1] * along + long.ny * deep * 0.32],
  ];
  const [min, max] = ASPECT[form];
  let best: BlockRect | null = null;
  for (const c of centres) {
    for (const aspect of [min, (min + max) / 2, max]) {
      // Half width b such that all four corners stay inside every side of the lot.
      let b = Infinity;
      for (const e of edges) {
        const d = e.nx * (c[0] - e.a[0]) + e.ny * (c[1] - e.a[1]);
        b = Math.min(b, d / (aspect * Math.abs(e.nx * t[0] + e.ny * t[1]) + Math.abs(e.nx * n[0] + e.ny * n[1])));
      }
      if (b > 0 && (!best || aspect * b * b > best.a * best.b * (1 + 1e-9))) best = { c, t, a: aspect * b, b };
    }
  }
  return best;
}

const rectPoly = (r: BlockRect): Polygon => {
  const n: Vec2 = [-r.t[1], r.t[0]];
  const at = (u: number, v: number): Vec2 => [r.c[0] + r.t[0] * u + n[0] * v, r.c[1] + r.t[1] * u + n[1] * v];
  // Counter-clockwise, starting with a long side: sides 0 and 2 are long, 1 and 3 are the ends.
  return [at(-r.a, -r.b), at(r.a, -r.b), at(r.a, r.b), at(-r.a, r.b)];
};

/** The rectangle moved inward by `i` on its sides, in the order of `rectPoly` (long, end, long, end). */
function insetRect(r: BlockRect, i: [number, number, number, number]): BlockRect | null {
  const n: Vec2 = [-r.t[1], r.t[0]];
  const a = r.a - (i[1] + i[3]) / 2;
  const b = r.b - (i[0] + i[2]) / 2;
  if (a <= 1e-9 || b <= 1e-9) return null;
  const du = (i[3] - i[1]) / 2;
  const dv = (i[0] - i[2]) / 2;
  return { c: [r.c[0] + r.t[0] * du + n[0] * dv, r.c[1] + r.t[1] * du + n[1] * dv], t: r.t, a, b };
}

/**
 * A layer of a body, from its rim inward:
 * `rise` climbs from every side (each with its own share of the crown slope) by `by`, or to the ridge;
 * `flat` is a terrace of a width; `drop` goes down again toward the middle (the inside of a parapet).
 */
type Layer =
  | { kind: "rise"; by: number; slopes?: [number, number, number, number]; look: FaceLook; tier?: number; bare?: boolean }
  | { kind: "flat"; width: number; look: FaceLook; tier?: number; bare?: boolean }
  | { kind: "drop"; width: number; look: FaceLook; tier?: number };

interface Built {
  /** What is left in the middle after the layers, and the height there. */
  rect: BlockRect | null;
  h: number;
}

/** Stacks layers on a rectangle that stands at height `z`; faces go to `facets`. */
function build(rect: BlockRect, z: number, layers: Layer[], tan: number, maxHeight: number, part: number, facets: Facet[]): Built {
  let cur: BlockRect | null = rect;
  let h = z;
  layers.forEach((layer, ring) => {
    if (!cur) return;
    const Q = rectPoly(cur);
    const push = (e: ReturnType<typeof polyEdges>[number], poly: Polygon, slope: number, width: number, look: FaceLook, bare: boolean | undefined) =>
      facets.push({ ...e, tx: (e.b[0] - e.a[0]) / e.len, ty: (e.b[1] - e.a[1]) / e.len, slope, poly, index: facets.length, base: h, width, part, ring, look, tier: layer.tier ?? 0, ...(bare ? { bare } : {}) });
    if (layer.kind === "rise") {
      // Never past the cap on a block's height: what would rise further is flat.
      const by = Math.min(layer.by, Math.max(0, maxHeight - h));
      if (by <= 1e-9) return;
      const edges = polyEdges(Q);
      const s = edges.map((_, i) => tan * (layer.slopes?.[i] ?? 1));
      const off = edges.map((e) => e.nx * e.a[0] + e.ny * e.a[1]);
      edges.forEach((e, i) => {
        // The face of side i: where its plane is the lowest of all, and below the top of this layer.
        let F: Polygon = Number.isFinite(by) ? clipHalf(Q, e.nx, e.ny, off[i]! + by / s[i]!) : Q;
        for (let k = 0; k < edges.length && F.length; k++) {
          if (k === i) continue;
          const o = edges[k]!;
          F = clipHalf(F, s[i]! * e.nx - s[k]! * o.nx, s[i]! * e.ny - s[k]! * o.ny, s[i]! * off[i]! - s[k]! * off[k]!);
        }
        if (!F.length || Math.abs(polyArea(F)) < 1e-9) return;
        const reach = Math.max(...F.map((q) => e.nx * q[0] + e.ny * q[1] - off[i]!));
        push(e, F, s[i]!, reach, layer.look, layer.bare);
      });
      // Where the planes of opposite sides meet: the ridge, if the layer gets that far.
      const ridge = Math.min(cur.b * 2 * ((s[0]! * s[2]!) / (s[0]! + s[2]!)), cur.a * 2 * ((s[1]! * s[3]!) / (s[1]! + s[3]!)));
      const next = Number.isFinite(by) && by < ridge - 1e-9 ? insetRect(cur, [by / s[0]!, by / s[1]!, by / s[2]!, by / s[3]!]) : null;
      h += next ? by : Math.min(by, ridge);
      cur = next;
      return;
    }
    const width = Math.min(layer.width, cur.b, cur.a);
    if (width <= 1e-9) return;
    const slope = layer.kind === "drop" ? -tan : 0;
    for (const { edge, poly } of ringFaces(Q, width)) push(edge, poly, slope, width, layer.look, layer.kind === "drop" ? true : layer.bare);
    h += slope * width;
    cur = insetRect(cur, [width, width, width, width]);
  });
  return { rect: cur, h };
}

/** How steep the two pitched faces of a ridge roof are, as a share of the crown slope. The gable ends take all of it. */
const PITCH = 0.62;

/**
 * A house: walls, then a ridge roof: two pitched faces along the longer side that meet in a ridge, and a steeper
 * gable end on either short side. The first two layers carry leaves and end `d0` inside the pitched sides; the
 * upper roof, when the house carries the name, is the room for it and stays bare.
 */
function houseLayers(house: BlockRect, d0: number, tan: number, tier: number, named: boolean): { lower: Layer[]; upper: Layer } {
  const slopes: [number, number, number, number] = house.a >= house.b ? [PITCH, 1, PITCH, 1] : [1, PITCH, 1, PITCH];
  return {
    lower: [
      { kind: "rise", by: tan * d0 * 0.4, look: "wall", tier },
      { kind: "rise", by: tan * PITCH * d0 * 0.6, slopes, look: "roof", tier },
    ],
    upper: { kind: "rise", by: Infinity, slopes, look: "roof", tier, ...(named ? { bare: true } : {}) },
  };
}

/** Tiers with terraces between them: `n` sides, each terrace `terrace` times as wide as a side, within `d0` of the rim. */
function tierLayers(n: number, terrace: number, d0: number, tan: number): Layer[] {
  const side = d0 / (n + (n - 1) * terrace);
  const out: Layer[] = [];
  for (let k = 0; k < n; k++) {
    out.push({ kind: "rise", by: tan * side, look: "wall", tier: k });
    if (k < n - 1) out.push({ kind: "flat", width: side * terrace, look: "terrace", tier: k });
  }
  return out;
}

/**
 * A block of the given form on a rectangular footprint. Every face is at most as steep as the crown slope,
 * terraces are flat, and the roof (the room for the name) holds a disc of `roofRadius` around `c`.
 */
export function block(rect: BlockRect, slopeRad: number, roofRadius: number, form: BuildingForm, { minRing = 0.5, maxRing = 0.84, maxHeight = Infinity }: BlockOptions = {}): Block {
  const tan = Math.tan(slopeRad);
  const facets: Facet[] = [];
  const caps: BlockCap[] = [];
  // A house holds few leaves and its name has only the top of the roof: its walls and eaves may be narrower.
  const least = form === "house" || form === "row" ? minRing * 0.7 : minRing;
  const ring = (r: number) => Math.min(maxRing * r, Math.max(least * r, r - roofRadius));
  const done = (c: Vec2, r: number, d0: number, roof: BlockRect | null, roofHeight: number): Block => ({
    form,
    P: rectPoly(rect),
    rect,
    c,
    r,
    tan,
    d0,
    height: Math.max(0, ...caps.map((x) => x.h), ...facets.map((f) => (f.base ?? 0) + Math.max(0, f.slope) * (f.width ?? 0))),
    roof: roof ? rectPoly(roof) : [],
    roofHeight,
    roofRadius: roof ? Math.min(roof.a, roof.b) : 0,
    facets,
    caps,
  });
  const cap = (b: Built, look: FaceLook, tier: number) => {
    if (b.rect) caps.push({ poly: rectPoly(b.rect), h: b.h, look, tier });
  };

  if (form === "house" || form === "row") {
    // A row is the footprint cut across into houses, each under its own ridge; the middle one carries the name.
    const n = form === "row" ? Math.min(4, Math.max(2, Math.round((rect.a / rect.b) * 0.9))) : 1;
    const named = Math.floor(n / 2);
    const half = rect.a / n;
    const houses = Array.from({ length: n }, (_, k): BlockRect => {
      const u = -rect.a + half * (2 * k + 1);
      return { c: [rect.c[0] + rect.t[0] * u, rect.c[1] + rect.t[1] * u], t: rect.t, a: half, b: rect.b };
    });
    let eaves: Built = { rect: null, h: 0 };
    let d0 = 0;
    houses.forEach((house, k) => {
      const d = ring(Math.min(house.a, house.b));
      const layers = houseLayers(house, d, tan, k, k === named);
      const lower = build(house, 0, layers.lower, tan, maxHeight, k, facets);
      if (k === named) [eaves, d0] = [lower, d];
      // The ridge; under the cap on a block's height the roof ends flat instead.
      if (lower.rect) cap(build(lower.rect, lower.h, [layers.upper], tan, maxHeight, k, facets), "roof", k);
    });
    const house = houses[named]!;
    // The room for the name: what the upper roof covers.
    return done(house.c, Math.min(house.a, house.b), d0, eaves.rect, eaves.h);
  }

  const r = rect.b;
  const d0 = ring(r);
  if (form === "hall") {
    // Low and long: a short wall, a wide terrace for the leaves, a flat roof. Where the roof is longer than the
    // name needs, sawtooth skylights stand on it: a gentle face, then a steep glazed one.
    const walls = build(rect, 0, [{ kind: "rise", by: tan * d0 * 0.3, look: "wall" }, { kind: "flat", width: d0 * 0.7, look: "terrace" }], tan, maxHeight, 0, facets);
    cap(walls, "roof", 0);
    const flat = walls.rect;
    if (!flat) return done(rect.c, r, d0, null, walls.h);
    const plate: BlockRect = { c: flat.c, t: flat.t, a: Math.min(flat.a, flat.b), b: flat.b };
    const room = flat.a - plate.a;
    const bay = flat.b * 0.9;
    const bays = Math.min(3, Math.floor(room / bay));
    let part = 1;
    for (const side of [-1, 1]) {
      for (let k = 0; k < bays; k++) {
        const u = side * (plate.a + (room - bays * bay) / 2 + bay * (k + 0.5));
        const light: BlockRect = { c: [flat.c[0] + flat.t[0] * u, flat.c[1] + flat.t[1] * u], t: flat.t, a: bay * 0.46, b: flat.b * 0.82 };
        // Sides in the order long, end, long, end: the ends face along the hall. One is gentle, the other steep and glazed.
        cap(build(light, walls.h, [{ kind: "rise", by: Infinity, slopes: [1, 1, 1, 0.38], look: "glass", bare: true }], tan, maxHeight, part++, facets), "glass", 0);
      }
    }
    return done(flat.c, r, d0, plate, walls.h);
  }

  if (form === "stepped") {
    const tiers = build(rect, 0, tierLayers(3, 1, d0, tan), tan, maxHeight, 0, facets);
    cap(tiers, "roof", 3);
    return done(rect.c, r, d0, tiers.rect, tiers.h);
  }

  // A tower: four narrow tiers, then a crown: a low parapet around the roof.
  const unit = d0 / (4 + 3 * 0.35 + 1.1);
  const tiers = build(
    rect,
    0,
    [
      ...tierLayers(4, 0.35, unit * (4 + 3 * 0.35), tan),
      { kind: "flat", width: unit * 0.3, look: "terrace", tier: 3, bare: true },
      { kind: "rise", by: tan * unit * 0.3, look: "crown", tier: 4, bare: true },
      { kind: "flat", width: unit * 0.2, look: "crown", tier: 4, bare: true },
      { kind: "drop", width: unit * 0.3, look: "crown", tier: 4 },
    ],
    tan,
    maxHeight,
    0,
    facets,
  );
  cap(tiers, "roof", 4);
  return done(rect.c, r, d0, tiers.rect, tiers.h);
}

const inside = (P: Polygon, p: Vec2): boolean => {
  for (let i = 0, n = P.length; i < n; i++) {
    const a = P[i]!;
    const b = P[(i + 1) % n]!;
    if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < -1e-9) return false;
  }
  return P.length >= 3;
};

/** Height of the block's surface above what it stands on at the plan point p (0 outside its footprint). */
export function blockHeight(b: Block, p: Vec2): number {
  // Faces first, the later ones (skylights on a roof) before the earlier ones they stand on; then the flat tops.
  for (let i = b.facets.length - 1; i >= 0; i--) if (inside(b.facets[i]!.poly, p)) return facetHeight(b.facets[i]!, p);
  for (let i = b.caps.length - 1; i >= 0; i--) if (inside(b.caps[i]!.poly, p)) return b.caps[i]!.h;
  return 0;
}

/** Height of a point on one face of a block or a crown, measured from what the block or crown stands on. */
export function facetHeight(f: Facet, p: Vec2, width: number = f.width ?? Infinity): number {
  return (f.base ?? 0) + f.slope * Math.max(0, Math.min(width, f.nx * (p[0] - f.a[0]) + f.ny * (p[1] - f.a[1])));
}

export interface BlockSlot extends LeafSlot {
  /** Height of the face the slot is on, at its outer edge. */
  base: number;
}

/**
 * Slots for leaves on the walls, terraces and roof faces of a block, sorted from the top down. As on a crown, a
 * slot is kept only when the whole leaf lies inside one face, so leaves never overlap and never leave their block.
 */
export function blockSlots(b: Block, pitch: number, opts: LeafOptions = {}): BlockSlot[] {
  const slots: BlockSlot[] = [];
  for (const f of b.facets) {
    if (f.bare) continue;
    for (const s of ringSlots([f], f.width ?? 0, pitch, opts)) slots.push({ ...s, base: f.base ?? 0 });
  }
  slots.sort((x, y) => y.base - x.base || x.row - y.row || x.facet - y.facet);
  return slots;
}

/** The largest pitch at which the block still has room for n leaves. */
export function fitBlock(b: Block, n: number, opts?: LeafOptions): { pitch: number; slots: BlockSlot[] } {
  const area = b.facets.reduce((s, f) => s + (f.bare ? 0 : Math.abs(polyArea(f.poly))), 0);
  return fitSlots((pitch) => blockSlots(b, pitch, opts), n, area, Math.max(b.rect.a, b.rect.b), opts);
}
