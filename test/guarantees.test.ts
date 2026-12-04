// SPDX-License-Identifier: MIT
//
// The promise of the package: whatever the data and the permitted view, nothing hides anything else.

import { describe, expect, it } from "vitest";
import { DEG, checkFrame, checkGuarantees, guaranteeHolds, frameOf, interpolateLayout, layoutAt, layoutCanopy, resolveParams, type Viewport } from "../src/index.js";
import { grove, measure } from "./fixtures/grove.js";

const VIEWPORTS: Viewport[] = [
  { width: 1112, height: 792 },
  { width: 1600, height: 1000 },
  { width: 760, height: 900 },
];
const SEEDS = [7, 21, 99];

/** Centre of a polygon's vertices: enough to tell where a cell is. */
const centreOf = (poly: [number, number][]): [number, number] => [poly.reduce((s, q) => s + q[0], 0) / poly.length, poly.reduce((s, q) => s + q[1], 0) / poly.length];
const kinds = (v: { kind: string }[]) => v.reduce<Record<string, number>>((m, x) => ((m[x.kind] = (m[x.kind] ?? 0) + 1), m), {});

describe("canopy guarantees", () => {
  for (const viewport of VIEWPORTS) {
    for (const seed of SEEDS) {
      it(`${viewport.width}x${viewport.height}, seed ${seed}: no violation at any permitted view`, () => {
        const data = grove(seed);
        const layout = layoutCanopy(data, viewport, measure);
        expect(kinds(checkGuarantees(layout, undefined, data.nodes.length))).toEqual({});
        expect(layout.regions.length).toBeGreaterThan(1);
      });
    }
  }

  it("holds with 1.8x the nodes", () => {
    const data = grove(5, 1.8);
    const layout = layoutCanopy(data, VIEWPORTS[0]!, measure);
    expect(kinds(checkGuarantees(layout, undefined, data.nodes.length))).toEqual({});
  });

  it("groups small regions on a phone instead of shrinking titles (3.8)", () => {
    const data = grove(7);
    const layout = layoutCanopy(data, { width: 390, height: 760 }, measure, { more: (n) => `${n} more` });
    expect(kinds(checkGuarantees(layout, undefined, data.nodes.length))).toEqual({});
    const group = layout.regions.find((r) => r.members);
    expect(group).toBeDefined();
    expect(group!.label).toBe(`${group!.members!.length} more`);
    // Every top-level region is either shown or named inside the group.
    const tops = data.regions.filter((r) => !r.parent).map((r) => r.id);
    const shown = new Set([...layout.regions.map((r) => r.id), ...layout.regions.flatMap((r) => r.members ?? [])]);
    for (const id of tops) expect(shown.has(id)).toBe(true);
  });

  it("a group of two still names both members (3.8)", () => {
    const data = grove(7);
    const layout = layoutCanopy(data, { width: 700, height: 700 }, measure);
    expect(kinds(checkGuarantees(layout))).toEqual({});
    const group = layout.regions.find((r) => r.members)!;
    expect(group.members).toHaveLength(2);
    const names = layout.tufts.filter((t) => t.region === group.id && t.label).map((t) => t.label);
    expect(names.sort()).toEqual(group.members!.map((id) => data.regions.find((r) => r.id === id)!.label).sort());
  });

  it("does not fold a small region next to a much larger one when both fit", () => {
    const layout = layoutCanopy(
      {
        regions: [
          { id: "a", label: "alpha" },
          { id: "b", label: "beta" },
        ],
        nodes: [{ id: "n", region: "a" }],
      },
      VIEWPORTS[0]!,
      measure,
    );
    expect(kinds(checkGuarantees(layout))).toEqual({});
    expect(layout.regions.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("respects the safe area left by panels", () => {
    const data = grove(21);
    const layout = layoutCanopy(data, { width: 1600, height: 1000, inset: { top: 0, right: 420, bottom: 0, left: 0 } }, measure);
    expect(kinds(checkGuarantees(layout, undefined, data.nodes.length))).toEqual({});
  });
});

describe("lens", () => {
  const viewport = VIEWPORTS[0]!;
  const data = grove(7);
  const overview = layoutCanopy(data, viewport, measure);

  for (const focus of ["library", "garden", "inbox"]) {
    it(`focus on ${focus}: guarantees hold, every topic name shows without zooming`, () => {
      const lens = layoutCanopy(data, viewport, measure, { focus, previous: overview });
      expect(kinds(checkGuarantees(lens, undefined, data.nodes.length))).toEqual({});
      const named = lens.tufts.filter((t) => t.region === focus && t.label);
      for (const t of named) expect(t.labelZoom).toBeLessThanOrEqual(1 + 1e-9);
      const before = overview.regions.find((r) => r.id === focus)!;
      const after = lens.regions.find((r) => r.id === focus)!;
      expect(after.r).toBeGreaterThan(before.r);
    });
  }

  it("opens the lens on a crowded region with long topic names (the title comes first)", () => {
    const data = grove(7);
    // Long names, as territory names joined from two entities are: the tables push hard against the heart.
    const regions = data.regions.map((r) => (r.parent === "library" ? { ...r, label: `${r.label} · ${r.label}-tools` } : r));
    const viewport = { width: 1440, height: 900, inset: { top: 92, right: 16, bottom: 16, left: 312 } };
    const overview = layoutCanopy({ regions, nodes: data.nodes }, viewport, measure);
    const lens = layoutCanopy({ regions, nodes: data.nodes }, viewport, measure, { focus: "library", previous: overview });
    const r = (l: typeof lens) => l.regions.find((x) => x.id === "library")!.r;
    expect(r(lens)).toBeGreaterThan(r(overview) * 1.08);
    // In the lens the names are promised from zoom 1 (outside it, only from focusZoom).
    for (const t of lens.tufts.filter((x) => x.region === "library" && x.label)) expect(t.labelZoom).toBeLessThan(lens.params.focusZoom * 0.9);
    expect(checkGuarantees(lens)).toEqual([]);
  });

  it("keeps regions in place on a warm start", () => {
    const again = layoutCanopy(data, viewport, measure, { previous: overview });
    for (const r of overview.regions) {
      const a = overview.sites[r.id]!;
      const b = again.sites[r.id]!;
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(8);
    }
  });

  it("every frame of the morph keeps cells, crowns and titles apart", () => {
    const lens = layoutCanopy(data, viewport, measure, { focus: "garden", previous: overview });
    for (let i = 1; i < 21; i++) {
      const frame = interpolateLayout(overview, lens, i / 21);
      expect(frame.regions).toHaveLength(overview.regions.length);
      expect(kinds(checkFrame(frame, lens))).toEqual({});
    }
  });

  it("a morph interrupted halfway turns from where it is, and keeps every guarantee", () => {
    const garden = layoutCanopy(data, viewport, measure, { focus: "garden", previous: overview });
    const library = layoutCanopy(data, viewport, measure, { focus: "library", previous: garden });
    const mid = layoutAt(overview, garden, 0.4);
    // The layout in between draws exactly the frame the running morph showed.
    const shown = interpolateLayout(overview, garden, 0.4);
    expect(frameOf(mid).regions.map((r) => r.poly)).toEqual(shown.regions.map((r) => r.poly));
    expect(frameOf(mid).tufts.map((t) => t.poly)).toEqual(shown.tufts.map((t) => t.poly));
    // The next morph starts there: its first frame is next to the shown one, not at the old target.
    const step = (a: { regions: { poly: [number, number][] }[] }, b: { regions: { poly: [number, number][] }[] }) =>
      Math.max(...a.regions.map((r, i) => Math.hypot(centreOf(r.poly)[0] - centreOf(b.regions[i]!.poly)[0], centreOf(r.poly)[1] - centreOf(b.regions[i]!.poly)[1])));
    expect(kinds(checkFrame(frameOf(mid), garden))).toEqual({});
    const first = interpolateLayout(mid, library, 0.02);
    expect(step(first, shown)).toBeLessThan(step(frameOf(garden), shown) / 4);
    for (let i = 1; i < 21; i++) expect(kinds(checkFrame(interpolateLayout(mid, library, i / 21), library))).toEqual({});
  });

  it("chains of interrupted morphs keep every guarantee on every frame", () => {
    // As the renderer does it: each new target is laid out from where the canopy is when it is asked for, and the
    // morph to it starts there. [targets in turn (null = overview)], then where each morph is interrupted.
    const chains: [(string | null)[], number[]][] = [
      // Both interruptions early: seeded from the old targets instead, cells passed through each other here.
      [["finance", "home", null], [0.05, 0.05]],
      // One interruption: a tuft squeezed out of its region mid-morph (seed 7), a region thinned by a passing site (seed 21).
      [["health", "garden"], [0.05]],
      [["garden", "finance"], [0.7]],
      // Kitchen squeezed to nothing at the second handover (seed 7): the layout in between must not draw it.
      [["garden", "finance", "inbox"], [0.3, 0.5]],
      [["finance", "home", null], [0.5, 0.05]],
      [["home", "garden", null], [0.05, 0.5]],
      [["home", "garden", null], [0.8, 0.05]],
      // Two interruptions back to the overview (1280 seed 7): the inbox title must stay inside its heart.
      [["inbox", "garden", null], [0.05, 0.8]],
      // The same target asked for again mid-morph (a search refresh), then another one.
      [["garden", "garden", "library"], [0.05, 0.5]],
    ];
    for (const vp of [{ width: 800, height: 800 }, { width: 1280, height: 800 }]) {
      for (const seed of vp.width === 800 ? [7, 21, 99] : [7, 21]) {
        const d = grove(seed);
        for (const [foci, at] of chains) {
          let from = layoutCanopy(d, vp, measure);
          let to = from;
          foci.forEach((focus, step) => {
            const here = step === 0 ? from : layoutAt(from, to, at[step - 1]!);
            const next = layoutCanopy(d, vp, measure, { focus, previous: here });
            // The start frame of each handover is drawn as is, so it is checked too (i = 0).
            for (let i = 0; i <= 10; i++) {
              const frame = i ? interpolateLayout(here, next, i / 10) : frameOf(here);
              expect(kinds(checkFrame(frame, next)), `${vp.width}x${vp.height} seed ${seed} ${foci.join(">")} step ${step} frame ${i}`).toEqual({});
            }
            [from, to] = [here, next];
          });
        }
      }
    }
  }, 240_000);

  it("morph frames are cheap enough to compute every animation frame", () => {
    const lens = layoutCanopy(data, viewport, measure, { focus: "library", previous: overview });
    for (let i = 0; i < 40; i++) interpolateLayout(overview, lens, i / 40);
    const t0 = performance.now();
    for (let i = 0; i < 40; i++) interpolateLayout(overview, lens, i / 40);
    // Budget is 2 ms in the browser; CI machines vary, so this only catches regressions by an order of magnitude.
    expect((performance.now() - t0) / 40).toBeLessThan(20);
  });
});

describe("parameters", () => {
  it("refuses a slope and tilt that could let one crown cover another", () => {
    expect(guaranteeHolds(24 * DEG, 52 * DEG)).toBe(true);
    expect(guaranteeHolds(40 * DEG, 50 * DEG)).toBe(false);
    expect(() => resolveParams({ slope: 40 * DEG, maxTilt: 50 * DEG })).toThrow(RangeError);
    expect(() => layoutCanopy(grove(7), VIEWPORTS[0]!, measure, { params: { slope: 38 * DEG, maxTilt: 55 * DEG } })).toThrow(RangeError);
  });

  it("is deterministic: same input, same layout", () => {
    const a = layoutCanopy(grove(7), VIEWPORTS[0]!, measure, { focus: "studio" });
    const b = layoutCanopy(grove(7), VIEWPORTS[0]!, measure, { focus: "studio" });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("does not depend on input order", () => {
    const data = grove(21);
    const a = layoutCanopy(data, VIEWPORTS[0]!, measure);
    const b = layoutCanopy({ regions: [...data.regions].reverse(), nodes: [...data.nodes].reverse() }, VIEWPORTS[0]!, measure);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });
});
