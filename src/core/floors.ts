// SPDX-License-Identifier: MIT
//
// Floors: several canopies on one plan, stacked. The cells come from one layout made of the nodes of every floor;
// a floor takes them as they are and puts only its own nodes on them. So a district, a quarter and its name are in
// the same place on every floor, turning to another floor moves nothing, and each floor on its own keeps every
// guarantee of a single canopy.

import { type BlockSlot, fitBlock } from "./block.js";
import { fitPitch, leafSlots } from "./crown.js";
import { type PendingBuilding, type PendingTuft, layoutCanopy, makeTuft, placeLeaves, resolveParams } from "./layout.js";
import type { BuildingLayout, CanopyLayout, FloorInput, LayoutOptions, Measure, NodeInput, RegionInput, TuftLayout, Viewport } from "./types.js";

export interface FloorsLayout {
  /** The plan every floor shares, laid out for the nodes of all floors together. */
  plan: CanopyLayout;
  /** One layout per floor, from the lowest to the highest. */
  floors: CanopyLayout[];
  /** Node id -> index of its floor. */
  floorOf: Map<string, number>;
}

/** The leaves of a sparse floor grow, up to this many times the size a leaf has when every floor is laid out together. */
const GROW = 2.1;

const byRank = (a: NodeInput, b: NodeInput) => (b.rank ?? 0) - (a.rank ?? 0) || Number(a.id > b.id) - Number(a.id < b.id);

/** Lays out every floor on one plan. Deterministic, like `layoutCanopy`. */
export function layoutFloors(input: { regions: RegionInput[]; nodes: NodeInput[]; floors: FloorInput[] }, viewport: Viewport, measure: Measure, options: LayoutOptions = {}): FloorsLayout {
  const { regions, nodes, floors } = input;
  const p = resolveParams(options.params);
  const above = Math.max(0, floors.length - 1) * p.floorHeight;
  // Titles have to fit at the zoom that shows the whole stack.
  const plan = layoutCanopy({ regions: widestCaptions(regions, floors, measure), nodes }, viewport, measure, { ...options, params: { ...options.params, stack: above } });
  const at = new Map(floors.map((f, i) => [f.id, i]));
  const floorOf = new Map<string, number>();
  /** Per floor: the nodes of each topic, building or region they are drawn on. */
  const held: Map<string, NodeInput[]>[] = floors.map(() => new Map());
  const carrier = new Map<string, string>();
  for (const on of [...plan.tufts, ...plan.buildings]) for (const lf of on.leaves) carrier.set(lf.node, on.id);
  for (const n of nodes) {
    const on = carrier.get(n.id);
    if (on === undefined) continue;
    const f = at.get(n.floor ?? "") ?? 0;
    floorOf.set(n.id, f);
    const map = held[f]!;
    const list = map.get(on);
    if (list) list.push(n);
    else map.set(on, [n]);
  }
  const sizes = plan.tufts.flatMap((t) => (t.leaves[0] ? [t.leaves[0].b / p.leafFill] : [])).sort((a, b) => a - b);
  const own = new Map(regions.map((r) => [r.id, r.caption]));
  const usual = sizes[Math.floor(sizes.length / 2)] ?? Infinity;
  return { plan, floorOf, floors: floors.map((f, i) => floorLayout(plan, held[i]!, f, i * p.floorHeight, above - i * p.floorHeight, usual * GROW, own)) };
}

/** Every heart holds the widest caption its region has on any floor. */
function widestCaptions(regions: RegionInput[], floors: FloorInput[], measure: Measure): RegionInput[] {
  if (!floors.some((f) => f.captions)) return regions;
  // The same list for the same input: the layout keeps what it learned about a list of regions.
  const known = widest.get(regions);
  if (known && known.floors === floors && known.measure === measure) return known.out;
  const out = regions.map((r) => {
    if (r.parent) return r;
    const all = [r.caption, ...floors.map((f) => f.captions?.[r.id])].filter((c): c is string => Boolean(c));
    if (all.length < 2) return all.length ? { ...r, caption: all[0]! } : r;
    const sized = all.map((c) => ({ c, m: measure(c, "caption") }));
    const wide = sized.reduce((a, b) => (b.m.height > a.m.height || (b.m.height === a.m.height && b.m.width > a.m.width) ? b : a), sized[0]!);
    return { ...r, caption: wide.c };
  });
  widest.set(regions, { floors, measure, out });
  return out;
}

const widest = new WeakMap<RegionInput[], { floors: FloorInput[]; measure: Measure; out: RegionInput[] }>();

function floorLayout(plan: CanopyLayout, held: Map<string, NodeInput[]>, floor: FloorInput, below: number, above: number, most: number, own: Map<string, string | undefined>): CanopyLayout {
  const p = plan.params;
  const fill = { aspect: p.leafAspect, fill: p.leafFill };
  const nodeRegion: Record<string, string> = {};
  const put = (id: string) => {
    const list = [...(held.get(id) ?? [])].sort(byRank);
    for (const n of list) nodeRegion[n.id] = plan.nodeRegion[n.id] ?? id;
    return list;
  };
  const buildings: BuildingLayout[] = [];
  const counts = new Map<string, number>();
  const tufts = plan.tufts.map((t): TuftLayout => {
    const mine = put(t.id);
    const blocks = plan.buildings.filter((b) => b.tuft === t.id).map((b) => ({ b, nodes: put(b.id) }));
    counts.set(t.region, (counts.get(t.region) ?? 0) + mine.length + blocks.reduce((s, x) => s + x.nodes.length, 0));
    if (t.city && !blocks.some((x) => x.nodes.length)) {
      // Nothing on this floor stands on the quarter's buildings: here it is a plain quarter, and its table is free.
      const promised = Number.isFinite(t.labelZoom) && t.tableRadius > 0 ? (t.labelZoom * t.city.plaza.r) / t.tableRadius : p.focusZoom;
      const plain = makeTuft(t.id, t.region, t.label, t.labelSize, t.poly, t.tableRadius, promised, mine, p);
      if (t.labelLines) plain.labelLines = t.labelLines;
      return plain;
    }
    for (const { b, nodes } of blocks) {
      const fit: { pitch: number; slots: BlockSlot[] } = nodes.length ? fitBlock(b.block, nodes.length, fill) : { pitch: 0, slots: [] };
      buildings.push({ ...b, leaves: [], nodes, ...fit } as PendingBuilding);
    }
    let { pitch, slots } = fitPitch(t.crown, mine.length, fill);
    if (pitch > most) {
      // Room to spare: leaves of the full size, spread all around the crown instead of crowding its widest corner.
      pitch = most;
      const all = leafSlots(t.crown, most, fill);
      slots = mine.map((_, k) => all[Math.floor(((k + 0.5) * all.length) / mine.length)]!);
    }
    return { ...t, leaves: [], nodes: mine, pitch, slots } as PendingTuft;
  });
  placeLeaves(tufts, buildings, p, most);
  return {
    ...plan,
    params: { ...p, trunk: p.trunk + below, stack: above, stand: below ? p.floorHeight : p.trunk },
    regions: plan.regions.map((r) => ({ ...r, count: counts.get(r.id) ?? 0, caption: floor.captions?.[r.id] ?? own.get(r.id) ?? r.caption })),
    tufts,
    buildings,
    nodeRegion,
  };
}
