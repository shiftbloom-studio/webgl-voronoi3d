// SPDX-License-Identifier: MIT
//
// The metro below ground: what regions share, drawn as an underground map. A line is a shared thing (a person, a
// tool, a topic), its stations are the quarters it touches, its thickness is the number of links it stands for.
// One line per link would be a tangle long before a memory is large, so links are never drawn one by one: they
// add up on lines, and everything without a line of its own adds up in the tunnels the lines run through.
//
// Stations snap to an octilinear grid under their quarter, lines are routed over that grid one after the other
// (heaviest first, sharing tracks is cheap, bends and foreign stations are dear), and lines on the same track run
// side by side in an order that lets them part without crossing.

import type { Vec2 } from "./geometry.js";
import { contains } from "./geometry.js";
import type { CanopyLayout, HubInput, LinkInput } from "./types.js";

export interface MetroStation {
  /** The topic it lies under, or the region where that has no topics. */
  id: string;
  /** Top-level region. */
  region: string;
  label: string;
  at: Vec2;
  /** The bar across the lines that stop here; both ends are the same point where only one does. */
  bar: [Vec2, Vec2];
  /** Ids of the drawn lines that stop here. */
  lines: string[];
  /** Links that start or end here, drawn as a line or not. */
  links: number;
}

export interface MetroLine {
  /** Hub id. */
  id: string;
  label: string;
  /** Place in the order of weight: 0 is the heaviest. Picks the default colour. */
  rank: number;
  /** Links it stands for. */
  links: number;
  /** Station ids in the order of the ride. */
  stations: string[];
  /** The drawn track, bends rounded. */
  points: Vec2[];
  width: number;
}

/** A stretch of tunnel: every line and every other link that runs through it. */
export interface MetroTunnel {
  a: Vec2;
  b: Vec2;
  width: number;
  links: number;
}

export interface MetroLayout {
  stations: MetroStation[];
  lines: MetroLine[];
  tunnels: MetroTunnel[];
  /** Hubs without a line of their own: their links run in the tunnels. Heaviest first. */
  bundled: string[];
  /** Hubs that touch fewer than two stations: nothing to connect. */
  dropped: string[];
  /** Links the map stands for in all. */
  links: number;
  /** Per top-level region: the spot for its title that is furthest from every track, and the room around it. */
  titles: Record<string, { at: Vec2; r: number }>;
}

export interface MetroOptions {
  /** Hubs drawn as lines of their own, by weight. The others are bundled. Default 14. */
  maxLines?: number;
  /** Hubs that get a line whatever they weigh, e.g. the selected one. */
  always?: readonly string[];
}

/** The eight directions, counter-clockwise from +x. */
const DIRS: [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
/** Cost of a turn by k x 45 degrees, in grid steps. */
const TURN = [0, 0.35, 1.1, 4, Infinity];
/** Lines side by side on one track before another track is cheaper. */
const FULL = 5;

interface Stop {
  id: string;
  region: string;
  label: string;
  want: Vec2;
  v: number;
  links: number;
}

/** Lays out the metro. Deterministic: the same input gives the same map. */
export function routeMetro(layout: CanopyLayout, hubs: readonly HubInput[], links: readonly LinkInput[] = [], options: MetroOptions = {}): MetroLayout {
  const R = layout.params.bedRadius;
  const stops: Stop[] = [];
  const stopOf = new Map<string, number>();
  // Every id that can be named (district, quarter, building, folded region, node) resolves to a stop.
  const tuftStop = new Map<string, number>();
  for (const r of layout.regions) {
    const mine = layout.tufts.filter((t) => t.region === r.id);
    const add = (id: string, label: string, want: Vec2) => stops.push({ id, region: r.id, label, want, v: -1, links: 0 }) - 1;
    for (const t of mine) {
      const k = t.id === r.id ? add(r.id, r.label, t.crown.c) : add(t.id, t.label, t.crown.c);
      tuftStop.set(t.id, k);
      stopOf.set(t.id, k);
    }
    // A region named as a whole stops under its middle, unless it is a quarter itself (a folded region is one).
    if (!stopOf.has(r.id)) stopOf.set(r.id, add(r.id, r.label, r.c));
    for (const m of r.members ?? []) if (!stopOf.has(m)) stopOf.set(m, stopOf.get(r.id)!);
  }
  for (const b of layout.buildings) stopOf.set(b.id, tuftStop.get(b.tuft)!);
  const nodeStop = new Map<string, number>();
  for (const id in layout.nodeRegion) {
    const s = stopOf.get(layout.nodeRegion[id]!);
    if (s !== undefined) nodeStop.set(id, s);
  }

  // Demand: per hub the links to each stop, and the links between nodes of different stops.
  const hubAt = new Map(hubs.map((h, i) => [h.id, i]));
  const touch: Map<number, number>[] = hubs.map(() => new Map());
  const flow = new Map<number, number>();
  const S = stops.length;
  const between = (a: number, b: number, n: number) => {
    if (a === b) return;
    const k = a < b ? a * S + b : b * S + a;
    flow.set(k, (flow.get(k) ?? 0) + n);
  };
  let total = 0;
  for (const l of links) {
    const w = l.weight ?? 1;
    const h = hubAt.get(l.source) ?? hubAt.get(l.target);
    if (h !== undefined) {
      const s = nodeStop.get(hubAt.has(l.source) ? l.target : l.source);
      if (s === undefined) continue;
      touch[h]!.set(s, (touch[h]!.get(s) ?? 0) + w);
      total += w;
      continue;
    }
    const a = nodeStop.get(l.source);
    const b = nodeStop.get(l.target);
    if (a === undefined || b === undefined) continue;
    total += w;
    between(a, b, w);
  }
  hubs.forEach((h, i) => {
    const seen = touch[i]!;
    const linked = new Set([...seen.keys()].map((s) => stops[s]!.region));
    const extra = [...new Set(h.regions.map((r) => stopOf.get(r)).filter((s): s is number => s !== undefined))].filter((s) => !seen.has(s) && !(stops[s]!.id === stops[s]!.region && linked.has(stops[s]!.region)));
    // A region the links say nothing about counts with its share of the hub's weight.
    const each = seen.size ? 1 : (h.weight ?? h.regions.length) / Math.max(1, extra.length);
    for (const s of extra) {
      seen.set(s, each);
      total += each;
    }
  });
  const weight = hubs.map((_, i) => [...touch[i]!.values()].reduce((s, x) => s + x, 0));
  hubs.forEach((_, i) => {
    for (const [s, n] of touch[i]!) stops[s]!.links += n;
  });
  for (const [k, n] of flow) {
    stops[Math.floor(k / S)]!.links += n;
    stops[k % S]!.links += n;
  }
  const byWeight = hubs.map((_, i) => i).sort((a, b) => weight[b]! - weight[a]! || (hubs[a]!.id < hubs[b]!.id ? -1 : 1));
  const riding = byWeight.filter((i) => touch[i]!.size >= 2);
  const dropped = byWeight.filter((i) => touch[i]!.size < 2).map((i) => hubs[i]!.id);
  const always = new Set(options.always ?? []);
  const max = options.maxLines ?? 14;
  const named = riding.filter((i, k) => k < max || always.has(hubs[i]!.id));
  const drawn = new Set(named);
  const bundled = riding.filter((i) => !drawn.has(i));

  const used = stops.map((s, i) => ({ s, i })).filter(({ s }) => s.links > 0);
  const empty: MetroLayout = { stations: [], lines: [], tunnels: [], bundled: bundled.map((i) => hubs[i]!.id), dropped, links: total, titles: {} };
  if (used.length < 2) return { ...empty, titles: titleSpots(layout, []) };

  // ---------------------------------------------------------------- the grid
  const g = Math.min(9, Math.max(3.6, (R * Math.sqrt(Math.PI / used.length)) / 2.5));
  const half = Math.floor((R * 0.95) / g);
  const W = 2 * half + 1;
  const pos = (v: number): Vec2 => [((v % W) - half) * g, (Math.floor(v / W) - half) * g];
  const N = W * W;
  const open = new Uint8Array(N);
  /** Extra cost of a vertex: tracks keep clear of where the region's title lies. */
  const dear = new Float64Array(N);
  for (let v = 0; v < N; v++) {
    const q = pos(v);
    if (Math.hypot(q[0], q[1]) <= R * 0.95) open[v] = 1;
  }
  for (const r of layout.regions)
    for (let v = 0; v < N; v++) {
      const q = pos(v);
      if (open[v] && Math.hypot(q[0] - r.c[0], q[1] - r.c[1]) < Math.min(r.titleDisc * 0.8, r.r * 0.7)) dear[v] = 1.3;
    }
  const next = (v: number, d: number): number => {
    const x = (v % W) + DIRS[d]![0];
    const y = Math.floor(v / W) + DIRS[d]![1];
    if (x < 0 || y < 0 || x >= W || y >= W) return -1;
    const n = y * W + x;
    return open[n] ? n : -1;
  };
  const edge = (a: number, b: number) => (a < b ? a * N + b : b * N + a);

  // Stations: the busiest first, each on the free grid point nearest to the middle of its quarter, one step clear
  // of every other station as long as there is room.
  const station = new Int32Array(N).fill(-1);
  for (const { s, i } of [...used].sort((a, b) => b.s.links - a.s.links || (a.s.id < b.s.id ? -1 : 1))) {
    for (const clear of [1, 0]) {
      let best = -1;
      let bd = Infinity;
      for (let v = 0; v < N; v++) {
        if (!open[v] || station[v] !== -1) continue;
        const q = pos(v);
        const d = Math.hypot(q[0] - s.want[0], q[1] - s.want[1]);
        if (d >= bd || (clear && d > 3.2 * g)) continue;
        if (clear && DIRS.some((_, k) => next(v, k) >= 0 && station[next(v, k)] !== -1)) continue;
        [best, bd] = [v, d];
      }
      if (best >= 0) {
        s.v = best;
        station[best] = i;
        break;
      }
    }
  }

  // ---------------------------------------------------------------- the lines
  const lanes = new Map<number, number[]>();
  const heap = new Heap();
  const dist = new Float64Array(N * 8);
  const from = new Int32Array(N * 8);
  /** Cheapest way over the grid between two stations, as grid points after the first. State: point and heading. */
  const ride = (a: number, b: number, heading: number, own: Set<number>): { path: number[]; heading: number } | null => {
    dist.fill(Infinity);
    heap.clear();
    const goal = pos(b);
    const ahead = (v: number) => {
      const q = pos(v);
      const dx = Math.abs(q[0] - goal[0]) / g;
      const dy = Math.abs(q[1] - goal[1]) / g;
      return (Math.max(dx, dy) + 0.414 * Math.min(dx, dy)) * 0.6;
    };
    const step = (v: number, d: number, base: number, turn: number, prev: number) => {
      const n = next(v, d);
      if (n < 0) return;
      const k = edge(v, n);
      const load = lanes.get(k)?.length ?? 0;
      let c = (d % 2 ? 1.414 : 1) * (load ? 0.6 : 1) + turn + dear[n]!;
      if (load >= FULL) c += (load - FULL + 1) * 0.9;
      if (own.has(k)) c += 5;
      if (n !== b && station[n] !== -1) c += 7;
      if (d % 2) {
        // The other diagonal of the same square: two tracks would cross without a point to do it on.
        const o = lanes.get(edge(next(v, (d + 7) % 8), next(v, (d + 1) % 8)));
        if (o?.length) c += 3;
      }
      const s = n * 8 + d;
      if (base + c < dist[s]! - 1e-12) {
        dist[s] = base + c;
        from[s] = prev;
        heap.push(base + c + ahead(n), s);
      }
    };
    for (let d = 0; d < 8; d++) {
      const t = heading < 0 ? 0 : TURN[turnOf(heading, d)]!;
      if (t < Infinity) step(a, d, 0, t, -1);
    }
    for (;;) {
      const s = heap.pop();
      if (s < 0) return null;
      const v = s >> 3;
      const d = s & 7;
      if (v === b) {
        const path: number[] = [];
        for (let x = s; x !== -1; x = from[x]!) path.push(x >> 3);
        return { path: path.reverse(), heading: d };
      }
      const base = dist[s]!;
      for (let e = 0; e < 8; e++) {
        const t = TURN[turnOf(d, e)]!;
        if (t < Infinity) step(v, e, base, t, s);
      }
    }
  };
  const tracks: { hub: number; stops: number[]; path: number[] }[] = [];
  for (const i of named) {
    const order = tour([...touch[i]!.keys()].filter((s) => stops[s]!.v >= 0), stops);
    if (order.length < 2) {
      // More stations than the map has room for: what is left of this line is no line.
      drawn.delete(i);
      bundled.push(i);
      continue;
    }
    const path = [stops[order[0]!]!.v];
    const own = new Set<number>();
    let heading = -1;
    for (let k = 1; k < order.length; k++) {
      const leg = ride(path[path.length - 1]!, stops[order[k]!]!.v, heading, own);
      if (!leg) continue;
      for (const v of leg.path) {
        own.add(edge(path[path.length - 1]!, v));
        path.push(v);
      }
      heading = leg.heading;
    }
    if (path.length < 2) {
      drawn.delete(i);
      bundled.push(i);
      continue;
    }
    const t = tracks.push({ hub: i, stops: order, path }) - 1;
    for (const k of own) (lanes.get(k) ?? lanes.set(k, []).get(k)!).push(t);
  }

  // ---------------------------------------------------------------- everything else, in the tunnels
  for (const i of bundled) {
    const on = tour([...touch[i]!.keys()], stops);
    // A hub's links ride from stop to stop like a line would.
    for (let k = 1; k < on.length; k++) between(on[k - 1]!, on[k]!, Math.max(touch[i]!.get(on[k - 1]!)!, touch[i]!.get(on[k]!)!));
  }
  const rest = new Map<number, number>();
  const sources = new Map<number, [number, number][]>();
  for (const [k, n] of flow) {
    const a = Math.floor(k / S);
    (sources.get(a) ?? sources.set(a, []).get(a)!).push([k % S, n]);
  }
  const d1 = new Float64Array(N);
  const p1 = new Int32Array(N);
  for (const [a, list] of sources) {
    const root = stops[a]!.v;
    if (root < 0) continue;
    d1.fill(Infinity);
    d1[root] = 0;
    p1[root] = -1;
    heap.clear();
    heap.push(0, root);
    for (let v = heap.pop(); v >= 0; v = heap.pop()) {
      for (let d = 0; d < 8; d++) {
        const n = next(v, d);
        if (n < 0) continue;
        const k = edge(v, n);
        const c = d1[v]! + (d % 2 ? 1.414 : 1) * (lanes.has(k) ? 0.4 : rest.has(k) ? 0.55 : 1) + dear[n]! + (station[n] !== -1 && !lanes.has(k) ? 0.6 : 0);
        if (c < d1[n]! - 1e-12) {
          d1[n] = c;
          p1[n] = v;
          heap.push(c, n);
        }
      }
    }
    for (const [b, n] of list) for (let v = stops[b]!.v; v >= 0 && p1[v]! >= 0; v = p1[v]!) rest.set(edge(v, p1[v]!), (rest.get(edge(v, p1[v]!)) ?? 0) + n);
  }

  // ---------------------------------------------------------------- lanes
  for (const [k, list] of lanes) {
    const a = Math.floor(k / N);
    const b = k % N;
    list.sort((i, j) => side(tracks[i]!.path, tracks[j]!.path, a, b, W) || i - j);
  }
  const heaviest = Math.max(1e-9, ...tracks.map((t) => weight[t.hub]!));
  let widths = tracks.map((t) => 0.6 + 1.5 * Math.sqrt(weight[t.hub]! / heaviest));
  let gap = 0.42;
  // Neighbouring diagonal tracks are 0.7 of a step apart: the widest bundle has to stay inside that.
  let widest = 0;
  for (const list of lanes.values()) widest = Math.max(widest, list.reduce((s, t) => s + widths[t]!, gap * (list.length - 1)));
  const squeeze = Math.min(1, (g * 0.62) / Math.max(widest, 1e-9));
  widths = widths.map((w) => w * squeeze);
  gap *= squeeze;
  const bundle = (list: readonly number[]) => list.reduce((s, t) => s + widths[t]!, gap * Math.max(0, list.length - 1));
  /** How far a line runs to the left of the middle of a track, seen from its lower grid point to its higher one. */
  const offset = (k: number, t: number): number => {
    const list = lanes.get(k)!;
    let x = -bundle(list) / 2;
    for (const o of list) {
      if (o === t) return x + widths[o]! / 2;
      x += widths[o]! + gap;
    }
    return 0;
  };
  const drawnAt = new Map<number, Vec2[]>();
  const lines = tracks.map((t, i): MetroLine => {
    const seg = (k: number) => {
      const a = t.path[k]!;
      const b = t.path[k + 1]!;
      const [A, B] = [pos(a), pos(b)];
      const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
      const u: Vec2 = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
      const o = offset(edge(a, b), i) * (a < b ? 1 : -1);
      const at = (s: number): Vec2 => [A[0] + u[0] * s - u[1] * o, A[1] + u[1] * s + u[0] * o];
      return { u, len, at };
    };
    const n = t.path.length - 1;
    const points: Vec2[] = [];
    const mark = (v: number, q: Vec2) => {
      if (station[v] !== -1 && t.stops.includes(station[v]!)) (drawnAt.get(v) ?? drawnAt.set(v, []).get(v)!).push(q);
    };
    let cur = seg(0);
    points.push(cur.at(0));
    mark(t.path[0]!, cur.at(0));
    for (let k = 1; k < n; k++) {
      const nx = seg(k);
      // Tracks are left and entered a little off the grid point; between the two a curve takes the line over.
      const cut = g * 0.36;
      const a = cur.at(cur.len - cut);
      const b = nx.at(cut);
      const pull = Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.42;
      const bend = Math.abs(cur.u[0] * nx.u[1] - cur.u[1] * nx.u[0]) > 1e-9 || Math.hypot(cur.at(cur.len)[0] - nx.at(0)[0], cur.at(cur.len)[1] - nx.at(0)[1]) > 1e-6;
      const curve = (s: number): Vec2 => {
        const r = 1 - s;
        const f = (x: 0 | 1) => r * r * r * a[x] + 3 * r * r * s * (a[x] + cur.u[x] * pull) + 3 * r * s * s * (b[x] - nx.u[x] * pull) + s * s * s * b[x];
        return [f(0), f(1)];
      };
      if (bend) for (let s = 0; s <= 8; s++) points.push(curve(s / 8));
      mark(t.path[k]!, bend ? curve(0.5) : cur.at(cur.len));
      cur = nx;
    }
    points.push(cur.at(cur.len));
    mark(t.path[n]!, cur.at(cur.len));
    const h = hubs[t.hub]!;
    return { id: h.id, label: h.label, rank: i, links: weight[t.hub]!, stations: t.stops.map((s) => stops[s]!.id), points, width: widths[i]! };
  });

  const most = Math.max(1e-9, ...rest.values());
  const tunnels: MetroTunnel[] = [...new Set([...lanes.keys(), ...rest.keys()])]
    .sort((a, b) => a - b)
    .map((k) => {
      const list = lanes.get(k) ?? [];
      const n = rest.get(k) ?? 0;
      const w = (list.length ? bundle(list) + 0.9 : 0.5) + (n ? 2.2 * Math.sqrt(n / most) : 0);
      return { a: pos(Math.floor(k / N)), b: pos(k % N), width: Math.min(g * 0.8, w), links: n + list.reduce((s, t) => s + weight[tracks[t]!.hub]!, 0) };
    });

  const stations = used
    .filter(({ s }) => s.v >= 0)
    .map(({ s, i }): MetroStation => {
      const at = pos(s.v);
      const marks = drawnAt.get(s.v) ?? [at];
      let bar: [Vec2, Vec2] = [marks[0]!, marks[0]!];
      let far = 0;
      for (const a of marks)
        for (const b of marks) {
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
          if (d > far + 1e-9) [bar, far] = [[a, b], d];
        }
      return { id: s.id, region: s.region, label: s.label, at, bar, lines: tracks.filter((t) => t.stops.includes(i)).map((t) => hubs[t.hub]!.id), links: s.links };
    });
  return { stations, lines, tunnels, bundled: bundled.map((i) => hubs[i]!.id), dropped, links: total, titles: titleSpots(layout, tunnels) };
}

const turnOf = (a: number, b: number) => {
  const d = Math.abs(a - b);
  return d > 4 ? 8 - d : d;
};

/** The order a line visits its stops in: nearest neighbour from the outermost one, then every swap that shortens it. */
function tour(ids: number[], stops: readonly Stop[]): number[] {
  if (ids.length < 3) return [...ids].sort((a, b) => a - b);
  const d = (a: number, b: number) => Math.hypot(stops[a]!.want[0] - stops[b]!.want[0], stops[a]!.want[1] - stops[b]!.want[1]);
  const sorted = [...ids].sort((a, b) => a - b);
  const left = new Set(sorted);
  let cur = sorted.reduce((a, b) => (Math.hypot(...stops[b]!.want) > Math.hypot(...stops[a]!.want) + 1e-9 ? b : a), sorted[0]!);
  const out = [cur];
  left.delete(cur);
  while (left.size) {
    const from = cur;
    const rest = [...left];
    cur = rest.reduce((a, b) => (d(from, b) < d(from, a) - 1e-9 ? b : a), rest[0]!);
    out.push(cur);
    left.delete(cur);
  }
  for (let round = 0, better = true; better && round < 20; round++) {
    better = false;
    for (let i = 0; i < out.length - 1; i++)
      for (let j = i + 1; j < out.length; j++) {
        const before = (i ? d(out[i - 1]!, out[i]!) : 0) + (j + 1 < out.length ? d(out[j]!, out[j + 1]!) : 0);
        const after = (i ? d(out[i - 1]!, out[j]!) : 0) + (j + 1 < out.length ? d(out[i]!, out[j + 1]!) : 0);
        if (after < before - 1e-9) {
          out.splice(i, j - i + 1, ...out.slice(i, j + 1).reverse());
          better = true;
        }
      }
  }
  return out;
}

/**
 * Which of two lines on the track from grid point a to b runs further to its right (lower offset): followed until
 * they part, first ahead, then behind, the one that turns right is on the right, so they part without crossing.
 */
function side(p: number[], q: number[], a: number, b: number, W: number): number {
  const locate = (path: number[]): [number, number] => {
    for (let k = 0; k + 1 < path.length; k++) {
      if (path[k] === a && path[k + 1] === b) return [k, 1];
      if (path[k] === b && path[k + 1] === a) return [k + 1, -1];
    }
    return [0, 1];
  };
  const [i, s] = locate(p);
  const [j, t] = locate(q);
  // Ahead: from b on; `f` flips the meaning of right when looking back from a.
  for (const [i0, si, j0, sj, f] of [[i + s, s, j + t, t, 1], [i, -s, j, -t, -1]] as const) {
    let [x, y]: [number, number] = [i0, j0];
    while (p[x] !== undefined && p[x] === q[y]) {
      const [n, m] = [p[x + si], q[y + sj]];
      if (n === undefined || m === undefined) break;
      if (n !== m) {
        const back = p[x - si]!;
        const turn = bend(back, p[x]!, n, W) - bend(back, p[x]!, m, W);
        if (turn) return turn * f;
        break;
      }
      x += si;
      y += sj;
    }
  }
  return 0;
}

/** Signed turn (radians, positive to the left) of the way a -> b -> c over the grid. */
function bend(a: number, b: number, c: number, W: number): number {
  const by = (u: number, v: number): Vec2 => [(v % W) - (u % W), Math.floor(v / W) - Math.floor(u / W)];
  const d = by(a, b);
  const e = by(b, c);
  return Math.atan2(d[0] * e[1] - d[1] * e[0], d[0] * e[0] + d[1] * e[1]);
}

/** Per region: where its title goes, as far as it can from every tunnel and from the edge of the footprint. */
function titleSpots(layout: CanopyLayout, tunnels: readonly MetroTunnel[]): MetroLayout["titles"] {
  const out: MetroLayout["titles"] = {};
  const far = (q: Vec2, a: Vec2, b: Vec2) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(q[0] - a[0] - dx * t, q[1] - a[1] - dy * t);
  };
  for (const r of layout.regions) {
    const edge = (q: Vec2) => Math.min(...r.poly.map((a, k) => far(q, a, r.poly[(k + 1) % r.poly.length]!)));
    const clear = (q: Vec2, room: number, enough: number) => {
      let d = room;
      for (const t of tunnels) if (d > enough) d = Math.min(d, far(q, t.a, t.b) - t.width / 2);
      return d;
    };
    // The heart always holds the title. Another spot does when the title's disc fits inside the footprint there, so
    // no two titles can meet, whatever the view.
    let best = { at: r.heart.c, r: clear(r.heart.c, edge(r.heart.c), 0) };
    const x0 = Math.min(...r.poly.map((q) => q[0]));
    const x1 = Math.max(...r.poly.map((q) => q[0]));
    const y0 = Math.min(...r.poly.map((q) => q[1]));
    const y1 = Math.max(...r.poly.map((q) => q[1]));
    for (let i = 1; i < 24; i++)
      for (let j = 1; j < 24; j++) {
        const q: Vec2 = [x0 + ((x1 - x0) * i) / 24, y0 + ((y1 - y0) * j) / 24];
        if (!contains(r.poly, q)) continue;
        const room = edge(q);
        if (room < r.titleDisc) continue;
        const d = clear(q, room, best.r);
        if (d > best.r) best = { at: q, r: d };
      }
    out[r.id] = best;
  }
  return out;
}

/** A binary heap of (key, value) pairs; equal keys come out by value, so routes never depend on insertion order. */
class Heap {
  private keys: number[] = [];
  private vals: number[] = [];
  clear() {
    this.keys.length = this.vals.length = 0;
  }
  private less(i: number, j: number) {
    return this.keys[i]! < this.keys[j]! || (this.keys[i] === this.keys[j] && this.vals[i]! < this.vals[j]!);
  }
  private swap(i: number, j: number) {
    [this.keys[i], this.keys[j]] = [this.keys[j]!, this.keys[i]!];
    [this.vals[i], this.vals[j]] = [this.vals[j]!, this.vals[i]!];
  }
  push(key: number, val: number) {
    let i = this.keys.push(key) - 1;
    this.vals.push(val);
    for (let up = (i - 1) >> 1; i > 0 && this.less(i, up); up = (i - 1) >> 1) {
      this.swap(i, up);
      i = up;
    }
  }
  /** The value with the smallest key, or -1 when empty. */
  pop(): number {
    const n = this.keys.length;
    if (!n) return -1;
    this.swap(0, n - 1);
    this.keys.pop();
    const out = this.vals.pop()!;
    for (let i = 0; ; ) {
      const l = 2 * i + 1;
      if (l >= n - 1) return out;
      const c = l + 1 < n - 1 && this.less(l + 1, l) ? l + 1 : l;
      if (!this.less(c, i)) return out;
      this.swap(i, c);
      i = c;
    }
  }
}
