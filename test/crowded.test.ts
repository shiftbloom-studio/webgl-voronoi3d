// SPDX-License-Identifier: MIT
//
// The lens in a crowded grove: many regions, several of them with a long name and next to nothing inside.
// Their titles take most of the bed, and a click on a region still has to open it.

import { describe, expect, it } from "vitest";
import { type CanopyLayout, type NodeInput, type RegionInput, type Viewport, checkFrame, checkGuarantees, interpolateLayout, layoutCanopy, polyArea } from "../src/index.js";
import { measure } from "./fixtures/grove.js";

/** Name and number of notes: six regions that hold the memory, and sixteen that are little more than a name. */
const SCOPES: [string, number][] = [
  ["profile", 145],
  ["shiftbloom", 209],
  ["cobalt", 159],
  ["rhizome", 139],
  ["harbor", 100],
  ["stem", 98],
  ["trelliswork", 10],
  ["va-dispatcher", 7],
  ["drop", 6],
  ["convert", 5],
  ["int-websiteapplication", 5],
  ["leaf", 4],
  ["int-website-application", 4],
  ["petal", 3],
  ["grow", 3],
  ["cobalt-desktop-theme", 1],
  ["int-geoengine", 1],
  ["trelliswork-it", 1],
  ["local-dev-environment", 0],
  ["int-recruiting-notes", 0],
  ["e2e-probe", 2],
  ["upstart", 3],
];

function memory(scopes: [string, number][]): { regions: RegionInput[]; nodes: NodeInput[] } {
  const regions: RegionInput[] = [];
  const nodes: NodeInput[] = [];
  for (const [name, count] of scopes) {
    regions.push({ id: name, parent: null, label: name, caption: `${count} ${count === 1 ? "note" : "notes"}`, pin: name === "profile" });
    const topics = count >= 40 ? 5 : count >= 12 ? 2 : 0;
    for (let t = 0; t < topics; t++) regions.push({ id: `${name}/${t}`, parent: name, label: `topic ${t + 1}` });
    // Every region holds at least one node, also the ones without a note.
    const total = Math.max(1, count) + Math.ceil(count / 6);
    for (let i = 0; i < total; i++) nodes.push({ id: `${name}#${i}`, region: topics && i % 3 ? `${name}/${i % topics}` : name, label: `${name} note ${i}`, rank: 0.5 });
  }
  return { regions, nodes };
}

/** A wide desktop window with a side panel and a header. */
const DESKTOP: Viewport = { width: 2228, height: 1180, inset: { top: 92, right: 16, bottom: 16, left: 312 } };

/**
 * A region that opens takes at least this many times the area it has in the overview: 1.4 times the area is
 * 1.18 times as wide, enough to see at a glance and to give the heart room for its list. The layout asks for 1.6
 * and accepts 1.5; the rest is what the solver may miss a target area by.
 */
const OPENS = 1.4;

/** Share of the bed a region's cell takes, 0 when the layout does not draw it. */
const shareOf = (layout: CanopyLayout, id: string) => {
  const r = layout.regions.find((x) => x.id === id);
  return r ? Math.abs(polyArea(r.cell)) / Math.abs(polyArea(layout.bed)) : 0;
};
const kinds = (v: { kind: string }[]) => v.reduce<Record<string, number>>((m, x) => ((m[x.kind] = (m[x.kind] ?? 0) + 1), m), {});
/** Every top-level region is drawn, or named inside the group region. */
const reachable = (layout: CanopyLayout) => new Set([...layout.regions.map((r) => r.id), ...layout.regions.flatMap((r) => r.members ?? [])]);

describe("lens in a crowded grove", () => {
  const data = memory(SCOPES);
  const overview = layoutCanopy(data, DESKTOP, measure);
  const drawn = overview.regions.filter((r) => !r.members).map((r) => r.id);

  it("the overview draws most regions on their own, and every one of them holds its title", () => {
    expect(drawn.length).toBeGreaterThan(15);
    expect(kinds(checkGuarantees(overview, undefined, data.nodes.length))).toEqual({});
  });

  it("every region opens when it is the focus", () => {
    const closed: string[] = [];
    for (const id of drawn) {
      const lens = layoutCanopy(data, DESKTOP, measure, { focus: id, previous: overview });
      expect(lens.focus).toBe(id);
      const before = shareOf(overview, id);
      const after = shareOf(lens, id);
      if (!(after >= before * OPENS)) closed.push(`${id}: ${(before * 100).toFixed(1)} % -> ${(after * 100).toFixed(1)} %`);
      // Whatever the lens folded away to make room is still named in the group region.
      for (const [name] of SCOPES) expect(reachable(lens).has(name), `${name} with the lens on ${id}`).toBe(true);
    }
    expect(closed).toEqual([]);
  }, 240_000);

  // A large region, a small one, and one that is mostly its long name.
  for (const id of ["shiftbloom", "leaf", "int-website-application"]) {
    it(`the lens on ${id} keeps every guarantee, on the way there too`, () => {
      const lens = layoutCanopy(data, DESKTOP, measure, { focus: id, previous: overview });
      expect(kinds(checkGuarantees(lens, undefined, data.nodes.length))).toEqual({});
      for (let i = 1; i < 10; i++) expect(kinds(checkFrame(interpolateLayout(overview, lens, i / 10), lens))).toEqual({});
    });
  }

  it("regions folded while the lens is open come back when it closes", () => {
    const lens = layoutCanopy(data, DESKTOP, measure, { focus: "cobalt", previous: overview });
    const back = layoutCanopy(data, DESKTOP, measure, { previous: lens });
    // A warm start can find room for one region more than the first overview did. What was drawn then is drawn again.
    const again = back.regions.map((r) => r.id);
    for (const id of drawn) expect(again).toContain(id);
    expect(kinds(checkGuarantees(back, undefined, data.nodes.length))).toEqual({});
  });

  it("the group region opens too, and names every region folded into it", () => {
    const lens = layoutCanopy(data, DESKTOP, measure, { focus: "cobalt", previous: overview });
    const group = lens.regions.find((r) => r.members)!;
    expect(group).toBeDefined();
    const onGroup = layoutCanopy(data, DESKTOP, measure, { focus: group.id, previous: lens });
    const opened = onGroup.regions.find((r) => r.id === group.id)!;
    expect(opened).toBeDefined();
    expect(shareOf(onGroup, group.id)).toBeGreaterThan(shareOf(lens, group.id));
    const names = onGroup.tufts.filter((t) => t.region === group.id && t.label).map((t) => t.id);
    expect(names.sort()).toEqual([...opened.members!].sort());
    expect(kinds(checkGuarantees(onGroup, undefined, data.nodes.length))).toEqual({});
  });

  it("on a phone nothing is left to fold: the region stays drawn, at the size it has", () => {
    const phone: Viewport = { width: 390, height: 760 };
    const small = layoutCanopy(data, phone, measure);
    expect(small.regions.map((r) => r.id)).toEqual(["profile", "group:more"]);
    const lens = layoutCanopy(data, phone, measure, { focus: "profile", previous: small });
    expect(lens.regions.map((r) => r.id)).toEqual(["profile", "group:more"]);
    expect(shareOf(lens, "profile")).toBeGreaterThan(shareOf(small, "profile") * 0.98);
    expect(kinds(checkGuarantees(lens, undefined, data.nodes.length))).toEqual({});
  });
});

describe("lens in a small grove", () => {
  const viewport: Viewport = { width: 1112, height: 792 };

  it("two regions: the one in the lens grows, the other keeps its title", () => {
    const data = memory([
      ["garden", 60],
      ["kitchen", 50],
    ]);
    const overview = layoutCanopy(data, viewport, measure);
    expect(overview.regions.map((r) => r.id)).toEqual(["garden", "kitchen"]);
    for (const id of ["garden", "kitchen"]) {
      const lens = layoutCanopy(data, viewport, measure, { focus: id, previous: overview });
      expect(lens.regions.map((r) => r.id)).toEqual(["garden", "kitchen"]);
      // Half the bed cannot grow by 1.4: it takes what a lens takes at most (72 % of the bed, less what the solver misses).
      expect(shareOf(lens, id)).toBeGreaterThan(Math.min(shareOf(overview, id) * OPENS, 0.66));
      expect(shareOf(lens, id)).toBeGreaterThan(shareOf(overview, id) * 1.25);
      expect(kinds(checkGuarantees(lens, undefined, data.nodes.length))).toEqual({});
    }
  });

  it("one region alone: it already has the whole bed, and stays as it is", () => {
    const data = memory([["garden", 60]]);
    const overview = layoutCanopy(data, viewport, measure);
    const lens = layoutCanopy(data, viewport, measure, { focus: "garden", previous: overview });
    expect(lens.regions.map((r) => r.id)).toEqual(["garden"]);
    expect(lens.focus).toBe("garden");
    expect(shareOf(lens, "garden")).toBeCloseTo(1, 6);
    expect(kinds(checkGuarantees(lens, undefined, data.nodes.length))).toEqual({});
  });
});
