// SPDX-License-Identifier: MIT
//
// The places of an earlier visit (`sites`): the next overview starts from them, so a region is found where it was.

import { describe, expect, it } from "vitest";
import { type CanopyLayout, type RegionInput, checkGuarantees, layoutCanopy } from "../src/index.js";
import { grove, measure } from "./fixtures/grove.js";

/** How far the regions that both layouts show lie apart on average, in bed radii. */
function moved(a: CanopyLayout, b: CanopyLayout): number {
  const at = new Map(a.regions.map((r) => [r.id, r.c] as const));
  const both = b.regions.filter((r) => at.has(r.id));
  return both.reduce((s, r) => s + Math.hypot(r.c[0] - at.get(r.id)![0], r.c[1] - at.get(r.id)![1]), 0) / both.length / a.params.bedRadius;
}

describe("the places of an earlier visit", () => {
  it("keep every region where it was when sizes change and one joins", () => {
    const { regions, nodes } = grove(7);
    const viewport = { width: 1600, height: 1000 };
    const first = layoutCanopy({ regions, nodes }, viewport, measure);
    const later: RegionInput[] = [...regions.map((r, i) => (r.parent ? r : { ...r, weight: 100 + ((i * 7) % 11) * 40 })), { id: "new", parent: null, label: "new", weight: 200 }];
    const lay = (previous: { sites: CanopyLayout["sites"] } | null) => layoutCanopy({ regions: later, nodes }, viewport, measure, { previous });

    const kept = lay({ sites: JSON.parse(JSON.stringify(first.sites)) });
    expect(moved(first, kept)).toBeLessThan(0.2);
    expect(moved(first, lay(null))).toBeGreaterThan(0.4);
    expect(checkGuarantees(kept, undefined, nodes.length)).toEqual([]);
  });

  it("lay a sound map from stored places that are broken", () => {
    const { regions, nodes } = grove(7);
    const heap = Object.fromEntries(regions.map((r) => [r.id, [10, 10]]));
    const torn = Object.fromEntries(regions.map((r, i) => [r.id, [null, ["12", "30"], [null, null], {}, "x"][i % 5]]));
    for (const sites of [heap, torn]) {
      const layout = layoutCanopy({ regions, nodes }, { width: 1600, height: 1000 }, measure, { previous: { sites: sites as unknown as CanopyLayout["sites"] } });
      expect(checkGuarantees(layout, undefined, nodes.length)).toEqual([]);
    }
  });
});
