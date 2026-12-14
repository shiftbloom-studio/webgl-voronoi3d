// SPDX-License-Identifier: MIT
//
// The trunks: placed and tinted in place on every frame, with the colours a lens gives them and takes back.

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { frameOf, layoutCanopy } from "../src/index.js";
import { groundBuffers, placeTrunks, tintTrunks } from "../src/three/mesh.js";
import { DEFAULT_THEME } from "../src/three/theme.js";
import { grove, measure } from "./fixtures/grove.js";

const viewport = { width: 1112, height: 792 };
const QUIET = "#e8e2d4";

describe("trunks", () => {
  const data = grove(7);
  const overview = layoutCanopy(data, viewport, measure);
  const focus = overview.regions[0]!.id;
  const lens = layoutCanopy(data, viewport, measure, { focus, previous: overview });
  const colours = (t: ReturnType<typeof groundBuffers>["trunks"]) =>
    Array.from({ length: t.count }, (_, i) => {
      const c = new THREE.Color();
      t.getColorAt(i, c);
      return c.getHexString();
    });
  const base = new THREE.Color(DEFAULT_THEME.trunk).getHexString();

  it("the other regions' trunks step back in the lens, and placing them again gives every trunk its colour back", () => {
    const { trunks } = groundBuffers(frameOf(lens), lens.params, DEFAULT_THEME, 400);
    const regions = [...(trunks.userData.regions as string[])];
    expect(regions.length).toBe(trunks.count);
    tintTrunks(trunks, focus, 1, QUIET);
    const tinted = colours(trunks);
    const quiet = new THREE.Color(DEFAULT_THEME.trunk).lerp(new THREE.Color(QUIET), 1).getHexString();
    tinted.forEach((c, i) => expect(c, `stick ${i} of ${regions[i]}`).toBe(regions[i] === focus ? base : quiet));
    expect(tinted.filter((c) => c === quiet).length).toBeGreaterThan(0);
    // Half way, then all the way back.
    tintTrunks(trunks, focus, 0.5, QUIET);
    expect(new Set(colours(trunks)).size).toBe(2);
    placeTrunks(trunks, frameOf(overview), overview.params);
    expect(new Set(colours(trunks))).toEqual(new Set([base]));
    expect((trunks.userData.regions as string[]).length).toBe(trunks.count);
  });

  it("more sticks after a frame with fewer get the trunk colour, and the regions of the sticks follow", () => {
    const { trunks } = groundBuffers(frameOf(overview), overview.params, DEFAULT_THEME, 400);
    const few = trunks.count;
    placeTrunks(trunks, frameOf(lens), lens.params);
    placeTrunks(trunks, frameOf(overview), overview.params);
    expect(trunks.count).toBe(few);
    placeTrunks(trunks, frameOf(lens), lens.params);
    expect(new Set(colours(trunks))).toEqual(new Set([base]));
    tintTrunks(trunks, focus, 1, QUIET);
    const regions = trunks.userData.regions as string[];
    colours(trunks).forEach((c, i) => expect(c === base, `stick ${i}`).toBe(regions[i] === focus));
  });
});
