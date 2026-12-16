// SPDX-License-Identifier: MIT
//
// Checks every guarantee of a layout over a sweep of permitted camera views. Ships in the package so
// consumers can assert it in their own tests: an empty list means nothing can hide anything else.

import { DEG, type Basis, dropToPlane, fitZoom, project, viewBasis } from "./camera.js";
import { type Block, blockHeight, facetHeight } from "./block.js";
import { type Facet, crownHeight } from "./crown.js";
import { type Polygon, type Vec2, contains, insetOf, intersectionArea, polyArea } from "./geometry.js";
import type { CanopyFrame } from "./morph.js";
import type { CanopyLayout, HeartLayout, LeafLayout, Params, TuftLayout, Viewport } from "./types.js";

export type ViolationKind =
  | "cellOverlap"
  | "crownEscapes"
  | "leafEscapes"
  | "leafOverlap"
  | "labelEscapes"
  | "labelOverlap"
  | "topicLabelEscapes"
  | "droppedLeaves"
  /** A plot reaches past its quarter's table, or a block past its plot. */
  | "plotEscapes"
  /** Two blocks (or a block and the plaza) of one quarter share ground. */
  | "blockOverlap"
  /** A block is seen outside its own footprint at a permitted view. */
  | "blockEscapes"
  /** A face of a block is steeper than the crown slope. */
  | "blockTooSteep"
  /** A building's name does not fit on its roof at its label zoom. */
  | "buildingLabelEscapes";

export interface Violation {
  kind: ViolationKind;
  id: string;
  view?: CheckView;
}

export interface CheckView {
  azimuth: number;
  tilt: number;
}

/** 12 azimuths x tilts {0, 20, 35, 45, maxTilt}. */
export function defaultViews(maxTilt: number): CheckView[] {
  const views: CheckView[] = [];
  for (let ai = 0; ai < 12; ai++) {
    for (const t of [0, 20 * DEG, 35 * DEG, 45 * DEG, maxTilt]) if (t <= maxTilt) views.push({ azimuth: (ai / 12) * Math.PI * 2 + 0.13, tilt: t });
  }
  return views;
}

/** Title scale used by the renderer: it grows with its heart, from 1 to 1.7. */
export function titleScale(heartR: number, zoomPx: number, w: number, h: number, tilt: number): number {
  return Math.min(1.7, Math.max(1, (heartR * zoomPx * 0.97) / Math.hypot(w / 2, h / (2 * Math.cos(tilt)))));
}

/**
 * 14 points on the rim of a leaf ellipse, lying on its facet, in world coordinates (x, height, z).
 * `on` is what carries the leaf: its tuft, or its building when `lf.building` is set.
 */
export function leafRing(on: { crown: { facets: Facet[] } } | { block: { facets: Facet[] } }, lf: LeafLayout, n = 14): [number, number, number][] {
  const f = ("block" in on ? on.block : on.crown).facets[lf.facet]!;
  const tx = (f.b[0] - f.a[0]) / f.len;
  const ty = (f.b[1] - f.a[1]) / f.len;
  return Array.from({ length: n }, (_, k) => {
    const an = (k / n) * Math.PI * 2;
    const u = (Math.cos(an) * lf.a) / 2;
    const v = (Math.sin(an) * lf.b) / 2;
    return [lf.p[0] + f.nx * u + tx * v, lf.y + f.slope * u, lf.p[1] + f.ny * u + ty * v];
  });
}

const ccw = (P: Polygon): Polygon => (polyArea(P) < 0 ? [...P].reverse() : P);
const corners = (c: Vec2, w: number, h: number): Vec2[] => [
  [c[0] - w / 2, c[1] - h / 2],
  [c[0] + w / 2, c[1] - h / 2],
  [c[0] + w / 2, c[1] + h / 2],
  [c[0] - w / 2, c[1] + h / 2],
];

/** `expectedNodes` defaults to every node the layout was given a region for, so a dropped leaf is always reported. */
export function checkGuarantees(layout: CanopyLayout, views: CheckView[] = defaultViews(layout.params.maxTilt), expectedNodes: number = Object.keys(layout.nodeRegion).length): Violation[] {
  const out: Violation[] = [];
  const { tufts, regions, params: p } = layout;

  cellChecks(tufts, regions, out);
  cityChecks(tufts, layout.buildings, p, out);
  const placed = tufts.reduce((s, t) => s + t.leaves.length, 0) + layout.buildings.reduce((s, b) => s + b.leaves.length, 0);
  if (placed < expectedNodes) out.push({ kind: "droppedLeaves", id: String(expectedNodes - placed) });

  for (const view of views) {
    const basis = viewBasis(view.azimuth, view.tilt);
    const zoom = fitZoom(layout.viewport, view.tilt, p);
    checkView(layout, basis, zoom, view, out);
  }
  return out;
}

interface CellLike {
  id: string;
  poly: Polygon;
}
interface TuftLike extends CellLike {
  crown: TuftLayout["crown"];
  city?: { plaza: { poly: Polygon } };
}
interface BlockLike extends CellLike {
  tuft: string;
  plot: Polygon;
  lot: Polygon;
  base: number;
  block: Block;
}

/**
 * The city on the tables, whatever the view: plots inside their quarter's table, blocks inside their plot and
 * apart from each other and from the plaza, standing on the table, and no face steeper than the crown slope.
 */
function cityChecks(tufts: readonly TuftLike[], buildings: readonly BlockLike[], p: Params, out: Violation[]) {
  if (!buildings.length) return;
  const tan = Math.tan(p.slope);
  const byTuft = new Map<string, BlockLike[]>();
  for (const b of buildings) (byTuft.get(b.tuft) ?? byTuft.set(b.tuft, []).get(b.tuft)!).push(b);
  const tuftById = new Map(tufts.map((t) => [t.id, t]));
  for (const [id, list] of byTuft) {
    const t = tuftById.get(id);
    for (const b of list) {
      const onTable = t && Math.abs(b.base - t.crown.height) < 1e-9 && b.plot.every((q) => contains(t.crown.table, q, 1e-6));
      if (!onTable || b.lot.some((q) => !contains(b.plot, q, 1e-6)) || b.poly.some((q) => !contains(b.lot, q, 1e-6))) out.push({ kind: "plotEscapes", id: b.id });
      const bl = b.block;
      // Each face is a plane and the distance to the rim of a convex footprint is concave, so a face that is
      // low enough at its corners is low enough everywhere: no point is higher than the slope allows.
      const steep =
        bl.facets.some((f) => Math.abs(f.slope) > tan + 1e-9 || f.poly.some((q) => facetHeight(f, q) > tan * Math.max(0, insetOf(b.poly, q)) + 1e-7)) ||
        bl.caps.some((cap) => cap.poly.some((q) => cap.h > tan * Math.max(0, insetOf(b.poly, q)) + 1e-7));
      if (steep) out.push({ kind: "blockTooSteep", id: b.id });
    }
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) if (intersectionArea(list[i]!.lot, list[j]!.lot) > 1e-7) out.push({ kind: "blockOverlap", id: `${list[i]!.id}|${list[j]!.id}` });
      const plaza = t?.city?.plaza.poly;
      if (plaza && plaza.length >= 3 && intersectionArea(list[i]!.lot, plaza) > 1e-7) out.push({ kind: "blockOverlap", id: `${list[i]!.id}|${id}` });
    }
  }
}

/** Blocks stay over their own footprint: seen from any permitted view, no point of a block lies outside it. */
function blockChecks(buildings: readonly BlockLike[], basis: Basis, view: CheckView, out: Violation[]) {
  for (const b of buildings) {
    const bl = b.block;
    let escaped = false;
    for (const v of bl.roof) if (!contains(b.poly, dropToPlane(basis, v[0], bl.roofHeight, v[1]), 1e-6)) escaped = true;
    // The flat tops, and the upper end of every face (a ridge, the edge of a terrace).
    for (const cap of bl.caps) for (const v of cap.poly) if (!contains(b.poly, dropToPlane(basis, v[0], cap.h, v[1]), 1e-6)) escaped = true;
    for (const f of bl.facets) {
      if (escaped) break;
      let hi = f.poly[0]!;
      for (const q of f.poly) if (facetHeight(f, q) > facetHeight(f, hi)) hi = q;
      if (!contains(b.poly, dropToPlane(basis, hi[0], facetHeight(f, hi), hi[1]), 1e-6)) escaped = true;
    }
    for (let k = 0; k < 12 && !escaped; k++) {
      const a = (k / 12) * Math.PI * 2;
      const rr = bl.r * (0.1 + (0.85 * ((k * 7) % 10)) / 10);
      const q: Vec2 = [bl.c[0] + Math.cos(a) * rr, bl.c[1] + Math.sin(a) * rr];
      if (insetOf(b.poly, q) < 0) continue;
      if (!contains(b.poly, dropToPlane(basis, q[0], blockHeight(bl, q), q[1]), 1e-6)) escaped = true;
    }
    if (escaped) out.push({ kind: "blockEscapes", id: b.id, view });
  }
}
interface RegionLike extends CellLike {
  heart: HeartLayout;
  titleSize: { width: number; height: number };
  /** Only on a frame: the title is not drawn there. */
  untitled?: true;
}

function cellChecks(tufts: readonly CellLike[], regions: readonly CellLike[], out: Violation[]) {
  for (const list of [tufts, regions]) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) if (intersectionArea(list[i]!.poly, list[j]!.poly) > 1e-7) out.push({ kind: "cellOverlap", id: `${list[i]!.id}|${list[j]!.id}` });
    }
  }
}

/**
 * The guarantees that hold on every frame of a morph: cells are disjoint, crowns stay over their cell,
 * buildings stay on their plot, titles sit inside their heart and apart (a region whose heart is too small for
 * its title on a frame is marked `untitled` there and draws none). Leaves are not part of a frame.
 */
export function checkFrame(frame: CanopyFrame, layout: { params: Params; viewport: Viewport }, views: CheckView[] = defaultViews(layout.params.maxTilt)): Violation[] {
  const out: Violation[] = [];
  cellChecks(frame.tufts, frame.regions, out);
  cityChecks(frame.tufts, frame.buildings, layout.params, out);
  for (const view of views) {
    const basis = viewBasis(view.azimuth, view.tilt);
    const zoom = fitZoom(layout.viewport, view.tilt, layout.params);
    crownChecks(frame.tufts, basis, view, out);
    blockChecks(frame.buildings, basis, view, out);
    titleChecks(frame.regions, basis, zoom, view, out);
  }
  return out;
}

const pxOf =
  (basis: Basis, zoom: number) =>
  (x: number, y: number, z: number): Vec2 => {
    const s = project(basis, x, y, z);
    return [s[0] * zoom, s[1] * zoom];
  };

function checkView(layout: CanopyLayout, basis: Basis, zoom: number, view: CheckView, out: Violation[]) {
  const px = pxOf(basis, zoom);
  crownChecks(layout.tufts, basis, view, out);
  blockChecks(layout.buildings, basis, view, out);
  leafChecks(layout, basis, zoom, px, view, out);
  titleChecks(layout.regions, basis, zoom, view, out);
  topicChecks(layout, basis, zoom, view, out);
  if (layout.buildings.length) nameChecks(layout, basis, zoom, view, out);
}

function crownChecks(tufts: readonly TuftLike[], basis: Basis, view: CheckView, out: Violation[]) {
  // Crowns stay over their own cell.
  for (const t of tufts) {
    const cr = t.crown;
    let escaped = false;
    for (const v of cr.table) if (!contains(t.poly, dropToPlane(basis, v[0], cr.height, v[1]), 1e-6)) escaped = true;
    for (let k = 0; k < 24 && !escaped; k++) {
      const a = (k / 24) * Math.PI * 2;
      const rr = cr.r * (0.2 + (0.75 * ((k * 7) % 10)) / 10);
      const q: Vec2 = [cr.c[0] + Math.cos(a) * rr, cr.c[1] + Math.sin(a) * rr];
      if (insetOf(t.poly, q) < 0) continue;
      if (!contains(t.poly, dropToPlane(basis, q[0], crownHeight(cr, q), q[1]), 1e-6)) escaped = true;
    }
    if (escaped) out.push({ kind: "crownEscapes", id: t.id, view });
  }
}

function leafChecks(layout: CanopyLayout, basis: Basis, zoom: number, px: (x: number, y: number, z: number) => Vec2, view: CheckView, out: Violation[]) {
  // Leaves: inside their own cell on screen, never on top of each other.
  const shapes: { scr: Polygon; c: Vec2; id: string; box: [number, number, number, number] }[] = [];
  const boxOf = (P: Polygon): [number, number, number, number] => {
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const q of P) {
      box[0] = Math.min(box[0], q[0]);
      box[1] = Math.min(box[1], q[1]);
      box[2] = Math.max(box[2], q[0]);
      box[3] = Math.max(box[3], q[1]);
    }
    return box;
  };
  const add = (scr: Polygon, c: Vec2, id: string) => shapes.push({ scr, c, id, box: boxOf(scr) });
  let maxLeaf = 0;
  for (const t of layout.tufts) {
    for (const lf of t.leaves) {
      const ring = leafRing(t, lf);
      if (ring.some((q) => !contains(t.poly, dropToPlane(basis, q[0], q[1], q[2]), 1e-6))) out.push({ kind: "leafEscapes", id: lf.node, view });
      add(ccw(ring.map((q) => px(q[0], q[1], q[2]))), px(lf.p[0], lf.y, lf.p[1]), lf.node);
      maxLeaf = Math.max(maxLeaf, lf.a, lf.b);
    }
  }
  // Leaves on buildings: inside their block's footprint, seen from the table it stands on.
  for (const b of layout.buildings) {
    for (const lf of b.leaves) {
      const ring = leafRing(b, lf);
      if (ring.some((q) => !contains(b.poly, dropToPlane(basis, q[0], q[1] - b.base, q[2]), 1e-6))) out.push({ kind: "leafEscapes", id: lf.node, view });
      add(ccw(ring.map((q) => px(q[0], q[1], q[2]))), px(lf.p[0], lf.y, lf.p[1]), lf.node);
      maxLeaf = Math.max(maxLeaf, lf.a, lf.b);
    }
  }
  const cell = Math.max(4, maxLeaf * zoom * 1.2);
  const grid = new Map<string, number[]>();
  shapes.forEach((s, i) => {
    const key = `${Math.floor(s.c[0] / cell)},${Math.floor(s.c[1] / cell)}`;
    const list = grid.get(key);
    if (list) list.push(i);
    else grid.set(key, [i]);
  });
  shapes.forEach((s, i) => {
    const gx = Math.floor(s.c[0] / cell);
    const gy = Math.floor(s.c[1] / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          if (j <= i) continue;
          // Leaves whose boxes on screen are apart share no area: most pairs in a grid cell end here.
          const [u, v] = [s.box, shapes[j]!.box];
          if (u[0] >= v[2] || v[0] >= u[2] || u[1] >= v[3] || v[1] >= u[3]) continue;
          if (intersectionArea(s.scr, shapes[j]!.scr) > 1e-4) out.push({ kind: "leafOverlap", id: `${s.id}|${shapes[j]!.id}`, view });
        }
      }
    }
  });
}

function titleChecks(regions: readonly RegionLike[], basis: Basis, zoom: number, view: CheckView, out: Violation[]) {
  const px = pxOf(basis, zoom);
  // Titles: inside their heart at the scale the renderer uses, apart from each other.
  const rects: { id: string; r: [number, number, number, number] }[] = [];
  for (const r of regions) {
    if (r.untitled) continue;
    const h = r.heart;
    if (h.poly.length < 3) {
      out.push({ kind: "labelEscapes", id: r.id, view });
      continue;
    }
    const s = titleScale(h.r, zoom, r.titleSize.width, r.titleSize.height, view.tilt);
    const w = r.titleSize.width * s;
    const hh = r.titleSize.height * s;
    const c = px(h.c[0], 0, h.c[1]);
    const scr = ccw(h.poly.map((v) => px(v[0], 0, v[1])));
    if (corners(c, w, hh).some((q) => !contains(scr, q, 1e-6))) out.push({ kind: "labelEscapes", id: r.id, view });
    rects.push({ id: r.id, r: [c[0] - w / 2, c[1] - hh / 2, c[0] + w / 2, c[1] + hh / 2] });
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i]!.r;
      const b = rects[j]!.r;
      if (a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]) out.push({ kind: "labelOverlap", id: `${rects[i]!.id}|${rects[j]!.id}`, view });
    }
  }
}

function topicChecks(layout: CanopyLayout, basis: Basis, zoom: number, view: CheckView, out: Violation[]) {
  // Topic names: from their label zoom on, on their own table (on the plaza, when the table carries buildings).
  for (const t of layout.tufts) {
    if (!t.label || !t.labelSize || !Number.isFinite(t.labelZoom)) continue;
    const cr = t.crown;
    const z2 = zoom * Math.max(1, t.labelZoom) * 1.0001;
    const at = t.city ? t.city.plaza.c : cr.c;
    const c = project(basis, at[0], cr.height, at[1]).map((v) => v * z2) as Vec2;
    const scr = ccw((t.city ? t.city.plaza.poly : cr.table).map((v) => project(basis, v[0], cr.height, v[1]).map((x) => x * z2) as Vec2));
    if (corners(c, t.labelSize.width, t.labelSize.height).some((q) => !contains(scr, q, 1e-6))) out.push({ kind: "topicLabelEscapes", id: t.id, view });
  }
  // Building names: from their label zoom on, on their own roof.
  for (const b of layout.buildings) {
    if (!b.label || !b.labelSize || !Number.isFinite(b.labelZoom)) continue;
    const bl = b.block;
    const h = b.base + bl.roofHeight;
    const z2 = zoom * Math.max(1, b.labelZoom) * 1.0001;
    const c = project(basis, bl.c[0], h, bl.c[1]).map((v) => v * z2) as Vec2;
    const scr = ccw(bl.roof.map((v) => project(basis, v[0], h, v[1]).map((x) => x * z2) as Vec2));
    if (corners(c, b.labelSize.width, b.labelSize.height).some((q) => !contains(scr, q, 1e-6))) out.push({ kind: "buildingLabelEscapes", id: b.id, view });
  }
}

/** Where a tuft's name and a building's name sit, and from which zoom they show. */
export function nameSpots(layout: Pick<CanopyLayout, "tufts" | "buildings">): { id: string; at: [number, number, number]; size: { width: number; height: number }; zoom: number }[] {
  const out: { id: string; at: [number, number, number]; size: { width: number; height: number }; zoom: number }[] = [];
  for (const t of layout.tufts) {
    if (!t.label || !t.labelSize || !Number.isFinite(t.labelZoom)) continue;
    const at = t.city ? t.city.plaza.c : t.crown.c;
    out.push({ id: t.id, at: [at[0], t.crown.height, at[1]], size: t.labelSize, zoom: t.labelZoom });
  }
  for (const b of layout.buildings) {
    if (!b.label || !b.labelSize || !Number.isFinite(b.labelZoom)) continue;
    out.push({ id: b.id, at: [b.block.c[0], b.base + b.block.roofHeight, b.block.c[1]], size: b.labelSize, zoom: b.labelZoom });
  }
  return out;
}

/** With a city, names of quarters and buildings share the tables: at a few zooms, those that show never touch. */
function nameChecks(layout: CanopyLayout, basis: Basis, zoom: number, view: CheckView, out: Violation[]) {
  const spots = nameSpots(layout);
  const steps = [1, 2, 4, 8, 12, Math.max(1, ...spots.map((s) => s.zoom)) * 1.0001];
  for (const f of steps) {
    const rects = spots
      .filter((s) => s.zoom <= f)
      .map((s) => {
        const c = project(basis, s.at[0], s.at[1], s.at[2]);
        const x = c[0] * zoom * f;
        const y = c[1] * zoom * f;
        return { id: s.id, r: [x - s.size.width / 2, y - s.size.height / 2, x + s.size.width / 2, y + s.size.height / 2] as const };
      })
      .sort((a, b) => a.r[0] - b.r[0]);
    for (let i = 0; i < rects.length; i++) {
      const a = rects[i]!.r;
      for (let j = i + 1; j < rects.length && rects[j]!.r[0] < a[2]; j++) {
        const b = rects[j]!.r;
        if (a[1] < b[3] && b[1] < a[3]) out.push({ kind: "labelOverlap", id: `${rects[i]!.id}|${rects[j]!.id}`, view });
      }
    }
  }
}
