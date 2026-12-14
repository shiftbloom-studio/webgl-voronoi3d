// SPDX-License-Identifier: MIT
//
// One frame of the morph between two layouts (spec 3.9). Sites and power weights are interpolated and
// the cells, hearts and crowns are recomputed from them, so every frame is a real partition with real
// crowns and the occlusion guarantee holds mid-flight. Leaves do not ride along.

import type { Block, BuildingForm } from "./block.js";
import { blockOn } from "./city.js";
import { crown, type Crown } from "./crown.js";
import { type Polygon, type Vec2, clipHalf, incircle, insetPoly, polyArea, powerCells, reach } from "./geometry.js";
import type { BuildingLayout, CanopyLayout, CityLayout, HeartLayout, RegionLayout, TuftLayout } from "./types.js";

export interface FrameRegion {
  id: string;
  label: string;
  /** Set when the title is drawn shorter than the label. */
  title?: string;
  caption: string | undefined;
  poly: Polygon;
  tone: number;
  titleSize: { width: number; height: number };
  heart: HeartLayout;
  tufts: string[];
  /**
   * The heart does not hold the title on this frame, and the title is not drawn: a region on its way in or out
   * of the grove, or one squeezed for a moment while two others pass each other.
   */
  untitled?: true;
}

export interface FrameTuft {
  id: string;
  region: string;
  label: string;
  poly: Polygon;
  crown: Crown;
  labelSize: { width: number; height: number } | null;
  tableRadius: number;
  /** Only on a quarter that carries buildings. */
  city?: CityLayout;
}

export interface FrameBuilding {
  id: string;
  region: string;
  tuft: string;
  label: string;
  plot: Polygon;
  lot: Polygon;
  poly: Polygon;
  base: number;
  block: Block;
  labelSize: { width: number; height: number } | null;
}

export interface CanopyFrame {
  /** 0 = layout a, 1 = layout b. */
  k: number;
  regions: FrameRegion[];
  tufts: FrameTuft[];
  /** The buildings on the quarters, rebuilt on this frame's tables. */
  buildings: FrameBuilding[];
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
/** Power weights are squared radii (and never negative here); the radius is what moves linearly. */
const lerpWeight = (a: number, b: number, k: number) => lerp(Math.sqrt(Math.max(0, a)), Math.sqrt(Math.max(0, b)), k) ** 2;

/** A layout as a frame: what the renderer draws when nothing is moving. */
export function frameOf(layout: CanopyLayout, k = 0): CanopyFrame {
  return {
    k,
    // A region squeezed to nothing in a layout between two others (layoutAt) has no polygon and is not drawn.
    regions: layout.regions
      .filter((r) => r.poly.length >= 3)
      .map((r) => ({ id: r.id, label: r.label, ...(r.title ? { title: r.title } : {}), caption: r.caption, poly: r.poly, tone: r.tone, titleSize: r.titleSize, heart: r.heart, tufts: r.tufts, ...(holdsTitle(r.heart, r.titleDisc) ? {} : { untitled: true as const }) })),
    tufts: layout.tufts.map((t) => ({ id: t.id, region: t.region, label: t.label, poly: t.poly, crown: t.crown, labelSize: t.labelSize, tableRadius: t.tableRadius, ...(t.city ? { city: t.city } : {}) })),
    buildings: layout.buildings.map((b) => ({ id: b.id, region: b.region, tuft: b.tuft, label: b.label, plot: b.plot, lot: b.lot, poly: b.poly, base: b.base, block: b.block, labelSize: b.labelSize })),
  };
}

/** A heart with room for the title's disc. The disc is cut 6 % wide, so a heart a little short of it still holds the title. */
const holdsTitle = (heart: HeartLayout, titleDisc: number) => heart.r >= titleDisc * 0.95;
const sameTufts = (a: RegionLayout, b: RegionLayout) => a.sub.ids.length === b.sub.ids.length && a.sub.ids.every((id, i) => id === b.sub.ids[i]);

/**
 * Cells and crowns for morph position k in [0, 1]. A region that only one of the two layouts draws (it folds
 * into the group region, or comes back out of it) shrinks to nothing where it is, or grows from nothing there,
 * while the others take or give the room. Inside a region it is the same: a topic that only one of the two has
 * (a region that joins the group region, or leaves it) shrinks away or grows there among the others.
 */
export function interpolateLayout(a: CanopyLayout, b: CanopyLayout, k: number): CanopyFrame {
  return blend(a, b, k).frame;
}

/**
 * The layout a morph from `a` to `b` shows at position k, as a layout of its own: what a new morph starts
 * from when it interrupts a running one, so the canopy turns towards the new target instead of jumping to the
 * old one first. Its frame is the frame `interpolateLayout(a, b, k)` draws. Leaves stay those of the nearer end.
 */
export function layoutAt(a: CanopyLayout, b: CanopyLayout, k: number): CanopyLayout {
  return blend(a, b, k).layout;
}

function blend(a: CanopyLayout, b: CanopyLayout, k: number): { frame: CanopyFrame; layout: CanopyLayout } {
  const t = Math.min(1, Math.max(0, k));
  if (t === 0) return { frame: frameOf(a, 0), layout: a };
  if (t === 1) return { frame: frameOf(b, 1), layout: b };
  const p = b.params;

  // Every region either layout draws. One that is missing at an end has no area there and keeps its site.
  const inB = new Map(b.regions.map((r) => [r.id, r]));
  const inA = new Set(a.regions.map((r) => r.id));
  const ends: [RegionLayout | null, RegionLayout | null][] = [...a.regions.map((r): [RegionLayout | null, RegionLayout | null] => [r, inB.get(r.id) ?? null]), ...b.regions.filter((r) => !inA.has(r.id)).map((r): [RegionLayout | null, RegionLayout | null] => [null, r])];
  const ids = ends.map(([ra, rb]) => (ra ?? rb)!.id);
  const tuftA = new Map(a.tufts.map((x) => [x.id, x]));
  const tuftB = new Map(b.tufts.map((x) => [x.id, x]));
  const from = ids.map((id) => a.sites[id] ?? b.sites[id]!);
  const to = ids.map((id) => b.sites[id] ?? a.sites[id]!);
  const sites = ids.map((_, i): Vec2 => [lerp(from[i]![0], to[i]![0], t), lerp(from[i]![1], to[i]![1], t)]);
  const weights = ids.map((id) => lerpWeight(a.weights[id] ?? 0, b.weights[id] ?? 0, t));
  // Lerped weights alone can squeeze a small cell below both of its end sizes mid-flight. A few weight-only
  // steps (sites stay on their lerped path) pull every cell to the lerped area, so no heart gets too small for its title.
  const areaA = ends.map(([ra]) => (ra ? Math.abs(polyArea(ra.cell)) : 0));
  const areaB = ends.map(([, rb]) => (rb ? Math.abs(polyArea(rb.cell)) : 0));
  const T = areaA.map((x, i) => Math.max(lerp(x, areaB[i]!, t), 1e-9));
  passApart(sites, from, to, ends, T, t, p.bedRadius);
  // Lerped weights belong to neither arrangement of the sites, and uncapped steps from them can hand one cell
  // the whole bed for a frame. Capped as in the layout itself, every region keeps its cell. A region on its way
  // in or out holds back only what is less there than itself: it ends as nothing, next to whatever takes its place.
  const there = ends.map(([ra, rb]) => (ra && rb ? 1 : ra ? 1 - t : t));
  let cells = fitWeights(b.bed, sites, weights, T, 8, true, there);
  // The right area can still be the wrong shape: a cell whose site passes close to another's thins out. Such a
  // cell gets more area until its heart has room for the title again, as the layout itself does (a few rounds).
  // A region on its way in or out is not held to its title: it gives it up when the heart gets too small for it.
  // No cell asks for more than three times what it has at its larger end: where room does not help (two sites
  // on top of each other), a cell that kept asking took the whole bed.
  const most = areaA.map((x, i) => 3 * Math.max(x, areaB[i]!));
  // A title that is not the same at both ends (cut short in the overview, whole in the lens) asks for room as the
  // cell gets it: the room of the one it comes from at first, of the one it goes to at the end.
  const need = ends.map(([ra, rb]) => (ra && rb && holdsTitle(ra.heart, ra.titleDisc) && holdsTitle(rb.heart, rb.titleDisc) ? lerp(ra.titleDisc, rb.titleDisc, t) * 1.1 : 0));
  // A round in which no tight cell got more room than in the one before is the last: more asking does not help.
  const had: number[] = [];
  for (let round = 0; round < 6; round++) {
    let tight = false;
    let gained = round === 0;
    cells.forEach((c, i) => {
      const inner = insetPoly(c, p.gapRegion / 2);
      const have = inner.length >= 3 ? incircle(inner).r : 0;
      const before = had[i];
      had[i] = have;
      if (have >= need[i]!) return;
      if (before === undefined || have > before * 1.01) gained = true;
      const more = Math.min(most[i]!, T[i]! * (have > 0 ? Math.min(3, Math.max(1.15, (need[i]! / have) ** 2 * 1.06)) : 3));
      if (more <= T[i]!) return;
      T[i] = more;
      tight = true;
    });
    if (!tight || !gained) break;
    cells = fitWeights(b.bed, sites, weights, T, 8, true, there);
  }

  const regions: FrameRegion[] = [];
  const tufts: FrameTuft[] = [];
  const buildings: FrameBuilding[] = [];
  const buildingA = new Map(a.buildings.map((x) => [x.id, x]));
  const buildingB = new Map(b.buildings.map((x) => [x.id, x]));
  /** The city of a quarter at this frame: both ends blended when they carry the same buildings, else the nearer end's. */
  const cityAt = (id: string): CitySpec | null => {
    // A quarter that only one end has keeps the city it has there.
    if (!tuftA.has(id) || !tuftB.has(id)) return specOf(tuftA.get(id) ?? tuftB.get(id));
    const ca = specOf(tuftA.get(id));
    const cb = specOf(tuftB.get(id));
    if (ca && cb && ca.ids.length === cb.ids.length && ca.ids.every((x, i) => x === cb.ids[i])) return mixCity(ca, cb, t);
    return t < 0.5 ? ca : cb;
  };
  const labelOf = (id: string) => buildingB.get(id) ?? buildingA.get(id);
  const midRegions: RegionLayout[] = [];
  ids.forEach((id, i) => {
    const [ea, eb] = ends[i]!;
    const ra = (ea ?? eb)!;
    const rb = (eb ?? ea)!;
    const poly = insetPoly(cells[i]!, p.gapRegion / 2);
    if (poly.length < 3) {
      // A cell squeezed to nothing is not drawn in this frame. The layout in between keeps the nearer end's region
      // (its frame of reference and topics) so the next morph has a region to start from, but with this frame's
      // empty cell: it is not drawn there either, and grows from nothing when the next morph opens it again.
      const near = t < 0.5 ? ra : rb;
      midRegions.push({ ...near, cell: cells[i]!, poly: [], heart: { c: near.heart.c, r: 0, poly: [] } });
      return;
    }
    const circle = incircle(poly);
    const base = { id, label: rb.label, caption: rb.caption, poly, tone: rb.tone };
    /** The title a region is drawn with: its size, and its text where that is not the whole label. */
    const titleOf = (r: RegionLayout) => ({ titleSize: r.titleSize, ...(r.title ? { title: r.title } : {}) });
    const mid = (src: RegionLayout, titled: RegionLayout, subIds: (string | null)[], drawn: string[], sub: Placed, tableRadius: number[], heart: HeartLayout) => {
      const { title: _, ...rest } = src;
      midRegions.push({ ...rest, ...titleOf(titled), cell: cells[i]!, poly, c: circle.c, r: circle.r, titleDisc: titled.titleDisc, heart, tufts: drawn, sub: { ids: subIds, sites: sub.sites, weights: sub.weights, tableRadius } });
    };

    if (!ea || !eb) {
      // A region on its way in or out has one inside only, which shrinks and grows with it, heart and all.
      const src = ra;
      const sub = place(src, circle.c, circle.r, src.sub.sites, src.sub.weights);
      fitSub(sub, poly, shares(src), 0, p.gapTuft);
      const own = src === ea ? tuftA : tuftB;
      tufts.push(...subTufts(src.id, src.sub.ids, sub, poly, (tid) => own.get(tid), (j) => src.sub.tableRadius[j]!, p, (tid) => specOf(own.get(tid)), labelOf, buildings));
      const heart = heartOf(sub, poly, p.gapTuft);
      regions.push({ ...base, ...titleOf(src), heart, tufts: src.tufts, ...(holdsTitle(heart, src.titleDisc) ? {} : { untitled: true as const }) });
      mid(src, src, src.sub.ids, src.tufts, sub, src.sub.tableRadius, heart);
      return;
    }

    // The sub-diagram is carried in the region's own frame (centre and radius of its incircle), so it scales and
    // moves with the cell. It holds every topic either end has: one that only one end has (a region that joins
    // the group, or leaves it) shrinks to nothing where it is, or grows from nothing there, like a region on the bed.
    const na = normalise(ra);
    const nb = normalise(rb);
    const sa = shares(ra);
    const sb = shares(rb);
    const same = sameTufts(ra, rb);
    const inA = new Map(ra.sub.ids.map((x, j) => [x, j]));
    const inB = new Map(rb.sub.ids.map((x, j) => [x, j]));
    const subIds = same ? rb.sub.ids : [...rb.sub.ids, ...ra.sub.ids.filter((x) => !inB.has(x))];
    const at = subIds.map((x): [number | undefined, number | undefined] => [inA.get(x), inB.get(x)]);
    const subSites = at.map(([ja, jb]): Vec2 => {
      const from = na.sites[ja ?? -1] ?? nb.sites[jb!]!;
      const to = nb.sites[jb ?? -1] ?? from;
      if (same || ja === 0) return [lerp(from[0], to[0], t), lerp(from[1], to[1], t)];
      // Topics that are laid out anew (the members of a group that has grown) can end up on the other side of
      // the heart. They go around it, not through it: on a straight way a site crossed the heart's own.
      const turn = Math.atan2(from[0] * to[1] - from[1] * to[0], from[0] * to[0] + from[1] * to[1]) * t;
      const far = lerp(Math.hypot(from[0], from[1]), Math.hypot(to[0], to[1]), t) / Math.max(Math.hypot(from[0], from[1]), 1e-9);
      return [(from[0] * Math.cos(turn) - from[1] * Math.sin(turn)) * far, (from[0] * Math.sin(turn) + from[1] * Math.cos(turn)) * far];
    });
    const subWeights = at.map(([ja, jb]) => lerpWeight(ja === undefined ? 0 : na.weights[ja]!, jb === undefined ? 0 : nb.weights[jb]!, t));
    const subShares = at.map(([ja, jb]) => lerp(ja === undefined ? 0 : sa[ja]!, jb === undefined ? 0 : sb[jb]!, t));
    const tableRadius = at.map(([ja, jb]) => {
      const from = ra.sub.tableRadius[ja ?? -1] ?? rb.sub.tableRadius[jb!]!;
      return lerp(from, rb.sub.tableRadius[jb ?? -1] ?? from, t);
    });
    const sub = place(null, circle.c, circle.r, subSites, subWeights);
    // A cell that changes its shape a lot on the way leaves some of these sites outside: they come back in.
    if (!same) sub.sites = sub.sites.map((v, j) => (j === 0 ? v : inside(poly, circle.c, v)));
    const titleDisc = lerp(ra.titleDisc, rb.titleDisc, t);
    fitSub(sub, poly, subShares, need[i] ? titleDisc : 0, p.gapTuft, same ? undefined : at.map(([ja, jb]) => (ja !== undefined && jb !== undefined ? 1 : ja !== undefined ? 1 - t : t)));
    const made = subTufts(id, subIds, sub, poly, (tid) => tuftB.get(tid) ?? tuftA.get(tid), (j) => tableRadius[j]!, p, cityAt, labelOf, buildings);
    tufts.push(...made);
    const drawn = same ? rb.tufts : made.map((x) => x.id);
    const heart = heartOf(sub, poly, p.gapTuft);
    // The frame draws the title of the layout it goes to once the heart holds it, and until then the one it comes from.
    const titled = holdsTitle(heart, rb.titleDisc) ? rb : holdsTitle(heart, ra.titleDisc) ? ra : null;
    regions.push({ ...base, ...titleOf(titled ?? rb), heart, tufts: drawn, ...(titled ? {} : { untitled: true as const }) });
    mid(rb, titled ?? rb, subIds, drawn, sub, tableRadius, heart);
  });
  // The tufts of the layout in between: where the frame draws them, with the leaves of the nearer end.
  const near = t < 0.5 ? tuftA : tuftB;
  const midTufts = tufts.map((ft) => {
    const { city: _, ...src } = near.get(ft.id) ?? tuftB.get(ft.id) ?? tuftA.get(ft.id)!;
    return { ...src, poly: ft.poly, crown: ft.crown, tableRadius: ft.tableRadius, ...(ft.city ? { city: ft.city } : {}) };
  });
  const nearBuilding = t < 0.5 ? buildingA : buildingB;
  const midBuildings = buildings.map((fb): BuildingLayout => {
    const src = nearBuilding.get(fb.id) ?? buildingB.get(fb.id) ?? buildingA.get(fb.id)!;
    return { ...src, tuft: fb.tuft, region: fb.region, plot: fb.plot, lot: fb.lot, poly: fb.poly, base: fb.base, block: fb.block };
  });
  const layout: CanopyLayout = {
    ...b,
    regions: midRegions,
    tufts: midTufts,
    buildings: midBuildings,
    sites: Object.fromEntries(ids.map((id, i) => [id, sites[i]!])),
    weights: Object.fromEntries(ids.map((id, i) => [id, weights[i]!])),
  };
  return { frame: { k: t, regions, tufts, buildings }, layout };
}

/**
 * Sites on straight paths can pass through each other (two regions that change places), and where two sites
 * meet, one of the cells has nothing. Two sites that come closer than half the room their cells need go around
 * each other instead: each steps aside, across the line they approach on, always to the same side, so the way
 * around is as continuous as the way through was. Never closer is asked than the two are at an end they share,
 * so nothing moves at k = 0 or 1. A pinned site stays, and of two the one that is less there (a region on its
 * way in or out) steps further.
 */
function passApart(sites: Vec2[], from: Vec2[], to: Vec2[], ends: [RegionLayout | null, RegionLayout | null][], T: number[], t: number, bedRadius: number) {
  const fixed = sites.map((_, i) => Math.hypot(from[i]![0], from[i]![1]) < 1e-9 && Math.hypot(to[i]![0], to[i]![1]) < 1e-9);
  // How much of a region is there: all of it, or as much as is left or has come of one on its way out or in.
  const there = ends.map(([ra, rb]) => (ra && rb ? 1 : ra ? 1 - t : t));
  for (let i = 0; i < sites.length; i++) {
    for (let j = i + 1; j < sites.length; j++) {
      let min = 0.5 * (Math.sqrt(T[i]! / Math.PI) + Math.sqrt(T[j]! / Math.PI));
      if (ends[i]![0] && ends[j]![0]) min = Math.min(min, Math.hypot(from[i]![0] - from[j]![0], from[i]![1] - from[j]![1]));
      if (ends[i]![1] && ends[j]![1]) min = Math.min(min, Math.hypot(to[i]![0] - to[j]![0], to[i]![1] - to[j]![1]));
      const d: Vec2 = [sites[i]![0] - sites[j]![0], sites[i]![1] - sites[j]![1]];
      if (Math.hypot(d[0], d[1]) >= min) continue;
      // The line the two approach on, and the side of it they are on from the start.
      const v: Vec2 = [to[i]![0] - from[i]![0] - (to[j]![0] - from[j]![0]), to[i]![1] - from[i]![1] - (to[j]![1] - from[j]![1])];
      const len = Math.hypot(v[0], v[1]);
      let n: Vec2 = len > 1e-9 ? [-v[1] / len, v[0] / len] : [1, 0];
      if (n[0] * (from[i]![0] - from[j]![0]) + n[1] * (from[i]![1] - from[j]![1]) < 0) n = [-n[0], -n[1]];
      const across = n[0] * d[0] + n[1] * d[1];
      const along = -n[1] * d[0] + n[0] * d[1];
      const aside = Math.sqrt(Math.max(0, min * min - along * along)) - across;
      if (aside <= 0) continue;
      // The one that is less there steps further, so nothing is moved by a region that is all but gone.
      const si = fixed[i] ? 0 : fixed[j] ? 1 : there[j]! / (there[i]! + there[j]!);
      const sj = fixed[j] ? 0 : fixed[i] ? 1 : 1 - si;
      sites[i] = within([sites[i]![0] + n[0] * aside * si, sites[i]![1] + n[1] * aside * si], bedRadius);
      sites[j] = within([sites[j]![0] - n[0] * aside * sj, sites[j]![1] - n[1] * aside * sj], bedRadius);
    }
  }
}

/** A site of a sub-diagram stays in its region: no further from the centre than nine tenths of the way to the rim. */
function inside(poly: Polygon, c: Vec2, v: Vec2): Vec2 {
  const d = Math.hypot(v[0] - c[0], v[1] - c[1]);
  if (d < 1e-9) return v;
  const far = reach(poly, c, (v[0] - c[0]) / d, (v[1] - c[1]) / d) * 0.9;
  return Number.isFinite(far) && d > far ? [c[0] + ((v[0] - c[0]) * far) / d, c[1] + ((v[1] - c[1]) * far) / d] : v;
}

/** A site stays on the bed. */
function within(s: Vec2, bedRadius: number): Vec2 {
  const r = Math.hypot(s[0], s[1]);
  const max = bedRadius * 0.98;
  return r > max ? [(s[0] * max) / r, (s[1] * max) / r] : s;
}

/**
 * A quarter's city in the frame of its own table, so it scales and moves with the tuft. A site is kept as its
 * direction from the table's centre and how far it is toward the rim that way (0 at the centre, 1 on the rim).
 * A table that gets long and thin on its way keeps its sites spread over its whole length; measured by the
 * table's inradius they bunched up in the middle, and the plots around them were slivers without a block.
 */
interface CitySpec {
  tableShare: number;
  minRing: number;
  ids: (string | null)[];
  sites: Vec2[];
  weights: number[];
  /** Share of the table's area that the plaza and each plot have. */
  shares: number[];
  /** Roof radius each name asks for, in world units (it does not scale with the tuft). */
  roofRadius: number[];
  forms: (BuildingForm | null)[];
}

/** A point on the table as direction times its share of the way to the rim. */
function toRim(table: Polygon, c: Vec2, v: Vec2): Vec2 {
  const d = Math.hypot(v[0] - c[0], v[1] - c[1]);
  if (d < 1e-9) return [0, 0];
  const far = reach(table, c, (v[0] - c[0]) / d, (v[1] - c[1]) / d);
  return Number.isFinite(far) && far > 1e-9 ? [(v[0] - c[0]) / far, (v[1] - c[1]) / far] : [0, 0];
}

function fromRim(table: Polygon, c: Vec2, u: Vec2): Vec2 {
  const d = Math.hypot(u[0], u[1]);
  if (d < 1e-9) return [c[0], c[1]];
  const far = reach(table, c, u[0] / d, u[1] / d);
  return Number.isFinite(far) ? [c[0] + u[0] * far, c[1] + u[1] * far] : [c[0], c[1]];
}

const specCache = new WeakMap<TuftLayout, CitySpec | null>();
function specOf(tuft: TuftLayout | undefined): CitySpec | null {
  if (!tuft?.city) return null;
  let out = specCache.get(tuft);
  if (out === undefined) {
    const { city, crown: cr } = tuft;
    const s = cr.tableRadius;
    const area = cr.table.length >= 3 ? Math.abs(polyArea(cr.table)) : 0;
    if (s <= 1e-9 || area <= 0) out = null;
    else {
      out = {
        tableShare: city.tableShare,
        minRing: city.minRing,
        ids: city.sub.ids,
        sites: city.sub.sites.map((v) => toRim(cr.table, cr.c, v)),
        weights: city.sub.weights.map((w) => w / (s * s)),
        shares: powerCells(cr.table, city.sub.sites, city.sub.weights).map((c) => (c.length ? Math.abs(polyArea(c)) : 0) / area),
        roofRadius: city.sub.roofRadius,
        forms: city.sub.forms,
      };
    }
    specCache.set(tuft, out);
  }
  return out;
}

function mixCity(a: CitySpec, b: CitySpec, t: number): CitySpec {
  return {
    tableShare: lerp(a.tableShare, b.tableShare, t),
    minRing: lerp(a.minRing, b.minRing, t),
    ids: b.ids,
    sites: a.sites.map((s, j): Vec2 => [lerp(s[0], b.sites[j]![0], t), lerp(s[1], b.sites[j]![1], t)]),
    weights: a.weights.map((w, j) => lerpWeight(w, b.weights[j]!, t)),
    shares: a.shares.map((x, j) => lerp(x, b.shares[j]!, t)),
    roofRadius: a.roofRadius.map((x, j) => lerp(x, b.roofRadius[j]!, t)),
    forms: b.forms,
  };
}

/** The plaza and the blocks of a quarter on this frame's table. Blocks go to `out`; the city (for the layout in between) is returned. */
function cityOn(tuft: { id: string; region: string }, cr: Crown, spec: CitySpec, p: CanopyLayout["params"], source: (id: string) => BuildingLayout | undefined, out: FrameBuilding[]): CityLayout | undefined {
  const table = cr.table;
  const s = cr.tableRadius;
  if (table.length < 3 || s <= 1e-9) return undefined;
  const sites = spec.sites.map((v) => fromRim(table, cr.c, v));
  const weights = spec.weights.map((w) => w * s * s);
  const area = Math.abs(polyArea(table));
  const targets = spec.shares.map((x) => Math.max(x, 1e-4) * area);
  // Weights lerped between two layouts can leave a plot with no ground at all, and uncapped steps from there
  // run away instead of bringing it back. Capped at the distance to the nearest site, every site keeps a plot.
  const cells = fitWeights(table, sites, weights, targets, 8, true);
  const drawn: string[] = [];
  for (let k = 1; k < cells.length; k++) {
    const id = spec.ids[k];
    const src = id ? source(id) : undefined;
    const made = src ? blockOn(cells[k]!, spec.roofRadius[k]!, spec.forms[k] ?? src.form, p) : null;
    if (!src || !made) continue;
    drawn.push(src.id);
    out.push({ id: src.id, region: tuft.region, tuft: tuft.id, label: src.label, plot: cells[k]!, lot: made.lot, poly: made.poly, base: cr.height, block: made.block, labelSize: src.labelSize });
  }
  const plaza = insetPoly(cells[0]!, p.gapBlock / 2);
  const circle = plaza.length >= 3 ? incircle(plaza) : { c: cr.c, r: 0 };
  return { plaza: { c: circle.c, r: circle.r, poly: plaza }, buildings: drawn, tableShare: spec.tableShare, minRing: spec.minRing, sub: { ids: spec.ids, sites, weights, roofRadius: spec.roofRadius, forms: spec.forms } };
}

/** Share of the region's area that each cell of its sub-diagram has in the layout. */
const shareCache = new WeakMap<RegionLayout, number[]>();
function shares(r: RegionLayout): number[] {
  let out = shareCache.get(r);
  if (!out) {
    const total = Math.abs(polyArea(r.poly));
    // A region with no polygon (squeezed out in a layout between two others) starts from equal shares.
    out = total > 0 ? powerCells(r.poly, r.sub.sites, r.sub.weights).map((c) => (c.length ? Math.abs(polyArea(c)) : 0) / total) : r.sub.sites.map(() => 1 / r.sub.sites.length);
    shareCache.set(r, out);
  }
  return out;
}

/**
 * Pulls the sub-diagram to the interpolated area shares, then grows the heart until it holds its title
 * disc again, so a title fits its heart on every frame, not just at both ends.
 */
function fitSub(sub: Placed & { cells?: Polygon[] }, poly: Polygon, share: number[], titleDisc: number, gap: number, there?: number[]) {
  const area = Math.abs(polyArea(poly));
  const T = share.map((x) => Math.max(x, 1e-4) * area);
  sub.cells = fitWeights(poly, sub.sites, sub.weights, T, 8, false, there);
  for (let round = 0; round < 40; round++) {
    const hp = insetPoly(sub.cells[0]!, gap / 2);
    const have = hp.length >= 3 ? incircle(hp).r : 0;
    if (have >= titleDisc) return;
    // Take the heart's extra area from the tufts, in proportion to their size: by the missing area when the
    // heart is far too small (a chain of interrupted morphs can start from a tight heart), else in small steps.
    const short = have > 0 ? (titleDisc / have) ** 2 - 1 : 1;
    const rest = T.slice(1).reduce((x, y) => x + y, 0);
    if (rest <= 0) return;
    const grow = Math.min(T[0]! * Math.min(0.5, Math.max(0.08, short)), rest * 0.25);
    T[0]! += grow;
    for (let j = 1; j < T.length; j++) T[j]! -= (grow * T[j]!) / rest;
    sub.cells = fitWeights(poly, sub.sites, sub.weights, T, 8, false, there);
  }
}

/** Sub sites and weights relative to the region's incircle: unit radius at the origin. */
function normalise(r: RegionLayout): { sites: Vec2[]; weights: number[] } {
  const s = Math.max(r.r, 1e-9);
  return { sites: r.sub.sites.map((v): Vec2 => [(v[0] - r.c[0]) / s, (v[1] - r.c[1]) / s]), weights: r.sub.weights.map((w) => w / (s * s)) };
}

interface Placed {
  sites: Vec2[];
  weights: number[];
}

/** Maps normalised sub sites into a circle (or, with `from`, moves absolute ones from that region's circle). */
function place(from: RegionLayout | null, c: Vec2, r: number, sites: Vec2[], weights: number[]): Placed {
  const n = from ? normalise({ ...from, sub: { ...from.sub, sites, weights } }) : { sites, weights };
  return { sites: n.sites.map((v): Vec2 => [c[0] + v[0] * r, c[1] + v[1] * r]), weights: n.weights.map((w) => w * r * r) };
}

function heartOf(sub: Placed & { cells?: Polygon[] }, poly: Polygon, gap: number): HeartLayout {
  const cells = sub.cells ?? powerCells(poly, sub.sites, sub.weights);
  sub.cells = cells;
  const hp = insetPoly(cells[0]!, gap / 2);
  if (hp.length < 3) return { c: incircle(poly).c, r: 0, poly: [] };
  const h = incircle(hp);
  return { c: h.c, r: h.r, poly: hp };
}

function subTufts(
  region: string,
  ids: (string | null)[],
  sub: Placed & { cells?: Polygon[] },
  poly: Polygon,
  tuftOf: (id: string) => TuftLayout | undefined,
  tableRadius: (j: number) => number,
  p: CanopyLayout["params"],
  cityAt: (tuft: string) => CitySpec | null,
  building: (id: string) => BuildingLayout | undefined,
  buildings: FrameBuilding[],
): FrameTuft[] {
  const cells = sub.cells ?? powerCells(poly, sub.sites, sub.weights);
  sub.cells = cells;
  const out: FrameTuft[] = [];
  for (let s = 1; s < cells.length; s++) {
    const src = tuftOf(ids[s] ?? "");
    // A topic whose cell was empty in the layout has no tuft.
    if (!src) continue;
    const tp = insetPoly(cells[s]!, p.gapTuft / 2);
    // A cell too thin for the gap insets to a sliver (or a point): like an empty one, it has no crown in this frame.
    if (tp.length < 3 || incircle(tp).r < 1e-3) continue;
    const tr = tableRadius(s);
    const spec = cityAt(src.id);
    if (!spec) {
      out.push({ id: src.id, region, label: src.label, poly: tp, crown: crown(tp, p.slope, tr, p), labelSize: src.labelSize, tableRadius: tr });
      continue;
    }
    // A quarter with buildings keeps its wide table, and the city is rebuilt on it.
    const cr = crown(tp, p.slope, tr, { minRing: spec.minRing, maxRing: p.maxRing, tableShare: spec.tableShare });
    const city = cityOn({ id: src.id, region }, cr, spec, p, building, buildings);
    out.push({ id: src.id, region, label: src.label, poly: tp, crown: cr, labelSize: src.labelSize, tableRadius: tr, ...(city ? { city } : {}) });
  }
  return out;
}

/**
 * Weight-only treemap steps with fixed sites: cells move toward their target areas. Changes `W` in place.
 * Usually a few steps; a cell still far off (squeezed out by its neighbours mid-morph) gets up to three times as many.
 * A cell that `there` says is on its way in or out is brought to nothing at its end.
 */
function fitWeights(B: Polygon, S: Vec2[], W: number[], T: number[], iterations = 8, capped = false, there?: number[]): Polygon[] {
  const R = W.map((w) => Math.sqrt(Math.max(w, 0)));
  // Capped: a radius no larger than the distance to the nearest other site keeps the site inside its own cell.
  // With `there` (how much of each cell is there, 0..1), a cell that stays is limited by those that stay. One on
  // its way in or out is limited in full by those that are there as much as itself, and less and less by one
  // that is less there: one that is all but gone limits nothing.
  const slack = (i: number, j: number) => (!there || there[j]! >= there[i]! ? 1 : there[i]! >= 1 ? Infinity : there[i]! / there[j]!);
  // Not capped, a radius still ends at the width of the polygon: a cell that cannot get its area where its site
  // is (a site the polygon has moved away from) asked for more without end, and the others with it.
  const width = 2 * Math.sqrt(Math.abs(polyArea(B)) / Math.PI);
  const cap = S.map((s, i) => (capped ? S.reduce((m, o, j) => (j === i || slack(i, j) === Infinity || (there && there[j]! <= 0) ? m : Math.min(m, Math.hypot(s[0] - o[0], s[1] - o[1]) * slack(i, j))), Infinity) : width));
  if (capped) {
    for (let i = 0; i < S.length; i++) {
      R[i] = Math.max(1e-6, Math.min(R[i]!, cap[i]!));
      W[i] = R[i]! * R[i]!;
    }
  }
  // A cell on its way in or out ends as nothing between sites that stay. A radius that only shrinks never gets
  // it there: next to small weights a cell keeps ground at weight zero. Its weight is searched instead, and may
  // go below zero: the one at which the cell has its area while the others stay as they are.
  const passing = there ? there.map((x) => x < 1) : null;
  const bed = passing ? Math.abs(polyArea(B)) : 0;
  const near = passing && !capped ? S.map((s, i) => Math.max(1e-3, S.reduce((m, o, j) => (j === i ? m : Math.min(m, Math.hypot(s[0] - o[0], s[1] - o[1]))), Infinity))) : [];
  let cells = powerCells(B, S, W);
  const stall: number[] = [];
  for (let it = 0; it < iterations * 3; it++) {
    let worst = 0;
    for (let i = 0; i < S.length; i++) {
      const area = cells[i]!.length ? Math.abs(polyArea(cells[i]!)) : 0;
      if (passing?.[i] && S.length > 1) {
        // Measured against a small share of the bed: a cell that is meant to be nothing is never 1 % off.
        worst = Math.max(worst, Math.abs(area - T[i]!) / Math.max(T[i]!, bed * 0.004));
        W[i] = Math.min(weightFor(B, S, W, i, T[i]!), cap[i]! * cap[i]!);
        continue;
      }
      worst = Math.max(worst, Math.abs(area - T[i]!) / T[i]!);
      if (passing && !capped) {
        // Among cells that come and go, the ones that stay are not capped (a new neighbour can stand close), and
        // a radius that is scaled up and down does not settle there. The weight moves by the area that is missing
        // over the length of the border instead (a border between two sites moves by dW / 2d).
        const rim = cells[i]!.reduce((sum, q, k, c) => sum + Math.hypot(q[0] - c[(k + 1) % c.length]![0], q[1] - c[(k + 1) % c.length]![1]), 0);
        W[i] = area > 0 && rim > 0 ? W[i]! + (1.6 * near[i]! * (T[i]! - area)) / rim : weightFor(B, S, W, i, T[i]!);
        continue;
      }
      const f = Math.min(1.2, Math.max(0.83, Math.sqrt(T[i]! / Math.max(area, T[i]! * 0.02))));
      R[i] = Math.max(1e-6, Math.min(R[i]! * f, cap[i]!));
      W[i] = R[i]! * R[i]!;
    }
    if (worst < 0.01 || (it >= iterations && worst < 0.2)) break;
    // Between two layouts, a cell that cannot get its area (held back by its neighbours, or asking for room
    // for its title that its place does not give) does not get it from more steps: once the worst cell has not
    // come nearer for two steps, the cells are taken as they are.
    if (there && it >= iterations && worst > 0.98 * (stall[it - 2] ?? Infinity)) break;
    stall.push(worst);
    cells = powerCells(B, S, W);
  }
  return cells;
}

/**
 * The cell of site i at weight w, the others as they are. `order` lists the other sites nearest first: their
 * half-planes cut the bed down to a few corners at once, and the far ones then clip a small polygon.
 */
function cellAt(B: Polygon, S: Vec2[], W: number[], i: number, w: number, order: number[]): Polygon {
  let P: Polygon = B;
  const s = S[i]!;
  const ss = s[0] * s[0] + s[1] * s[1];
  for (let k = 0; k < order.length && P.length; k++) {
    const j = order[k]!;
    const o = S[j]!;
    P = clipHalf(P, 2 * (o[0] - s[0]), 2 * (o[1] - s[1]), o[0] * o[0] + o[1] * o[1] - ss + w - W[j]!);
  }
  return P;
}

/**
 * The weight at which the cell of site i has the area `target` while the others keep theirs. A cell grows with its
 * weight, so the weight is bracketed and then found by false position (Illinois), which needs a handful of cells
 * where halving needed two dozen. It stops once the area is within a thousandth of the target, or of a small share
 * of the bed for a cell that is meant to be (almost) nothing: finer than fitWeights asks for.
 */
function weightFor(B: Polygon, S: Vec2[], W: number[], i: number, target: number): number {
  const s = S[i]!;
  const dist = S.map((o) => Math.hypot(o[0] - s[0], o[1] - s[1]));
  const order = S.map((_, j) => j)
    .filter((j) => j !== i)
    .sort((x, y) => dist[x]! - dist[y]! || x - y);
  const area = (w: number) => {
    const c = cellAt(B, S, W, i, w, order);
    return c.length >= 3 ? Math.abs(polyArea(c)) : 0;
  };
  const tol = 1e-3 * Math.max(target, Math.abs(polyArea(B)) * 0.004);
  let lo = W[i]!;
  let hi = W[i]!;
  let fHi = area(hi) - target;
  let fLo = fHi;
  if (Math.abs(fHi) <= tol) return hi;
  for (let step = 16, k = 0; k < 40 && fHi < 0; k++, step *= 2) {
    lo = hi;
    fLo = fHi;
    hi += step;
    fHi = area(hi) - target;
  }
  for (let step = 16, k = 0; k < 40 && fLo > 0; k++, step *= 2) {
    hi = lo;
    fHi = fLo;
    lo -= step;
    fLo = area(lo) - target;
  }
  if (fLo > 0) return lo;
  if (fHi < 0) return hi;
  let side = 0;
  for (let k = 0; k < 24 && hi - lo > 1e-6; k++) {
    // False position, with the stale end's value halved so a flat stretch (a cell at nothing) does not stall it.
    const mid = fHi - fLo > 0 ? Math.min(hi, Math.max(lo, (lo * fHi - hi * fLo) / (fHi - fLo))) : (lo + hi) / 2;
    const f = area(mid) - target;
    if (Math.abs(f) <= tol) return mid;
    if (f < 0) {
      lo = mid;
      fLo = f;
      if (side === -1) fHi /= 2;
      side = -1;
    } else {
      hi = mid;
      fHi = f;
      if (side === 1) fLo /= 2;
      side = 1;
    }
  }
  return (lo + hi) / 2;
}
