// SPDX-License-Identifier: MIT
//
// The promise of the package: whatever the data and the permitted view, nothing hides anything else.

import { describe, expect, it } from "vitest";
import {
  BUILDING_FORMS,
  DEG,
  type BuildingForm,
  type RegionInput,
  type Viewport,
  checkFrame,
  checkGuarantees,
  formFor,
  frameOf,
  guaranteeHolds,
  insetOf,
  interpolateLayout,
  layoutAt,
  layoutCanopy,
  polyArea,
  regularPolygon,
  resolveParams,
} from "../src/index.js";
import { block, footprint } from "../src/core/block.js";
import { LENS_REACH, LENS_ZOOM, lensFit, wrapName } from "../src/core/layout.js";
import { DENSE, HINTED, MANY_SMALL, ONE_HUGE, bigCity, cityGrove, denseCity } from "./fixtures/city.js";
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

describe("city", () => {
  const viewport = VIEWPORTS[0]!;
  const data = cityGrove(7);
  const overview = layoutCanopy(data, viewport, measure);
  const level3 = (regions: RegionInput[]) => {
    const byId = new Map(regions.map((r) => [r.id, r]));
    return regions.filter((r) => r.parent && byId.get(r.parent)?.parent);
  };

  for (const vp of VIEWPORTS) {
    for (const seed of SEEDS) {
      it(`${vp.width}x${vp.height}, seed ${seed}: buildings on their plots, no violation at any permitted view`, () => {
        const d = cityGrove(seed);
        const layout = layoutCanopy(d, vp, measure);
        expect(kinds(checkGuarantees(layout, undefined, d.nodes.length))).toEqual({});
        expect(layout.buildings.length).toBeGreaterThan(20);
      });
    }
  }

  it("every level-3 region is a building on its quarter, and its nodes are leaves on its block", () => {
    const wanted = level3(data.regions);
    expect(overview.buildings.map((b) => b.id).sort()).toEqual(wanted.map((r) => r.id).sort());
    for (const b of overview.buildings) {
      expect(b.tuft).toBe(data.regions.find((r) => r.id === b.id)!.parent);
      const mine = data.nodes.filter((n) => n.region === b.id).map((n) => n.id);
      expect(b.leaves.map((l) => l.node).sort()).toEqual(mine.sort());
      for (const l of b.leaves) expect(l.building).toBe(b.id);
      for (const id of mine) expect(overview.nodeRegion[id]).toBe(b.id);
    }
    // Nodes on a quarter stay on the quarter's own ring.
    const quarter = overview.tufts.find((t) => t.city && t.leaves.length)!;
    for (const l of quarter.leaves) expect(data.nodes.find((n) => n.id === l.node)!.region).toBe(quarter.id);
  });

  it("holds a quarter with many small buildings and one with a single huge one", () => {
    const many = overview.buildings.filter((b) => b.tuft === MANY_SMALL);
    expect(many.length).toBeGreaterThanOrEqual(12);
    const huge = overview.buildings.filter((b) => b.tuft === ONE_HUGE);
    expect(huge).toHaveLength(1);
    expect(huge[0]!.leaves.length).toBe(data.nodes.filter((n) => n.region === huge[0]!.id).length);
    expect(huge[0]!.leaves.length).toBeGreaterThan(30);
    // The single building takes most of its table; the plaza only what the quarter's name needs.
    const tuft = overview.tufts.find((t) => t.id === ONE_HUGE)!;
    const area = (poly: [number, number][]) => Math.abs(poly.reduce((s, q, i) => s + q[0] * poly[(i + 1) % poly.length]![1] - poly[(i + 1) % poly.length]![0] * q[1], 0)) / 2;
    expect(area(huge[0]!.plot)).toBeGreaterThan(area(tuft.crown.table) * 0.6);
  });

  it("a building's height grows with what it holds, and stays under the cap", () => {
    const sized = overview.buildings.map((b) => ({ n: b.leaves.length, h: b.block.height }));
    const mean = (list: { h: number }[]) => list.reduce((s, x) => s + x.h, 0) / list.length;
    expect(mean(sized.filter((x) => x.n >= 20))).toBeGreaterThan(mean(sized.filter((x) => x.n <= 5)) * 1.3);
    for (const b of overview.buildings) expect(b.block.height).toBeLessThanOrEqual(overview.params.blockHeight + 1e-9);
    const low = layoutCanopy(data, viewport, measure, { params: { blockHeight: 0.4 } });
    expect(Math.max(...low.buildings.map((b) => b.block.height))).toBeLessThanOrEqual(0.4 + 1e-9);
    expect(kinds(checkGuarantees(low, undefined, data.nodes.length))).toEqual({});
  });

  it("picks the form by node count, and builds the form a region asks for", () => {
    expect([0, 5, 6, 13, 14, 29, 30, 59, 60, 400].map(formFor)).toEqual(["house", "house", "row", "row", "hall", "hall", "stepped", "stepped", "tower", "tower"]);
    for (const b of overview.buildings) {
      const hint = data.regions.find((r) => r.id === b.id)!.form;
      expect(b.form).toBe(hint ?? formFor(b.leaves.length));
    }
    const hinted = overview.buildings.filter((b) => b.region === HINTED).map((b) => b.form);
    for (const form of BUILDING_FORMS) expect(hinted).toContain(form);
    // An unknown hint falls back to the count.
    const odd = layoutCanopy({ regions: data.regions.map((r) => (r.form ? { ...r, form: "castle" as BuildingForm } : r)), nodes: data.nodes }, viewport, measure);
    for (const b of odd.buildings.filter((x) => x.region === HINTED)) expect(BUILDING_FORMS).toContain(b.form);
    expect(kinds(checkGuarantees(odd, undefined, data.nodes.length))).toEqual({});
  });

  it("every form keeps the slope on every face, whatever the lot, and the forms differ", () => {
    const tan = Math.tan(24 * DEG);
    const lots = [regularPolygon(7, 6), regularPolygon(3, 4), [[0, 0], [14, 0], [14, 3], [0, 3]] as [number, number][], [[0, 0], [9, 0], [10, 2], [1, 6]] as [number, number][]];
    for (const form of BUILDING_FORMS) {
      for (const lot of lots) {
        const rect = footprint(lot, form)!;
        const b = block(rect, 24 * DEG, 0.4, form, { maxHeight: 6 });
        // The footprint is a rectangle on the lot.
        expect(b.P).toHaveLength(4);
        for (const q of b.P) expect(insetOf(lot, q)).toBeGreaterThan(-1e-9);
        expect(b.facets.length).toBeGreaterThan(3);
        for (const f of b.facets) {
          expect(Math.abs(f.slope)).toBeLessThanOrEqual(tan + 1e-12);
          // No point of a face is higher than the slope allows at its distance from the rim of the footprint.
          for (const q of f.poly) expect((f.base ?? 0) + f.slope * Math.min(f.width!, f.nx * (q[0] - f.a[0]) + f.ny * (q[1] - f.a[1]))).toBeLessThanOrEqual(tan * Math.max(0, insetOf(b.P, q)) + 1e-9);
        }
        expect(b.height).toBeGreaterThan(0);
        expect(b.roof.length).toBe(4);
      }
    }
    const on = (form: BuildingForm) => block(footprint(lots[0]!, form)!, 24 * DEG, 0.4, form);
    const looks = (form: BuildingForm) => new Set(on(form).facets.map((f) => f.look));
    // A house has walls under a ridge roof and no flat top; a row is several houses, each with its own ridge.
    expect(looks("house")).toEqual(new Set(["wall", "roof"]));
    expect(on("house").caps).toHaveLength(0);
    expect(new Set(on("row").facets.map((f) => f.part)).size).toBeGreaterThanOrEqual(2);
    // A hall is low under a flat roof; a stepped block has three tiers of walls, a tower four and a crown.
    expect(on("hall").height).toBeLessThan(on("stepped").height);
    expect(new Set(on("stepped").facets.filter((f) => f.look === "wall").map((f) => f.tier)).size).toBe(3);
    expect(new Set(on("tower").facets.filter((f) => f.look === "wall").map((f) => f.tier)).size).toBe(4);
    expect(looks("tower").has("crown")).toBe(true);
    expect(on("tower").height).toBeGreaterThan(on("stepped").height);
    // A long hall carries sawtooth skylights on its roof, and they leave the room for the name free.
    const hall = block({ c: [0, 0], t: [1, 0], a: 14, b: 5 }, 24 * DEG, 0.6, "hall");
    const glass = hall.facets.filter((f) => f.look === "glass");
    expect(glass.length).toBeGreaterThan(3);
    for (const f of glass) for (const q of f.poly) expect(insetOf(hall.roof, q)).toBeLessThan(1e-9);
  });

  it("names of quarters and buildings sit on their plaza and roof, from their label zoom on", () => {
    const named = overview.buildings.filter((b) => Number.isFinite(b.labelZoom));
    expect(named.length).toBe(overview.buildings.length);
    // Sized for the building zoom. Whichever way the bed is turned, most names fit by one and a half times that
    // (a small house has only the top of its roof for a name), and nearly all inside the zoom range.
    const within = (zoom: number) => named.filter((b) => b.labelZoom <= zoom + 1e-6).length;
    expect(within(overview.params.buildingZoom * 1.5)).toBeGreaterThan(named.length * 0.6);
    expect(within(12)).toBeGreaterThan(named.length * 0.85);
    // A quarter's name shares its table with the buildings: it shows a little later than a topic name on a table of its own.
    for (const t of overview.tufts.filter((x) => x.city)) expect(t.labelZoom).toBeLessThanOrEqual(overview.params.focusZoom * 1.6);
  });

  it("the buildings take the table: outside the lens the plaza is a small part of it", () => {
    const area = (poly: [number, number][]) => Math.abs(polyArea(poly));
    const shares = overview.tufts.filter((t) => t.city).map((t) => area(t.city!.plaza.poly) / area(t.crown.table));
    expect(Math.max(...shares)).toBeLessThanOrEqual(0.25 + 1e-6);
    expect(shares.reduce((s, x) => s + x, 0) / shares.length).toBeLessThan(0.15);
    // In the lens it takes what the name needs where the camera stops, at most `plazaShare`.
    const lens = layoutCanopy(data, viewport, measure, { focus: "studio", previous: overview });
    for (const t of lens.tufts.filter((x) => x.city && x.region === "studio")) expect(area(t.city!.plaza.poly) / area(t.crown.table)).toBeLessThanOrEqual(lens.params.plazaShare * 1.05);
  });

  it("a long name goes on two lines when that needs less room", () => {
    const long = wrapName("vectorize · search", "topic", measure, 60 * DEG);
    expect(long.lines).toHaveLength(2);
    expect(long.lines.join(" ")).toBe("vectorize · search");
    expect(long.size.width).toBeLessThan(measure("vectorize · search", "topic").width);
    expect(wrapName("tools", "topic", measure, 60 * DEG).lines).toEqual(["tools"]);
    const named = overview.tufts.find((t) => t.labelLines);
    if (named) expect(named.labelLines!.join(" ")).toBe(named.label);
  });

  it("a large district with long names still gets its lens, and its quarter names are sized for it", () => {
    // Tables that pushed for their names used to starve the heart: the title no longer fit, every lens size was
    // rejected, and the region fell back to its overview layout with every name waiting for the zoom.
    const dense = denseCity(7);
    for (const vp of [viewport, { width: 1280, height: 800, inset: { top: 92, right: 16, bottom: 16, left: 312 } }]) {
      const before = layoutCanopy(dense, vp, measure);
      const lens = layoutCanopy(dense, vp, measure, { focus: DENSE, previous: before });
      expect(kinds(checkGuarantees(lens, undefined, dense.nodes.length))).toEqual({});
      const r = lens.regions.find((x) => x.id === DENSE)!;
      const quarters = lens.tufts.filter((t) => t.region === DENSE && t.label);
      expect(quarters).toHaveLength(8);
      const reach = Math.max(1, lensFit(lens.params, r.poly, r.c)) * LENS_REACH.city;
      // Far below the overview's label zooms, and within a little of where the lens camera stops.
      expect(reach).toBeLessThan(1.6);
      for (const t of quarters) expect(t.labelZoom).toBeLessThan(2);
      expect(Math.max(...before.tufts.filter((t) => t.region === DENSE).map((t) => t.labelZoom))).toBeGreaterThan(3);
    }
  });

  for (const focus of ["library", "studio", "workshop"]) {
    it(`lens on ${focus}: guarantees hold, quarter names show where the lens camera stops, building names come closer`, () => {
      const lens = layoutCanopy(data, viewport, measure, { focus, previous: overview });
      expect(kinds(checkGuarantees(lens, undefined, data.nodes.length))).toEqual({});
      const r = lens.regions.find((x) => x.id === focus)!;
      const camera = Math.min(LENS_ZOOM, Math.max(1, lensFit(lens.params, r.poly, r.c)) * LENS_REACH.city);
      for (const t of lens.tufts.filter((x) => x.region === focus && x.label)) expect(t.labelZoom).toBeLessThanOrEqual(camera + 1e-9);
      // Half of the district's building names show earlier than they did in the overview; none is promised at once.
      const median = (l: typeof lens) => {
        const zooms = l.buildings.filter((b) => b.region === focus).map((b) => b.labelZoom).sort((x, y) => x - y);
        return zooms[Math.floor(zooms.length / 2)]!;
      };
      expect(median(lens)).toBeLessThan(median(overview));
    });
  }

  it("every frame of a morph into the lens keeps buildings on their plots", () => {
    for (const focus of ["library", "workshop"]) {
      const lens = layoutCanopy(data, viewport, measure, { focus, previous: overview });
      for (let i = 1; i < 13; i++) {
        const frame = interpolateLayout(overview, lens, i / 13);
        // A plot squeezed thinner than its streets on the way carries no block in that frame: up to a fifth of
        // them at this viewport, a twentieth at 1280 x 800.
        expect(frame.buildings.length).toBeGreaterThan(overview.buildings.length * 0.75);
        expect(kinds(checkFrame(frame, lens)), `${focus} frame ${i}`).toEqual({});
      }
    }
  }, 60_000);

  it("a morph interrupted halfway hands over its buildings, and the next one keeps every guarantee", () => {
    const library = layoutCanopy(data, viewport, measure, { focus: "library", previous: overview });
    const mid = layoutAt(overview, library, 0.4);
    const shown = interpolateLayout(overview, library, 0.4);
    expect(frameOf(mid).buildings.map((b) => b.poly)).toEqual(shown.buildings.map((b) => b.poly));
    expect(kinds(checkFrame(frameOf(mid), library))).toEqual({});
    const studio = layoutCanopy(data, viewport, measure, { focus: "studio", previous: mid });
    for (let i = 1; i <= 10; i++) expect(kinds(checkFrame(interpolateLayout(mid, studio, i / 10), studio)), `frame ${i}`).toEqual({});
  });

  it("folds buildings into their tuft when their district is grouped on a phone, and drops no node", () => {
    const phone = layoutCanopy(data, { width: 390, height: 760 }, measure);
    expect(kinds(checkGuarantees(phone, undefined, data.nodes.length))).toEqual({});
    const group = phone.regions.find((r) => r.members)!;
    expect(group).toBeDefined();
    for (const b of phone.buildings) expect(group.members).not.toContain(b.region);
    const placed = phone.tufts.reduce((s, t) => s + t.leaves.length, 0) + phone.buildings.reduce((s, b) => s + b.leaves.length, 0);
    expect(placed).toBe(data.nodes.length);
  });

  it("keeps the quarters of a district with fewer than three when they carry buildings; deeper levels fold into their building", () => {
    const regions: RegionInput[] = [
      { id: "a", label: "alpha" },
      { id: "b", label: "beta" },
      { id: "a/q", parent: "a", label: "quarter" },
      { id: "a/q/x", parent: "a/q", label: "xray" },
      { id: "a/q/y", parent: "a/q", label: "yankee" },
      { id: "a/q/x/deep", parent: "a/q/x", label: "deeper" },
      { id: "a/q/empty", parent: "a/q", label: "empty" },
    ];
    const nodes = [
      ...Array.from({ length: 9 }, (_, i) => ({ id: `x${i}`, region: "a/q/x" })),
      ...Array.from({ length: 4 }, (_, i) => ({ id: `d${i}`, region: "a/q/x/deep" })),
      ...Array.from({ length: 5 }, (_, i) => ({ id: `y${i}`, region: "a/q/y" })),
      ...Array.from({ length: 3 }, (_, i) => ({ id: `q${i}`, region: "a/q" })),
      ...Array.from({ length: 3 }, (_, i) => ({ id: `a${i}`, region: "a" })),
      { id: "b0", region: "b" },
    ];
    const layout = layoutCanopy({ regions, nodes }, viewport, measure);
    expect(kinds(checkGuarantees(layout, undefined, nodes.length))).toEqual({});
    expect(layout.buildings.map((b) => b.id).sort()).toEqual(["a/q/empty", "a/q/x", "a/q/y"]);
    expect(layout.tufts.find((t) => t.id === "a/q")!.label).toBe("quarter");
    expect(layout.buildings.find((b) => b.id === "a/q/x")!.leaves).toHaveLength(13);
    expect(layout.buildings.find((b) => b.id === "a/q/empty")!.leaves).toHaveLength(0);
    expect(layout.nodeRegion.d0).toBe("a/q/x");
    expect(layout.tufts.find((t) => t.id === "a/q")!.leaves.map((l) => l.node).sort()).toEqual(["q0", "q1", "q2"]);
  });

  it("is deterministic and does not depend on input order", () => {
    const again = layoutCanopy({ regions: [...data.regions].reverse(), nodes: [...data.nodes].reverse() }, viewport, measure);
    expect(JSON.stringify(again)).toBe(JSON.stringify(overview));
  });

  it("lays out the large grove (5000 nodes, 12 districts, 60 quarters, 300 buildings) and keeps every guarantee", () => {
    const big = bigCity(7);
    expect(big.nodes.length).toBeGreaterThan(4800);
    expect(level3(big.regions)).toHaveLength(300);
    const vp = { width: 1280, height: 800 };
    layoutCanopy(big, vp, measure);
    const t0 = performance.now();
    const layout = layoutCanopy(big, vp, measure);
    const took = performance.now() - t0;
    expect(layout.regions).toHaveLength(12);
    expect(layout.tufts.filter((t) => t.city)).toHaveLength(60);
    expect(layout.buildings).toHaveLength(300);
    expect(kinds(checkGuarantees(layout, undefined, big.nodes.length))).toEqual({});
    // About 0.15 s on a desktop. The bound leaves room for a busy CI machine and still catches a layout that got slow.
    expect(took).toBeLessThan(3000);
    const lens = layoutCanopy(big, vp, measure, { focus: "market", previous: layout });
    expect(kinds(checkGuarantees(lens, undefined, big.nodes.length))).toEqual({});
    for (let i = 1; i < 6; i++) expect(kinds(checkFrame(interpolateLayout(layout, lens, i / 6), lens)), `frame ${i}`).toEqual({});
  }, 120_000);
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
