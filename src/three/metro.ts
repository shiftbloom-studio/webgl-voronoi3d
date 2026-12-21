// SPDX-License-Identifier: MIT
//
// Draws the metro: tunnels, lines and stations as flat bands on the ground, one mesh each, so the number of links
// never adds a draw call.

import * as THREE from "three";
import type { Vec2 } from "../core/geometry.js";
import type { MetroLayout } from "../core/metro.js";
import type { CanopyLayout } from "../core/types.js";
import type { Theme } from "./theme.js";

export interface MetroBuffers {
  group: THREE.Group;
  /** Height of the lines, in world units. */
  y: number;
  /** Radius of a station in world units. */
  r: number;
  colors: Map<string, string>;
  /** `lit`: the lines in full colour (null for all of them), the others step back. `depth`: the depth dial, 0..1. `veil`: how far the lens is open, 0..1. */
  paint(lit: ReadonlySet<string> | null, depth: number, veil?: number): void;
}

/** Collects flat triangles, each vertex with its colour group. */
class Bands {
  readonly pos: number[] = [];
  readonly ranges: { from: number; to: number }[] = [];
  begin() {
    this.ranges.push({ from: this.pos.length / 3, to: 0 });
  }
  end() {
    this.ranges[this.ranges.length - 1]!.to = this.pos.length / 3;
  }
  private tri(a: Vec2, b: Vec2, c: Vec2, y: number) {
    this.pos.push(a[0], y, a[1], b[0], y, b[1], c[0], y, c[1]);
  }
  /** A band of width `w` along the points, its ends round. */
  band(points: readonly Vec2[], w: number, y: number) {
    const pts = points.filter((p, i) => !i || Math.hypot(p[0] - points[i - 1]![0], p[1] - points[i - 1]![1]) > 1e-6);
    const h = w / 2;
    if (pts.length < 2) {
      if (pts[0]) this.cap(pts[0], 0, Math.PI * 2, h, y);
      return;
    }
    const dirs = pts.slice(1).map((p, i) => Math.atan2(p[1] - pts[i]![1], p[0] - pts[i]![0]));
    const sides = pts.map((p, i): [Vec2, Vec2] => {
      const a = dirs[Math.max(0, i - 1)]!;
      const b = dirs[Math.min(dirs.length - 1, i)]!;
      const half = Math.atan2(Math.sin(b - a), Math.cos(b - a)) / 2;
      const m = a + half + Math.PI / 2;
      const l = h / Math.max(0.5, Math.cos(half));
      return [
        [p[0] + Math.cos(m) * l, p[1] + Math.sin(m) * l],
        [p[0] - Math.cos(m) * l, p[1] - Math.sin(m) * l],
      ];
    });
    for (let i = 0; i + 1 < sides.length; i++) {
      const [a, b] = sides[i]!;
      const [c, d] = sides[i + 1]!;
      this.tri(a, c, b, y);
      this.tri(b, c, d, y);
    }
    this.cap(pts[0]!, dirs[0]! + Math.PI / 2, Math.PI, h, y);
    this.cap(pts[pts.length - 1]!, dirs[dirs.length - 1]! - Math.PI / 2, Math.PI, h, y);
  }
  private cap(c: Vec2, from: number, turn: number, r: number, y: number) {
    const n = Math.ceil(turn / 0.35);
    const at = (k: number): Vec2 => [c[0] + Math.cos(from + (turn * k) / n) * r, c[1] + Math.sin(from + (turn * k) / n) * r];
    for (let k = 0; k < n; k++) this.tri(c, at(k + 1), at(k), y);
  }
  mesh(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(this.pos.length).fill(1), 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    m.frustumCulled = false;
    return m;
  }
}

export function metroBuffers(layout: CanopyLayout, net: MetroLayout, theme: Theme, own: ReadonlyMap<string, string>): MetroBuffers {
  const y = -layout.params.trunk;
  const group = new THREE.Group();
  const colors = new Map(net.lines.map((l) => [l.id, own.get(l.id) ?? theme.lines[l.rank % theme.lines.length] ?? theme.runner]));

  const under = new Bands();
  under.begin();
  for (const t of net.tunnels) under.band([t.a, t.b], t.width, y + 0.1);
  under.end();
  const over = new Bands();
  // Each line lies on a thin edge in the colour of the tunnel, so a crossing shows which line passes over which.
  const level = (i: number) => y + 0.2 + i * 0.02;
  net.lines.forEach((l, i) => {
    for (const edge of [true, false]) {
      over.begin();
      over.band(l.points, l.width + (edge ? 0.5 : 0), level(i) + (edge ? 0 : 0.01));
      over.end();
    }
  });
  const top = level(2 * net.lines.length) + 0.1;
  // Stations keep their size on screen readable on a sparse map and small on a dense one.
  const r = Math.min(1.25, Math.max(0.75, 7.5 / Math.sqrt(Math.max(1, net.stations.length))));
  const stops = new Bands();
  for (const s of net.stations) {
    const k = s.lines.length ? r : r * 0.55;
    for (const edge of [true, false]) {
      stops.begin();
      stops.band(s.bar, 2 * k * (edge ? 1 : 0.64), top + (edge ? 0 : 0.02));
      stops.end();
    }
  }
  const [tunnels, lines, stations] = [under.mesh(), over.mesh(), stops.mesh()];
  group.add(tunnels, lines, stations);

  const fill = (mesh: THREE.Mesh, range: { from: number; to: number }, c: THREE.Color) => {
    const a = mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    for (let i = range.from; i < range.to; i++) a.setXYZ(i, c.r, c.g, c.b);
    a.needsUpdate = true;
  };
  const lift = (mesh: THREE.Mesh, range: { from: number; to: number }, h: number) => {
    const a = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    if (Math.abs(a.getY(range.from) - h) < 1e-6) return;
    for (let i = range.from; i < range.to; i++) a.setY(i, h);
    a.needsUpdate = true;
  };
  const ground = new THREE.Color(theme.footprint);
  const tunnel = ground.clone().lerp(new THREE.Color(theme.trunk), 0.15);
  const c = new THREE.Color();
  let done = "";
  return {
    group,
    y: top,
    r,
    colors,
    paint(lit, depth, veil = 0) {
      const key = `${depth.toFixed(3)}|${veil.toFixed(3)}|${lit ? net.lines.map((l) => (lit.has(l.id) ? 1 : 0)).join("") : "*"}`;
      if (key === done) return;
      done = key;
      // Seen from above, through the gaps, the map stays a hint, and more so around an open lens.
      const far = (0.5 + 0.3 * veil) * (1 - depth);
      fill(tunnels, under.ranges[0]!, c.copy(tunnel).lerp(ground, far));
      net.lines.forEach((l, i) => {
        const quiet = lit && !lit.has(l.id) ? 0.8 : 0;
        // A line in full colour runs over every quiet one, so it is never cut at a crossing.
        const h = level(lit && !quiet ? i + net.lines.length : i);
        lift(lines, over.ranges[2 * i]!, h);
        lift(lines, over.ranges[2 * i + 1]!, h + 0.01);
        fill(lines, over.ranges[2 * i]!, c.copy(tunnel).lerp(ground, far));
        fill(lines, over.ranges[2 * i + 1]!, c.set(colors.get(l.id)!).lerp(tunnel, Math.max(quiet, far)));
      });
      net.stations.forEach((s, i) => {
        const on = !lit || s.lines.some((id) => lit.has(id));
        fill(stations, stops.ranges[2 * i]!, c.set(theme.ink).lerp(tunnel, Math.max(on ? 0 : 0.72, far)));
        fill(stations, stops.ranges[2 * i + 1]!, c.set(theme.heart).lerp(tunnel, Math.max(on ? 0 : 0.4, far)));
      });
    },
  };
}
