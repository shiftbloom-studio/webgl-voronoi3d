// SPDX-License-Identifier: MIT
//
// The morph is one movement: between two frames next to each other no region and no tuft jumps, also when
// regions fold into the group region on the way, or come back out of it.

import { describe, expect, it } from "vitest";
import { type CanopyFrame, type CanopyLayout, type Polygon, type Viewport, checkFrame, frameOf, interpolateLayout, layoutAt, layoutCanopy, polyArea, polyCentroid } from "../src/index.js";
import { DESKTOP, LAPTOP, SCOPES, memory } from "./fixtures/crowded.js";
import { grove, measure } from "./fixtures/grove.js";

const STEPS = 60;

/**
 * The largest step between two neighbouring frames of a morph cut into `STEPS` equal parts: the area a region
 * or tuft gains or loses, as a share of the bed, and how far its centre moves, as a share of the bed's radius.
 * Something that is in one frame and not in the next counts with its whole area.
 */
function steps(frames: CanopyFrame[], layout: CanopyLayout): { region: number; tuft: number; move: number; at: string } {
  const bed = Math.abs(polyArea(layout.bed));
  const radius = layout.params.bedRadius;
  const worst = { region: 0, tuft: 0, move: 0, at: "" };
  const table = (list: { id: string; poly: Polygon }[]) => new Map(list.map((x) => [x.id, { area: Math.abs(polyArea(x.poly)), c: polyCentroid(x.poly) }]));
  for (let i = 1; i < frames.length; i++) {
    for (const kind of ["region", "tuft"] as const) {
      const a = table(kind === "region" ? frames[i - 1]!.regions : frames[i - 1]!.tufts);
      const b = table(kind === "region" ? frames[i]!.regions : frames[i]!.tufts);
      for (const id of new Set([...a.keys(), ...b.keys()])) {
        const jump = Math.abs((a.get(id)?.area ?? 0) - (b.get(id)?.area ?? 0)) / bed;
        if (jump > worst[kind]) {
          worst[kind] = jump;
          worst.at = `${kind} ${id} at frame ${i}`;
        }
        const [pa, pb] = [a.get(id), b.get(id)];
        if (kind === "region" && pa && pb) worst.move = Math.max(worst.move, Math.hypot(pa.c[0] - pb.c[0], pa.c[1] - pb.c[1]) / radius);
      }
    }
  }
  return worst;
}

const framesOf = (a: CanopyLayout, b: CanopyLayout) => Array.from({ length: STEPS + 1 }, (_, i) => (i === 0 ? frameOf(a) : interpolateLayout(a, b, i / STEPS)));
const kinds = (v: { kind: string }[]) => v.reduce<Record<string, number>>((m, x) => ((m[x.kind] = (m[x.kind] ?? 0) + 1), m), {});

/**
 * One sixtieth of a morph changes a region or a tuft by no more than this much of the bed, and moves a region's
 * centre by no more than this much of the bed's radius. Lenses that fold nothing stay inside these bounds (the
 * first test pins that; the roughest steps measured on them were 1.1 %, 2.7 % and 3.7 %), so the bounds say:
 * folding is no rougher than an ordinary lens. A region that is cut in or out at the halfway point takes its
 * whole area in one step: 15 to 23 % of the bed, and its neighbours move by a third of the radius.
 */
const AREA = 0.02;
const TUFT = 0.04;
const MOVE = 0.06;

describe("the morph glides", () => {
  const data = grove(7);

  it("a lens that folds nothing sets the measure", () => {
    const viewport: Viewport = { width: 1112, height: 792 };
    const overview = layoutCanopy(data, viewport, measure);
    const lens = layoutCanopy(data, viewport, measure, { focus: "library", previous: overview });
    expect(lens.regions.map((r) => r.id)).toEqual(overview.regions.map((r) => r.id));
    const frames = framesOf(overview, lens);
    const worst = steps(frames, lens);
    expect(worst.region, worst.at).toBeLessThan(AREA);
    expect(worst.tuft, worst.at).toBeLessThan(TUFT);
    expect(worst.move).toBeLessThan(MOVE);
    // Every region keeps its title all the way: giving it up is for regions that fold or get squeezed.
    expect(frames.flatMap((f) => f.regions.filter((r) => r.untitled).map((r) => r.id))).toEqual([]);
  });

  describe("a lens that folds two regions into a new group", () => {
    const viewport: Viewport = { width: 760, height: 900 };
    const overview = layoutCanopy(data, viewport, measure);
    const lens = layoutCanopy(data, viewport, measure, { focus: "studio", previous: overview });

    it("folds", () => {
      expect(overview.regions.some((r) => r.members)).toBe(false);
      expect(lens.regions.find((r) => r.members)?.members).toEqual(["inbox", "kitchen"]);
    });

    it("opens in one movement, through valid frames", () => {
      const frames = framesOf(overview, lens);
      const worst = steps(frames, lens);
      expect(worst.region, worst.at).toBeLessThan(AREA);
      expect(worst.tuft, worst.at).toBeLessThan(TUFT);
      expect(worst.move).toBeLessThan(MOVE);
      for (const [i, frame] of frames.entries()) if (i % 3 === 0) expect(kinds(checkFrame(frame, lens)), `frame ${i}`).toEqual({});
    });

    it("closes in one movement, through valid frames", () => {
      const back = layoutCanopy(data, viewport, measure, { previous: lens });
      const frames = framesOf(lens, back);
      const worst = steps(frames, back);
      expect(worst.region, worst.at).toBeLessThan(AREA);
      expect(worst.tuft, worst.at).toBeLessThan(TUFT);
      expect(worst.move).toBeLessThan(MOVE);
      for (const [i, frame] of frames.entries()) if (i % 3 === 0) expect(kinds(checkFrame(frame, back)), `frame ${i}`).toEqual({});
    });

    it("a lens on another region that folds others moves on from the first", () => {
      const next = layoutCanopy(data, viewport, measure, { focus: "library", previous: lens });
      const frames = framesOf(lens, next);
      const worst = steps(frames, next);
      expect(worst.region, worst.at).toBeLessThan(AREA);
      expect(worst.tuft, worst.at).toBeLessThan(TUFT);
      for (const [i, frame] of frames.entries()) if (i % 3 === 0) expect(kinds(checkFrame(frame, next)), `frame ${i}`).toEqual({});
    });

    it("interrupted on the way, it turns back from where it is", () => {
      const mid = layoutAt(overview, lens, 0.4);
      const shown = interpolateLayout(overview, lens, 0.4);
      const back = layoutCanopy(data, viewport, measure, { previous: mid });
      // The first frame of the way back is the frame that was on screen.
      const frames = [shown, ...framesOf(mid, back)];
      const worst = steps(frames, back);
      expect(worst.region, worst.at).toBeLessThan(AREA);
      expect(worst.tuft, worst.at).toBeLessThan(TUFT);
      for (const [i, frame] of frames.entries()) if (i % 3 === 0) expect(kinds(checkFrame(frame, back)), `frame ${i}`).toEqual({});
    });
  });
});

describe("regions that change places", () => {
  // Laid out again from other places, two regions can end up where the other was. Their sites then pass each
  // other on the way, and where two sites meet one cell has nothing left: it used to take the whole bed for a
  // frame or two while it asked for room.
  const data = grove(7);
  const viewport: Viewport = { width: 1112, height: 792 };
  const overview = layoutCanopy(data, viewport, measure);

  for (const [one, other] of [
    ["garden", "music"],
    ["finance", "library"],
    ["kitchen", "travel"],
  ] as const) {
    it(`${one} and ${other} pass each other without a jump`, () => {
      const swapped = layoutCanopy(data, viewport, measure, { previous: { sites: { ...overview.sites, [one]: overview.sites[other]!, [other]: overview.sites[one]! } } });
      const far = (id: string) => Math.hypot(swapped.sites[id]![0] - overview.sites[id]![0], swapped.sites[id]![1] - overview.sites[id]![1]) / overview.params.bedRadius;
      expect(far(one) + far(other), "the two did change places").toBeGreaterThan(0.5);
      const frames = framesOf(overview, swapped);
      const worst = steps(frames, swapped);
      // Half as much again as a lens may take: here two regions cross the whole bed.
      expect(worst.region, worst.at).toBeLessThan(AREA * 1.5);
      expect(worst.tuft, worst.at).toBeLessThan(TUFT * 1.5);
      // A region squeezed between the two may give up its title for a few frames, never for most of the way.
      for (const id of overview.regions.map((r) => r.id)) expect(frames.filter((f) => f.regions.find((r) => r.id === id)?.untitled).length, `frames without the title of ${id}`).toBeLessThan(STEPS / 3);
      for (const [i, frame] of frames.entries()) if (i % 3 === 0) expect(kinds(checkFrame(frame, swapped)), `frame ${i}`).toEqual({});
    });
  }
});

describe("regions that fold end as nothing", () => {
  // A region on its way out has to be gone when the morph ends, and one on its way in has to start from nothing.
  // Between sites that stay, a cell kept ground however small its weight got: 3 % of the bed on the last frame
  // before the lens had opened, and its neighbours took it in one step.
  const data = grove(7);
  const viewport: Viewport = { width: 760, height: 900 };
  const overview = layoutCanopy(data, viewport, measure);

  for (const focus of ["workshop", "travel", "library"]) {
    it(`the lens on ${focus} opens and closes without a cut at either end`, () => {
      const lens = layoutCanopy(data, viewport, measure, { focus, previous: overview });
      expect(lens.regions.find((r) => r.members)?.members?.length, "the lens folds").toBeGreaterThan(0);
      // Closing goes back to the overview the lens was opened from.
      for (const [a, b] of [
        [overview, lens],
        [lens, overview],
      ] as const) {
        const frames = framesOf(a, b);
        const worst = steps(frames, b);
        expect(worst.region, worst.at).toBeLessThan(AREA);
        expect(worst.tuft, worst.at).toBeLessThan(TUFT);
        expect(worst.move).toBeLessThan(MOVE);
        for (const [i, frame] of frames.entries()) if (i % 3 === 0) expect(kinds(checkFrame(frame, b)), `frame ${i}`).toEqual({});
      }
    });
  }
});

describe("in a crowded grove", () => {
  // Half of the regions are folded in the overview already, and the lens on a region that is little more than
  // a wide title folds most of the rest. Its name is cut short in the overview; its caption is as long as the
  // name, so the title still takes the room there that it takes whole in the lens.
  const plain = memory(SCOPES);
  const data = { ...plain, regions: plain.regions.map((r) => (r.id === "int-websiteapplication" ? { ...r, caption: "5 notes, all about one form" } : r)) };
  const overview = layoutCanopy(data, LAPTOP, measure);
  const lens = layoutCanopy(data, LAPTOP, measure, { focus: "int-websiteapplication", previous: overview });

  it("the lens folds most of what the overview draws", () => {
    expect(overview.regions.length).toBeGreaterThan(8);
    expect(lens.regions.length).toBeLessThan(overview.regions.length - 3);
  });

  it("opens and closes in one movement", () => {
    for (const [a, b] of [
      [overview, lens],
      [lens, overview],
    ] as const) {
      const frames = framesOf(a, b);
      const worst = steps(frames, b);
      expect(worst.region, worst.at).toBeLessThan(AREA);
      expect(worst.move).toBeLessThan(MOVE);
      for (const [i, frame] of frames.entries()) if (i % 3 === 0) expect(kinds(checkFrame(frame, b)), `frame ${i}`).toEqual({});
    }
  });

  it("the group region takes in what folds without a cut inside", () => {
    // The group is there before and after, with more members in the lens. Its inside used to be cut from one
    // set of members to the other at the halfway point, and a member could hold the whole group for a frame.
    const members = (l: CanopyLayout) => l.regions.find((r) => r.members)!.members!;
    expect(members(lens).length).toBeGreaterThan(members(overview).length);
    for (const [a, b] of [
      [overview, lens],
      [lens, overview],
    ] as const) {
      const frames = framesOf(a, b);
      const worst = steps(frames, b);
      expect(worst.tuft, worst.at).toBeLessThan(TUFT);
      // Halfway, the members that are there at both ends and the large ones that join or leave all have ground in the group.
      const half = frames[STEPS / 2]!;
      const inGroup = new Set(half.tufts.filter((x) => x.region === "group:more").map((x) => x.id));
      const bed = Math.abs(polyArea(lens.bed));
      const large = lens.tufts.filter((x) => x.region === "group:more" && Math.abs(polyArea(x.poly)) > 0.01 * bed).map((x) => x.id);
      expect(large.filter((id) => !members(overview).includes(id)).length, "large regions that join the group").toBeGreaterThan(0);
      for (const id of [...overview.tufts.filter((x) => x.region === "group:more").map((x) => x.id), ...large]) expect(inGroup.has(id), `${id} at the halfway point`).toBe(true);
    }
  });

  it("interrupted on the way, it turns back from where it is", () => {
    const mid = layoutAt(overview, lens, 0.4);
    const shown = interpolateLayout(overview, lens, 0.4);
    const frames = [shown, ...framesOf(mid, overview)];
    const worst = steps(frames, overview);
    expect(worst.region, worst.at).toBeLessThan(AREA);
    expect(worst.tuft, worst.at).toBeLessThan(TUFT);
    for (const [i, frame] of frames.entries()) if (i % 3 === 0) expect(kinds(checkFrame(frame, overview)), `frame ${i}`).toEqual({});
  });

  it("a lens on another region moves on from it: what comes out of the group does not push the open region aside", () => {
    const next = layoutCanopy(data, LAPTOP, measure, { focus: "profile", previous: lens });
    expect(next.regions.length).toBeGreaterThan(lens.regions.length);
    const frames = framesOf(lens, next);
    const worst = steps(frames, next);
    expect(worst.region, worst.at).toBeLessThan(AREA);
    expect(worst.move).toBeLessThan(MOVE);
    for (const [i, frame] of frames.entries()) if (i % 3 === 0) expect(kinds(checkFrame(frame, next)), `frame ${i}`).toEqual({});
  });
});

describe("a crowded grove with three times the notes, on a wide desktop", () => {
  // The case whose frames took up to 50 ms: cells that come and go next to cells that cannot get their room.
  const data = memory(SCOPES.map(([name, count]): [string, number] => [name, count * 3]));
  const overview = layoutCanopy(data, DESKTOP, measure);
  const lens = layoutCanopy(data, DESKTOP, measure, { focus: "cobalt", previous: overview });
  const finite = (frame: CanopyFrame) => frame.regions.every((r) => r.poly.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)) && Number.isFinite(r.heart.r));

  it("opens and closes in one movement, through valid frames, the same each time", () => {
    const bed = Math.abs(polyArea(lens.bed));
    for (const [a, b] of [
      [overview, lens],
      [lens, overview],
    ] as const) {
      const frames = framesOf(a, b);
      expect(JSON.stringify(interpolateLayout(a, b, 0))).toBe(JSON.stringify(frameOf(a)));
      expect(JSON.stringify(interpolateLayout(a, b, 1))).toBe(JSON.stringify(frameOf(b, 1)));
      const worst = steps(frames, b);
      expect(worst.region, worst.at).toBeLessThan(AREA);
      for (const [i, frame] of frames.entries()) {
        expect(finite(frame), `frame ${i}`).toBe(true);
        // No region takes the bed: none holds more than three times what it has at its larger end.
        for (const r of frame.regions) {
          const ends = [a, b].map((l) => l.regions.find((x) => x.id === r.id)).map((x) => (x ? Math.abs(polyArea(x.cell)) : 0));
          expect(Math.abs(polyArea(r.poly)) / bed, `${r.id} at frame ${i}`).toBeLessThanOrEqual((3 * Math.max(...ends)) / bed);
        }
        if (i % 3 === 0) expect(kinds(checkFrame(frame, b)), `frame ${i}`).toEqual({});
      }
      expect(JSON.stringify(interpolateLayout(a, b, 0.5))).toBe(JSON.stringify(frames[STEPS / 2]));
    }
  });
});
