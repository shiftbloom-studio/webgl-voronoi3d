// SPDX-License-Identifier: MIT
//
// The rhizome below ground (spec 6.2). Runners are routed along the corridors between the top-level
// cells (the edges of the power diagram before the gap inset), which form a planar graph: runners never
// cross, and shared stretches bundle into one thicker strand. Hubs sit on free junctions.

import type { Vec2 } from "./geometry.js";
import type { CanopyLayout, HubInput } from "./types.js";

export interface PlacedHub {
  id: string;
  label: string;
  /** Junction on the ground plane (plan coordinates). */
  at: Vec2;
  weight: number;
  /** Top-level region ids this hub reaches. */
  regions: string[];
}

/** One stretch of a runner. `load` is the summed weight of the hubs whose runners share it. */
export interface Strand {
  a: Vec2;
  b: Vec2;
  load: number;
}

export interface RhizomeLayout {
  hubs: PlacedHub[];
  /** Corridor stretches, each drawn once. */
  strands: Strand[];
  /** From the corridor corner into the region, to its trunk base. */
  roots: (Strand & { region: string })[];
  /** Each runner whole: from a region's trunk base along the corridors to the hub's junction (plan coordinates). */
  runners: { hub: string; region: string; points: Vec2[] }[];
  /** Hubs that found no free junction or no region: listed in the outline tree, not drawn. */
  dropped: string[];
}

interface Vertex {
  k: string;
  p: Vec2;
  edges: Map<string, number>;
  cells: Set<number>;
}

export interface CorridorGraph {
  /** Shortest corridor path between two regions: trunk base, corridor corners, trunk base. Null if unknown. */
  route(from: string, to: string): Vec2[] | null;
}

function buildGraph(layout: CanopyLayout) {
  const key = (v: Vec2) => `${Math.round(v[0] * 500)},${Math.round(v[1] * 500)}`;
  const verts = new Map<string, Vertex>();
  const vert = (v: Vec2) => {
    const k = key(v);
    let x = verts.get(k);
    if (!x) verts.set(k, (x = { k, p: v, edges: new Map(), cells: new Set() }));
    return x;
  };
  const R = layout.params.bedRadius;
  layout.regions.forEach((r, ci) => {
    const cell = r.cell;
    for (let i = 0; i < cell.length; i++) {
      const a = vert(cell[i]!);
      const b = vert(cell[(i + 1) % cell.length]!);
      a.cells.add(ci);
      b.cells.add(ci);
      if (a === b) continue;
      // The rim of the bed is a corridor too, but a dearer one, so runners prefer the inside.
      const onRim = Math.hypot(a.p[0], a.p[1]) > R * 0.985 && Math.hypot(b.p[0], b.p[1]) > R * 0.985;
      const len = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) * (onRim ? 1.6 : 1);
      a.edges.set(b.k, len);
      b.edges.set(a.k, len);
    }
  });
  const memo = new Map<string, { dist: Map<string, number>; prev: Map<string, string> }>();
  const dijkstra = (from: string) => {
    let hit = memo.get(from);
    if (hit) return hit;
    const dist = new Map([[from, 0]]);
    const prev = new Map<string, string>();
    const done = new Set<string>();
    for (;;) {
      let best: string | null = null;
      let bd = Infinity;
      // Ties broken by key, so the same layout always routes the same way.
      for (const [k, d] of dist) if (!done.has(k) && (d < bd || (d === bd && best !== null && k < best))) [best, bd] = [k, d];
      if (best === null) break;
      done.add(best);
      for (const [n, len] of verts.get(best)!.edges) {
        const nd = bd + len;
        if (!dist.has(n) || nd < dist.get(n)! - 1e-12) {
          dist.set(n, nd);
          prev.set(n, best);
        }
      }
    }
    hit = { dist, prev };
    memo.set(from, hit);
    return hit;
  };
  const corners = layout.regions.map((r) => [...new Set(r.cell.map(key))].sort((a, b) => Number(a > b) - Number(a < b)));
  /** Path of vertex keys from `to` back to `from` (inclusive), following `prev` of a Dijkstra from `from`. */
  const walk = (from: string, to: string): string[] => {
    const { prev } = dijkstra(from);
    const out = [to];
    for (let k = to; k !== from && prev.has(k); ) {
      k = prev.get(k)!;
      out.push(k);
    }
    return out;
  };
  return { verts, corners, dijkstra, walk, key };
}

/** Top-level region of a region id: itself, the region of a topic, or the group that folded it in. */
function regionResolver(layout: CanopyLayout): (id: string) => string | undefined {
  const map = new Map<string, string>();
  for (const r of layout.regions) {
    map.set(r.id, r.id);
    for (const m of r.members ?? []) map.set(m, r.id);
  }
  for (const t of layout.tufts) if (!map.has(t.id)) map.set(t.id, t.region);
  return (id) => map.get(id);
}

/** Places hubs on corridor junctions and routes their runners (spec 6.2). Deterministic. */
export function routeRhizome(layout: CanopyLayout, hubsIn: readonly HubInput[]): RhizomeLayout {
  const { verts, corners, dijkstra, walk } = buildGraph(layout);
  const R = layout.params.bedRadius;
  const index = new Map(layout.regions.map((r, i) => [r.id, i]));
  const resolve = regionResolver(layout);
  const junctions = [...verts.values()].filter((v) => v.cells.size >= 3 && Math.hypot(v.p[0], v.p[1]) < R * 0.97).sort((a, b) => (a.k < b.k ? -1 : 1));
  const taken = new Set<string>();
  const load = new Map<string, number>();
  const hubs: PlacedHub[] = [];
  const roots: RhizomeLayout["roots"] = [];
  const runners: RhizomeLayout["runners"] = [];
  const dropped: string[] = [];
  const order = [...hubsIn].sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const h of order) {
    const cells = [...new Set(h.regions.map(resolve).filter((id): id is string => id !== undefined))].map((id) => index.get(id)!).sort((a, b) => a - b);
    if (!cells.length) {
      dropped.push(h.id);
      continue;
    }
    let best: Vertex | null = null;
    let bestCost = Infinity;
    let bestEnds: string[] = [];
    for (const j of junctions) {
      if (taken.has(j.k)) continue;
      const { dist } = dijkstra(j.k);
      let cost = 0;
      const ends = cells.map((ci) => {
        let e = corners[ci]![0]!;
        let d = Infinity;
        for (const c of corners[ci]!) {
          const dc = dist.get(c) ?? Infinity;
          if (dc < d) [e, d] = [c, dc];
        }
        cost += d;
        return e;
      });
      if (cost < bestCost) [best, bestCost, bestEnds] = [j, cost, ends];
    }
    if (!best || !Number.isFinite(bestCost)) {
      dropped.push(h.id);
      continue;
    }
    taken.add(best.k);
    const w = h.weight ?? 1;
    hubs.push({ id: h.id, label: h.label, at: best.p, weight: w, regions: cells.map((ci) => layout.regions[ci]!.id) });
    bestEnds.forEach((end, n) => {
      const path = walk(best.k, end);
      for (let i = 0; i + 1 < path.length; i++) {
        const [a, b] = [path[i]!, path[i + 1]!];
        const id = a < b ? `${a}|${b}` : `${b}|${a}`;
        load.set(id, (load.get(id) ?? 0) + w);
      }
      const region = layout.regions[cells[n]!]!;
      roots.push({ a: verts.get(end)!.p, b: region.c, load: w, region: region.id });
      runners.push({ hub: h.id, region: region.id, points: [region.c, ...path.map((k) => verts.get(k)!.p)] });
    });
  }
  const strands = [...load]
    .sort((x, y) => (x[0] < y[0] ? -1 : 1))
    .map(([id, l]) => {
      const [a, b] = id.split("|") as [string, string];
      return { a: verts.get(a)!.p, b: verts.get(b)!.p, load: l };
    });
  return { hubs, strands, roots, runners, dropped };
}

/** Corridor routes between regions, for drawing links below ground (spec 6.3). */
export function corridorGraph(layout: CanopyLayout): CorridorGraph {
  const { verts, corners, dijkstra, walk } = buildGraph(layout);
  const index = new Map(layout.regions.map((r, i) => [r.id, i]));
  const resolve = regionResolver(layout);
  return {
    route(from, to) {
      const ra = resolve(from);
      const rb = resolve(to);
      if (ra === undefined || rb === undefined) return null;
      const A = layout.regions[index.get(ra)!]!;
      const B = layout.regions[index.get(rb)!]!;
      if (A === B) return [A.c];
      // The pair of corners with the shortest corridor between them.
      let best: [string, string] | null = null;
      let bd = Infinity;
      for (const ca of corners[index.get(ra)!]!) {
        const { dist } = dijkstra(ca);
        for (const cb of corners[index.get(rb)!]!) {
          const d = dist.get(cb) ?? Infinity;
          if (d < bd) [best, bd] = [[ca, cb], d];
        }
      }
      if (!best) return null;
      const path = walk(best[0], best[1]).reverse();
      return [A.c, ...path.map((k) => verts.get(k)!.p), B.c];
    },
  };
}
