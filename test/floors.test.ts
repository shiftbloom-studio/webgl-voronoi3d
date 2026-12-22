// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { checkGuarantees, layoutFloors, routeMetro } from "../src/index.js";
import { flooredCity } from "./fixtures/floors.js";
import { measure } from "./fixtures/grove.js";

const data = flooredCity(7);
const viewport = { width: 1112, height: 792 };
const { plan, floors } = layoutFloors(data, viewport, measure);

describe("floors", () => {
  it("draws every node on exactly one floor, its own", () => {
    const drawn = floors.map((f) => [...f.tufts, ...f.buildings].flatMap((on) => on.leaves.map((l) => l.node)));
    expect(drawn.flat().length).toBe(data.nodes.length);
    data.floors.forEach((f, i) => {
      expect(new Set(drawn[i])).toEqual(new Set(data.nodes.filter((n) => n.floor === f.id).map((n) => n.id)));
    });
  });

  it("keeps every region and topic in its place, and the guarantees on every floor", () => {
    for (const f of floors) {
      expect(f.regions.map((r) => r.poly)).toEqual(plan.regions.map((r) => r.poly));
      expect(f.tufts.map((t) => t.poly)).toEqual(plan.tufts.map((t) => t.poly));
      expect(checkGuarantees(f)).toEqual([]);
    }
  });
});

describe("metro", () => {
  const net = routeMetro(plan, data.hubs, data.links);

  it("accounts for every hub, and is the same map every time", () => {
    const all = [...net.lines.map((l) => l.id), ...net.bundled, ...net.dropped];
    expect(all.length).toBe(data.hubs.length);
    expect(new Set(all)).toEqual(new Set(data.hubs.map((h) => h.id)));
    expect(net.lines.length).toBe(14);
    expect(routeMetro(plan, data.hubs, data.links)).toEqual(net);
  });

  it("connects at least two stations per line and gives a chosen hub its own", () => {
    const at = new Set(net.stations.map((s) => s.id));
    for (const l of net.lines) {
      expect(new Set(l.stations).size).toBeGreaterThan(1);
      expect(l.stations.every((s) => at.has(s))).toBe(true);
    }
    const last = net.bundled.at(-1)!;
    expect(routeMetro(plan, data.hubs, data.links, { always: [last] }).lines.some((l) => l.id === last)).toBe(true);
  });
  it("keeps every title's disc inside its own region, so no two titles can meet", () => {
    for (const r of plan.regions) {
      const { at } = net.titles[r.id]!;
      const edge = Math.min(
        ...r.poly.map((a, k) => {
          const b = r.poly[(k + 1) % r.poly.length]!;
          return Math.abs((b[0] - a[0]) * (at[1] - a[1]) - (b[1] - a[1]) * (at[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]);
        }),
      );
      expect(edge).toBeGreaterThanOrEqual(r.titleDisc * (1 - 1e-6));
    }
  });
});
