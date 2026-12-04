// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { type Vec2, contains, corridorGraph, layoutCanopy, routeRhizome } from "../src/index.js";
import { grove, measure } from "./fixtures/grove.js";

const data = grove(7);
const layout = layoutCanopy(data, { width: 1112, height: 792 }, measure);

/** Proper crossing of two segments (shared endpoints do not count). */
function crosses(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const near = (p: Vec2, q: Vec2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6;
  if (near(a, c) || near(a, d) || near(b, c) || near(b, d)) return false;
  const o = (p: Vec2, q: Vec2, r: Vec2) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

describe("rhizome routing (6.2)", () => {
  const net = routeRhizome(layout, data.hubs);

  it("places hubs on distinct junctions inside the bed", () => {
    expect(net.hubs.length).toBeGreaterThan(0);
    const keys = new Set(net.hubs.map((h) => `${h.at[0].toFixed(4)},${h.at[1].toFixed(4)}`));
    expect(keys.size).toBe(net.hubs.length);
    for (const h of net.hubs) expect(Math.hypot(h.at[0], h.at[1])).toBeLessThan(layout.params.bedRadius * 0.97);
    expect(net.hubs.length + net.dropped.length).toBe(data.hubs.length);
  });

  it("is planar: no two strands cross", () => {
    const s = net.strands;
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) expect(crosses(s[i]!.a, s[i]!.b, s[j]!.a, s[j]!.b)).toBe(false);
  });

  it("bundles: shared stretches are drawn once with the summed load", () => {
    const ids = net.strands.map((x) => [x.a, x.b].map((p) => p.map((v) => v.toFixed(5)).join(",")).sort().join("|"));
    expect(new Set(ids).size).toBe(ids.length);
    const heaviest = Math.max(...net.hubs.map((h) => h.weight));
    expect(Math.max(...net.strands.map((x) => x.load))).toBeGreaterThanOrEqual(heaviest);
  });

  it("roots end at the trunk base, inside their region", () => {
    for (const r of net.roots) {
      const region = layout.regions.find((x) => x.id === r.region)!;
      expect(r.b).toEqual(region.c);
      expect(contains(region.cell, r.b)).toBe(true);
    }
  });

  it("keeps each runner whole: trunk base, its root, then strands only, to the hub's junction", () => {
    const key = (p: Vec2) => p.map((v) => v.toFixed(5)).join(",");
    const strands = new Set(net.strands.map((x) => [key(x.a), key(x.b)].sort().join("|")));
    expect(net.runners.length).toBe(net.roots.length);
    for (const run of net.runners) {
      const region = layout.regions.find((x) => x.id === run.region)!;
      const hub = net.hubs.find((h) => h.id === run.hub)!;
      expect(run.points[0]).toEqual(region.c);
      expect(key(run.points.at(-1)!)).toBe(key(hub.at));
      expect(hub.regions).toContain(run.region);
      for (let i = 1; i + 1 < run.points.length; i++) expect(strands.has([key(run.points[i]!), key(run.points[i + 1]!)].sort().join("|"))).toBe(true);
    }
  });

  it("resolves topics and drops hubs that reach no region", () => {
    const out = routeRhizome(layout, [
      { id: "a", label: "a", regions: ["library/reading", "garden"], weight: 2 },
      { id: "b", label: "b", regions: ["nowhere"] },
    ]);
    expect(out.hubs.map((h) => h.id)).toEqual(["a"]);
    expect(out.hubs[0]!.regions.sort()).toEqual(["garden", "library"]);
    expect(out.dropped).toEqual(["b"]);
  });

  it("drops the lightest hubs when junctions run out", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ id: `h${i}`, label: `h${i}`, regions: ["home"], weight: 200 - i }));
    const out = routeRhizome(layout, many);
    expect(out.dropped.length).toBeGreaterThan(0);
    const placed = new Set(out.hubs.map((h) => h.id));
    for (const d of out.dropped) for (const p of placed) expect(Number(d.slice(1))).toBeGreaterThan(Number(p.slice(1)));
  });

  it("is deterministic", () => {
    expect(routeRhizome(layout, [...data.hubs].reverse())).toEqual(net);
  });
});

describe("corridor routes", () => {
  const g = corridorGraph(layout);

  it("runs from trunk base to trunk base along the corridors", () => {
    const path = g.route("garden", "studio")!;
    const garden = layout.regions.find((r) => r.id === "garden")!;
    const studio = layout.regions.find((r) => r.id === "studio")!;
    expect(path[0]).toEqual(garden.c);
    expect(path.at(-1)).toEqual(studio.c);
    expect(path.length).toBeGreaterThanOrEqual(3);
  });

  it("stays in one place inside one region, and knows nothing of unknown ids", () => {
    expect(g.route("library/reading", "library/quotes")).toHaveLength(1);
    expect(g.route("library", "nowhere")).toBeNull();
  });
});
