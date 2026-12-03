// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { MORPH, bloomEase, checkGuarantees, cubicBezier, layoutCanopy, regrowOf, searchBoost } from "../src/index.js";
import { grove, measure } from "./fixtures/grove.js";

describe("morph timing", () => {
  it("bloom ease starts at 0, ends at 1 and overshoots a little on the way", () => {
    expect(bloomEase(0)).toBe(0);
    expect(bloomEase(1)).toBe(1);
    const samples = Array.from({ length: 101 }, (_, i) => bloomEase(i / 100));
    expect(Math.max(...samples)).toBeGreaterThan(1);
    expect(Math.max(...samples)).toBeLessThan(1.05);
  });

  it("matches a linear bezier", () => {
    const linear = cubicBezier(1 / 3, 1 / 3, 2 / 3, 2 / 3);
    for (const x of [0.1, 0.37, 0.5, 0.92]) expect(linear(x)).toBeCloseTo(x, 4);
  });

  it("regrows every leaf in the last stretch, most important first", () => {
    for (const rank of [0, 0.3, 1]) {
      expect(regrowOf(MORPH.duration - MORPH.regrow - 1, rank)).toBe(0);
      expect(regrowOf(MORPH.duration, rank)).toBe(1);
    }
    const mid = MORPH.duration - MORPH.regrow / 2;
    expect(regrowOf(mid, 1)).toBeGreaterThan(regrowOf(mid, 0));
  });
});

describe("query-driven areas", () => {
  const data = grove(7);

  it("boosts nothing for plain ids or no hits", () => {
    expect(searchBoost(data.regions, data.nodes, null)).toBeNull();
    expect(searchBoost(data.regions, data.nodes, new Map())).toBeNull();
    expect(searchBoost(data.regions, data.nodes, new Map([["no-such-node", 1]]))).toBeNull();
  });

  it("grows the regions with hits, the strongest most", () => {
    const inKitchen = data.nodes.filter((n) => n.region.startsWith("kitchen")).slice(0, 6);
    const inGarden = data.nodes.filter((n) => n.region.startsWith("garden")).slice(0, 2);
    const hits = new Map([...inKitchen.map((n) => [n.id, 1] as const), ...inGarden.map((n) => [n.id, 1] as const)]);
    const boost = searchBoost(data.regions, data.nodes, hits)!;
    expect(boost.get("kitchen")).toBeCloseTo(3);
    expect(boost.get("garden")!).toBeGreaterThan(1);
    expect(boost.get("garden")!).toBeLessThan(boost.get("kitchen")!);
    expect(boost.get("library")).toBe(1);
  });

  it("caps a boosted region at 40 % of the shares", () => {
    const hits = new Map(data.nodes.filter((n) => n.region.startsWith("library")).map((n) => [n.id, 1] as const));
    const boost = searchBoost(data.regions, data.nodes, hits, { k: 50 })!;
    const size = (id: string) => data.nodes.filter((n) => n.region === id || n.region.startsWith(`${id}/`)).length;
    const tops = data.regions.filter((r) => !r.parent);
    const total = tops.reduce((s, r) => s + size(r.id) * boost.get(r.id)!, 0);
    expect((size("library") * boost.get("library")!) / total).toBeLessThanOrEqual(0.4 + 1e-6);
  });

  it("a boosted layout still keeps every guarantee", () => {
    const hits = new Map(data.nodes.filter((n) => n.region.startsWith("kitchen")).map((n) => [n.id, 1] as const));
    const viewport = { width: 1112, height: 792 };
    const plain = layoutCanopy(data, viewport, measure);
    const boosted = layoutCanopy(data, viewport, measure, { areaBoost: searchBoost(data.regions, data.nodes, hits)!, previous: plain });
    const inradius = (l: typeof plain) => l.regions.find((x) => x.id === "kitchen")!.r;
    expect(inradius(boosted)).toBeGreaterThan(inradius(plain));
    expect(checkGuarantees(boosted)).toEqual([]);
  });
});
