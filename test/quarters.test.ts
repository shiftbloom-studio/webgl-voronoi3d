// SPDX-License-Identifier: MIT
//
// The quarters of an opened district: every tuft that carries leaves has a name, also the one that takes the
// notes the district holds outside its topics.

import { describe, expect, it } from "vitest";
import { type Viewport, checkGuarantees, layoutCanopy } from "../src/index.js";
import { LONG_PLAIN, TWO_QUARTERS, mixedCity } from "./fixtures/city.js";
import { grove, measure } from "./fixtures/grove.js";

const kinds = (v: { kind: string }[]) => v.reduce<Record<string, number>>((m, x) => ((m[x.kind] = (m[x.kind] ?? 0) + 1), m), {});
/** A desktop window with a side panel and a header, and the same with a second panel open on the right. */
const SCREENS: Viewport[] = [
  { width: 1440, height: 900, inset: { top: 92, right: 16, bottom: 16, left: 312 } },
  { width: 1440, height: 900, inset: { top: 92, right: 432, bottom: 16, left: 312 } },
  { width: 2228, height: 1180, inset: { top: 92, right: 16, bottom: 16, left: 312 } },
];

describe("a district with two quarters, one of them with buildings, and notes of its own", () => {
  const data = mixedCity();
  const own = data.nodes.filter((n) => n.region === TWO_QUARTERS).map((n) => n.id);

  for (const viewport of SCREENS) {
    const at = `${viewport.width}x${viewport.height}, right ${viewport.inset!.right}`;
    const overview = layoutCanopy(data, viewport, measure);

    it(`in the lens every tuft with leaves has a name (${at})`, () => {
      const lens = layoutCanopy(data, viewport, measure, { focus: TWO_QUARTERS, previous: overview });
      const tufts = lens.tufts.filter((t) => t.region === TWO_QUARTERS);
      expect(tufts.filter((t) => t.leaves.length && !t.label).map((t) => t.id)).toEqual([]);
      // The district's own notes sit together on the quarter that is named for them, and nowhere else.
      const rest = tufts.filter((t) => t.leaves.some((l) => own.includes(l.node)));
      expect(rest.map((t) => t.label)).toEqual(["other"]);
      expect(rest[0]!.leaves.map((l) => l.node).sort()).toEqual([...own].sort());
      expect(Number.isFinite(rest[0]!.labelZoom)).toBe(true);
      // The two topics keep their names and their buildings.
      expect(tufts.map((t) => t.label).filter(Boolean).sort()).toEqual(["moorings", "other", "tides · charts"]);
      expect(lens.buildings.filter((b) => b.region === TWO_QUARTERS).length).toBe(3);
      expect(kinds(checkGuarantees(lens, undefined, data.nodes.length))).toEqual({});
    });

    it(`and in the overview (${at})`, () => {
      const tufts = overview.tufts.filter((t) => t.region === TWO_QUARTERS);
      expect(tufts.filter((t) => t.leaves.length && !t.label).map((t) => t.id)).toEqual([]);
      expect(kinds(checkGuarantees(overview, undefined, data.nodes.length))).toEqual({});
    });
  }

  it("the name is the host's to give", () => {
    const lens = layoutCanopy(data, SCREENS[0]!, measure, { focus: TWO_QUARTERS, rest: "everything else" });
    expect(lens.tufts.filter((t) => t.region === TWO_QUARTERS && t.leaves.some((l) => own.includes(l.node))).map((t) => t.label)).toEqual(["everything else"]);
  });

  it("a quarter the district already has under that name takes the notes", () => {
    const named = { ...data, regions: data.regions.map((r) => (r.id === `${TWO_QUARTERS}/1` ? { ...r, label: "other" } : r)) };
    const lens = layoutCanopy(named, SCREENS[0]!, measure, { focus: TWO_QUARTERS });
    const tufts = lens.tufts.filter((t) => t.region === TWO_QUARTERS);
    expect(tufts.filter((t) => t.label === "other").map((t) => t.id)).toEqual([`${TWO_QUARTERS}/1`]);
    expect(tufts.find((t) => t.label === "other")!.leaves.length).toBe(own.length + 9);
    expect(tufts.filter((t) => t.leaves.length && !t.label)).toEqual([]);
  });
});

describe("a plain topic with a long name next to quarters with buildings", () => {
  const data = mixedCity();

  it("is set on two lines when that needs less room, like the quarters with buildings", () => {
    const viewport = SCREENS[0]!;
    const lens = layoutCanopy(data, viewport, measure, { focus: "atlas" });
    const tuft = lens.tufts.find((t) => t.id === LONG_PLAIN)!;
    expect(tuft.city).toBeUndefined();
    expect(tuft.labelLines).toEqual(["embeddings", "· cache"]);
    expect(tuft.labelSize).toEqual({ width: measure("embeddings", "topic").width, height: 40 });
    // A short name stays on one line.
    expect(lens.tufts.find((t) => t.id === "atlas/2")!.labelLines).toBeUndefined();
    expect(kinds(checkGuarantees(lens, undefined, data.nodes.length))).toEqual({});
  });

  it("in a grove without buildings names stay on one line", () => {
    const plain = { ...grove(7), regions: grove(7).regions.map((r) => (r.id === "library/reading" ? { ...r, label: "reading · lists" } : r)) };
    const lens = layoutCanopy(plain, { width: 1280, height: 800 }, measure, { focus: "library" });
    expect(lens.tufts.find((t) => t.id === "library/reading")!.label).toBe("reading · lists");
    expect(lens.tufts.some((t) => t.labelLines)).toBe(false);
  });
});
