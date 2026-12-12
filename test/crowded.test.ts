// SPDX-License-Identifier: MIT
//
// The lens in a crowded grove: many regions, several of them with a long name and next to nothing inside.
// Their titles take most of the bed, and a click on a region still has to open it.

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type CanopyLayout, type NodeInput, type RegionInput, type Viewport, checkFrame, checkGuarantees, interpolateLayout, layoutCanopy, polyArea } from "../src/index.js";
import { grove, measure } from "./fixtures/grove.js";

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
 * 1.18 times as wide, enough to see at a glance and to give the heart room for its list. The layout takes a lens
 * as it is from 1.45 times, and asks for 1.6 where it has to make room; the rest is slack.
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

/**
 * What a layout draws, as one short hash: every cell, heart, tuft, label zoom and leaf, numbers to 1e-6. The hashes
 * in this file were written from the code as it was before a crowded lens folded anything, so a hash that changes
 * means a layout changed that was meant to stay.
 */
function digest(layout: CanopyLayout): string {
  const drawn = {
    focus: layout.focus,
    regions: layout.regions.map((r) => [r.id, r.cell, r.poly, r.heart.c, r.heart.r, r.members]),
    tufts: layout.tufts.map((t) => [t.id, t.region, t.poly, t.labelZoom, t.leaves.map((l) => [l.node, l.p, l.y])]),
    sites: layout.sites,
    weights: layout.weights,
    nodeRegion: layout.nodeRegion,
  };
  const json = JSON.stringify(drawn, (_, v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : v));
  return createHash("sha256").update(json).digest("hex").slice(0, 16);
}

/**
 * Nodes that are not where the layout says: each one is a leaf on a tuft or a building of a region that is drawn,
 * and `nodeRegion` names that region, that tuft, that building, or a topic of that region too small to get a tuft
 * of its own.
 */
function misplaced(layout: CanopyLayout, data: { regions: RegionInput[]; nodes: NodeInput[] }): string[] {
  const wrong: string[] = [];
  const drawn = new Set(layout.regions.map((r) => r.id));
  const parent = new Map(data.regions.map((r) => [r.id, r.parent ?? null]));
  const on = new Map<string, { id: string; region: string; tuft?: string }>();
  for (const t of layout.tufts) for (const l of t.leaves) on.set(l.node, t);
  for (const b of layout.buildings) for (const l of b.leaves) on.set(l.node, b);
  for (const n of data.nodes) {
    const at = layout.nodeRegion[n.id];
    const tuft = on.get(n.id);
    if (!at || !tuft || !drawn.has(tuft.region) || (at !== tuft.id && at !== tuft.tuft && at !== tuft.region && parent.get(at) !== tuft.region)) wrong.push(`${n.id}: in ${at}, on ${tuft?.id}`);
  }
  return wrong;
}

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

  it("on a phone nothing is left to fold: the lens is the one it always was", () => {
    const phone: Viewport = { width: 390, height: 760 };
    const small = layoutCanopy(data, phone, measure);
    expect(small.regions.map((r) => r.id)).toEqual(["profile", "group:more"]);
    const lens = layoutCanopy(data, phone, measure, { focus: "profile", previous: small });
    expect(lens.regions.map((r) => r.id)).toEqual(["profile", "group:more"]);
    // The little the lens can take here, it takes: its topic names get the room they ask for.
    expect(shareOf(lens, "profile")).toBeGreaterThan(shareOf(small, "profile") * 1.04);
    expect(digest(lens)).toBe(UNCHANGED["phone, lens on profile"]);
    expect(digest(layoutCanopy(data, phone, measure, { focus: "group:more", previous: small }))).toBe(UNCHANGED["phone, lens on the group"]);
    expect(kinds(checkGuarantees(lens, undefined, data.nodes.length))).toEqual({});
  });
});

/** Written from the code before the fix, see `digest`. */
const UNCHANGED: Record<string, string> = {
  "phone, lens on profile": "5d57c5d24da1c1be",
  "phone, lens on the group": "f93947a2dd9eb562",
  "dead end after folding": "f80d54768ca1e8d8",
  "desktop, lens on library": "9a021d4d5079ddfd",
  "desktop, lens on inbox, cold": "54b43ba92d0d0e9e",
  "wide, lens on studio": "b3a25ca11f267ff9",
  "wide, lens on kitchen, cold": "d32ecb4c3dcf0d3b",
  "wide desktop, lens on library": "d52b332c61ad5869",
};

describe("lens with nothing left to fold", () => {
  // Two regions that hold something and two that are mostly a name, on a phone: the overview draws three regions.
  const data = memory([
    ["garden", 60],
    ["kitchen", 50],
    ["a-very-long-name-for-a-shed", 2],
    ["greenhouse-and-cold-frames", 3],
  ]);
  const phone: Viewport = { width: 390, height: 760 };
  const overview = layoutCanopy(data, phone, measure);

  it("folding does not open the lens either: the grove is drawn as before, every node where it was", () => {
    expect(overview.regions.map((r) => r.id)).toEqual(["garden", "kitchen", "group:more"]);
    const lens = layoutCanopy(data, phone, measure, { focus: "garden", previous: overview });
    // The search folded kitchen away on the way and took that back.
    expect(lens.regions.map((r) => r.id)).toEqual(["garden", "kitchen", "group:more"]);
    expect(misplaced(lens, data)).toEqual([]);
    expect(lens.nodeRegion).toEqual(overview.nodeRegion);
    expect(digest(lens)).toBe(UNCHANGED["dead end after folding"]);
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

describe("a group that only the lens made", () => {
  const data = grove(7);
  const viewport: Viewport = { width: 760, height: 900 };
  const overview = layoutCanopy(data, viewport, measure);
  const lens = layoutCanopy(data, viewport, measure, { focus: "studio", previous: overview });

  it("the lens on studio folds the two smallest regions", () => {
    expect(overview.regions.some((r) => r.members)).toBe(false);
    expect(lens.regions.find((r) => r.members)?.members).toEqual(["inbox", "kitchen"]);
    expect(shareOf(lens, "studio")).toBeGreaterThan(shareOf(overview, "studio") * OPENS);
    expect(misplaced(lens, data)).toEqual([]);
  });

  it("a focus on that group gives the grove without it, every region drawn again", () => {
    // Without the lens on studio nothing is folded, so there is no group to open. The renderer sees that the
    // focus is not among the regions and leaves the lens.
    const onGroup = layoutCanopy(data, viewport, measure, { focus: "group:more", previous: lens });
    expect(onGroup.regions.map((r) => r.id).sort()).toEqual(overview.regions.map((r) => r.id).sort());
    expect(misplaced(onGroup, data)).toEqual([]);
    expect(kinds(checkGuarantees(onGroup, undefined, data.nodes.length))).toEqual({});
  });
});

describe("groves in which the lens already opened are laid out as before", () => {
  const WIDE: Viewport = { width: 1600, height: 1000 };
  const CASES: [string, number, Viewport, string, boolean][] = [
    ["desktop, lens on library", 7, { width: 1112, height: 792 }, "library", true],
    ["desktop, lens on inbox, cold", 7, { width: 1112, height: 792 }, "inbox", false],
    ["wide, lens on studio", 21, WIDE, "studio", true],
    ["wide, lens on kitchen, cold", 99, WIDE, "kitchen", false],
  ];
  for (const [name, seed, viewport, focus, warm] of CASES) {
    it(name, () => {
      const data = grove(seed);
      const overview = layoutCanopy(data, viewport, measure);
      const lens = layoutCanopy(data, viewport, measure, { focus, previous: warm ? overview : null });
      expect(lens.regions.length).toBe(overview.regions.length);
      expect(digest(lens)).toBe(UNCHANGED[name]);
    });
  }
});

describe("a lens that opens without folding folds nothing", () => {
  it("library on a wide desktop grows by a little under one and a half, and that is taken", () => {
    const data = grove(7);
    const overview = layoutCanopy(data, DESKTOP, measure);
    const lens = layoutCanopy(data, DESKTOP, measure, { focus: "library", previous: overview });
    expect(lens.regions.length).toBe(overview.regions.length);
    expect(shareOf(lens, "library")).toBeGreaterThan(shareOf(overview, "library") * OPENS);
    expect(digest(lens)).toBe(UNCHANGED["wide desktop, lens on library"]);
  });
});

describe("lens in a crowded grove with buildings", () => {
  // The same memory with a city on two of its large regions: three buildings on each of their first two topics,
  // and half of what those topics hold moves onto them.
  const BUILT = ["shiftbloom", "rhizome"];
  const plain = memory(SCOPES);
  const blocks: RegionInput[] = BUILT.flatMap((name) => [0, 1].flatMap((t) => ["drafts", "plans", "logs"].map((b) => ({ id: `${name}/${t}/${b}`, parent: `${name}/${t}`, label: b }))));
  const at = new Map<string, number>();
  const data = {
    regions: [...plain.regions, ...blocks],
    nodes: plain.nodes.map((n) => {
      const mine = blocks.filter((b) => b.parent === n.region);
      const k = at.get(n.region) ?? 0;
      at.set(n.region, k + 1);
      return mine.length && k % 2 ? { ...n, region: mine[((k - 1) / 2) % mine.length]!.id } : n;
    }),
  };
  const overview = layoutCanopy(data, DESKTOP, measure);
  const drawn = overview.regions.filter((r) => !r.members).map((r) => r.id);
  /** Buildings stand on a quarter that is drawn, in a region that is drawn; a folded region has none. */
  const homeless = (layout: CanopyLayout) => {
    const tufts = new Map(layout.tufts.map((t) => [t.id, t.region]));
    const folded = new Set(layout.regions.flatMap((r) => r.members ?? []));
    return layout.buildings.filter((b) => tufts.get(b.tuft) !== b.region || !layout.regions.some((r) => r.id === b.region && !r.members) || folded.has(b.region)).map((b) => b.id);
  };

  it("the overview builds on both regions", () => {
    for (const name of BUILT) expect(overview.buildings.filter((b) => b.region === name).length).toBeGreaterThan(0);
    expect(homeless(overview)).toEqual([]);
    expect(misplaced(overview, data)).toEqual([]);
    expect(kinds(checkGuarantees(overview, undefined, data.nodes.length))).toEqual({});
  });

  it("every region opens, and every node stays on something that is drawn", () => {
    const closed: string[] = [];
    for (const id of drawn) {
      const lens = layoutCanopy(data, DESKTOP, measure, { focus: id, previous: overview });
      const before = shareOf(overview, id);
      const after = shareOf(lens, id);
      if (!(after >= before * OPENS)) closed.push(`${id}: ${(before * 100).toFixed(1)} % -> ${(after * 100).toFixed(1)} %`);
      expect(homeless(lens), `buildings with the lens on ${id}`).toEqual([]);
      expect(misplaced(lens, data), `nodes with the lens on ${id}`).toEqual([]);
    }
    expect(closed).toEqual([]);
  }, 240_000);

  for (const id of BUILT) {
    it(`the lens on ${id} keeps every guarantee and its buildings`, () => {
      const lens = layoutCanopy(data, DESKTOP, measure, { focus: id, previous: overview });
      expect(lens.buildings.filter((b) => b.region === id).length).toBeGreaterThan(0);
      expect(kinds(checkGuarantees(lens, undefined, data.nodes.length))).toEqual({});
    });
  }

  it("a region folded with its buildings has none drawn, and its nodes sit on the one tuft it keeps", () => {
    const phone: Viewport = { width: 390, height: 760 };
    const small = layoutCanopy(data, phone, measure);
    const group = small.regions.find((r) => r.members)!;
    for (const name of BUILT) expect(group.members).toContain(name);
    expect(small.buildings).toEqual([]);
    const lens = layoutCanopy(data, phone, measure, { focus: "profile", previous: small });
    const onGroup = layoutCanopy(data, phone, measure, { focus: group.id, previous: small });
    for (const layout of [small, lens, onGroup]) {
      expect(layout.buildings).toEqual([]);
      expect(misplaced(layout, data)).toEqual([]);
      for (const n of data.nodes.filter((x) => x.region.startsWith("shiftbloom/"))) expect(layout.nodeRegion[n.id]).toBe("shiftbloom");
      expect(kinds(checkGuarantees(layout, undefined, data.nodes.length))).toEqual({});
    }
  });

  it("the dead end after a fold gives the buildings back with the regions", () => {
    // Two regions with a city and two that are mostly a name, on a small screen. The lens on the group folds a
    // region with buildings into it, does not open either, and what is drawn is the grove as it was.
    const built = memory([
      ["garden", 60],
      ["kitchen", 50],
      ["a-very-long-name-for-a-shed", 2],
      ["greenhouse-and-cold-frames", 3],
    ]);
    const sheds: RegionInput[] = ["garden", "kitchen"].flatMap((name) => ["beds", "tools"].map((b) => ({ id: `${name}/0/${b}`, parent: `${name}/0`, label: b })));
    let k = 0;
    const city = { regions: [...built.regions, ...sheds], nodes: built.nodes.map((n) => (n.region.endsWith("/0") && k++ % 2 ? { ...n, region: `${n.region}/${k % 4 < 2 ? "beds" : "tools"}` } : n)) };
    const narrow: Viewport = { width: 560, height: 700 };
    const small = layoutCanopy(city, narrow, measure);
    expect(small.regions.map((r) => r.id)).toEqual(["garden", "kitchen", "group:more"]);
    expect(small.buildings.length).toBe(4);
    const lens = layoutCanopy(city, narrow, measure, { focus: "group:more", previous: small });
    expect(lens.regions.map((r) => r.id)).toEqual(small.regions.map((r) => r.id));
    expect(shareOf(lens, "group:more")).toBeLessThan(shareOf(small, "group:more") * 1.1);
    expect(lens.buildings.map((b) => b.id).sort()).toEqual(small.buildings.map((b) => b.id).sort());
    expect(lens.nodeRegion).toEqual(small.nodeRegion);
    expect(homeless(lens)).toEqual([]);
    expect(misplaced(lens, city)).toEqual([]);
    expect(kinds(checkGuarantees(lens, undefined, city.nodes.length))).toEqual({});
  });
});
