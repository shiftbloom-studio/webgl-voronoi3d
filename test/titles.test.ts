// SPDX-License-Identifier: MIT
//
// Sizes in the overview follow what a region holds, not how long its name is: a long title on a region that
// holds little is cut short there, and whole again in the lens.

import { describe, expect, it } from "vitest";
import { type CanopyLayout, checkFrame, checkGuarantees, frameOf, interpolateLayout, layoutCanopy, polyArea } from "../src/index.js";
import { DESKTOP, LAPTOP, SCOPES, memory } from "./fixtures/crowded.js";
import { grove, measure } from "./fixtures/grove.js";

const kinds = (v: { kind: string }[]) => v.reduce<Record<string, number>>((m, x) => ((m[x.kind] = (m[x.kind] ?? 0) + 1), m), {});
const shareOf = (layout: CanopyLayout, id: string) => Math.abs(polyArea(layout.regions.find((r) => r.id === id)!.cell)) / Math.abs(polyArea(layout.bed));
const notes = new Map(SCOPES);

describe("a crowded grove on a wide desktop", () => {
  const data = memory(SCOPES);
  const overview = layoutCanopy(data, DESKTOP, measure);

  it("draws every region, and the six that hold the memory are the six largest", () => {
    // With whole titles, eighteen of the twenty-two were drawn, and the two largest held four and five notes.
    expect(overview.regions.map((r) => r.id).sort()).toEqual(SCOPES.map(([name]) => name).sort());
    const bySize = [...overview.regions].sort((a, b) => shareOf(overview, b.id) - shareOf(overview, a.id)).map((r) => r.id);
    expect(bySize.slice(0, 6).sort()).toEqual(["cobalt", "harbor", "profile", "rhizome", "shiftbloom", "stem"]);
    // No region that is little more than a name takes more than a twentieth of the bed.
    for (const r of overview.regions) if (notes.get(r.id)! < 12) expect(shareOf(overview, r.id), r.id).toBeLessThan(0.05);
    expect(kinds(checkGuarantees(overview, undefined, data.nodes.length))).toEqual({});
  });

  it("cuts long titles of regions that hold little, and leaves the labels whole", () => {
    const cut = overview.regions.filter((r) => r.title).map((r) => [r.label, r.title]);
    expect(cut).toEqual([
      ["cobalt-desktop-theme", "cobalt-de…"],
      ["int-geoengine", "int-geoen…"],
      ["int-recruiting-notes", "int-recru…"],
      ["int-website-application", "int-websi…"],
      ["int-websiteapplication", "int-websi…"],
      ["local-dev-environment", "local-dev…"],
      ["trelliswork-it", "trelliswo…"],
      ["va-dispatcher", "va-dispat…"],
    ]);
    // The size the heart is held to is that of the title as drawn, with the caption under it.
    for (const r of overview.regions.filter((x) => x.title)) expect(r.titleSize.width).toBe(Math.max(measure(r.title!, "title").width, measure(r.caption!, "caption").width));
    // A name of twelve letters or fewer is never cut, however little the region holds.
    expect(overview.regions.find((r) => r.id === "trelliswork")!.title).toBeUndefined();
  });

  it("in the lens the region has its whole title, and the others keep theirs", () => {
    const lens = layoutCanopy(data, DESKTOP, measure, { focus: "int-websiteapplication", previous: overview });
    const open = lens.regions.find((r) => r.id === "int-websiteapplication")!;
    expect(open.title).toBeUndefined();
    expect(open.titleSize.width).toBe(measure("int-websiteapplication", "title").width);
    expect(lens.regions.find((r) => r.id === "int-website-application")!.title).toBe("int-websi…");
    expect(kinds(checkGuarantees(lens, undefined, data.nodes.length))).toEqual({});
  });

  it("on the way into the lens the title is the short one until the heart holds the whole one, on valid frames", () => {
    const lens = layoutCanopy(data, DESKTOP, measure, { focus: "int-websiteapplication", previous: overview });
    const frames = Array.from({ length: 21 }, (_, i) => (i === 0 ? frameOf(overview) : interpolateLayout(overview, lens, i / 20)));
    const titles = frames.map((f) => f.regions.find((r) => r.id === "int-websiteapplication")!).map((r) => (r.untitled ? "none" : (r.title ?? "whole")));
    expect(titles[0]).toBe("int-websi…");
    expect(titles.at(-1)).toBe("whole");
    // One change, from the short title to the whole one, and never a frame without a title.
    expect(titles.filter((x) => x === "none")).toEqual([]);
    expect(titles.filter((x, i) => i > 0 && x !== titles[i - 1]).length).toBe(1);
    // The cell does not jump for the longer title: no step takes more than the lens's whole way spread evenly, twice over.
    const shares = frames.map((f) => Math.abs(polyArea(f.regions.find((r) => r.id === "int-websiteapplication")!.poly)) / Math.abs(polyArea(lens.bed)));
    const way = shares.at(-1)! - shares[0]!;
    for (let i = 1; i < shares.length; i++) expect(Math.abs(shares[i]! - shares[i - 1]!), `frame ${i}`).toBeLessThan((2 * way) / 20 + 0.01);
    for (const frame of frames) expect(kinds(checkFrame(frame, lens))).toEqual({});
  });
});

describe("what a title is cut by", () => {
  it("a grove with room keeps every title whole, in the overview and in the lens", () => {
    // Two or three regions on a wide desktop: nothing folds with whole titles, so nothing is cut (as in 0.2.0).
    const groves: [string, number][][] = [
      [
        ["a-very-long-region-name", 2],
        ["big", 300],
      ],
      [
        ["a-long-name-that-holds-much", 400],
        ["garden", 60],
        ["a-long-name-that-holds-none", 1],
      ],
    ];
    for (const scopes of groves) {
      const data = memory(scopes);
      const overview = layoutCanopy(data, DESKTOP, measure);
      expect(overview.regions.map((r) => r.id).sort()).toEqual(scopes.map(([name]) => name).sort());
      expect(overview.regions.filter((r) => r.title).map((r) => r.id)).toEqual([]);
      for (const r of overview.regions) expect(r.titleSize.width).toBe(Math.max(measure(r.label, "title").width, measure(r.caption!, "caption").width));
      for (const [focus] of scopes) {
        const lens = layoutCanopy(data, DESKTOP, measure, { focus, previous: overview });
        expect(lens.regions.filter((r) => r.title).map((r) => r.id), `lens on ${focus}`).toEqual([]);
      }
    }
  });

  it("in a crowded grove a long title on a region that holds much stays whole", () => {
    const data = memory([...SCOPES, ["a-long-name-that-holds-much", 400]]);
    const overview = layoutCanopy(data, DESKTOP, measure);
    expect(overview.regions.find((r) => r.id === "a-long-name-that-holds-much")!.title).toBeUndefined();
    expect(overview.regions.some((r) => r.title)).toBe(true);
  });

  it("the smaller the screen, the more is cut, and never fewer than three letters", () => {
    // Thirty notes in the crowded grove: on the wide desktop the title has room for more letters than on a laptop.
    const data = memory([...SCOPES, ["harbour-and-moorings", 30]]);
    const wide = layoutCanopy(data, DESKTOP, measure).regions.find((r) => r.id === "harbour-and-moorings")!;
    const small = layoutCanopy(data, LAPTOP, measure).regions.find((r) => r.id === "harbour-and-moorings")!;
    const letters = (r: typeof wide) => [...(r.title ?? r.label)].length;
    expect(letters(small)).toBeLessThanOrEqual(letters(wide));
    for (const r of [wide, small]) if (r.title) expect(letters(r)).toBeLessThanOrEqual("harbour-and-moorings".length - 2);
    expect(small.title?.endsWith("…")).toBe(true);
  });

  it("the sample grove, with names of eight letters at most, is laid out as it was", () => {
    for (const viewport of [{ width: 1112, height: 792 }, { width: 390, height: 760 }]) expect(layoutCanopy(grove(7), viewport, measure).regions.some((r) => r.title)).toBe(false);
  });
});
