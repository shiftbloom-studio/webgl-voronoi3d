// SPDX-License-Identifier: MIT
//
// The city level is opt-in: input without level-3 regions must give the layout it gave before the city
// existed. The snapshot next to this file holds one digest per case, written from the code before the city
// was added. A digest that changes means the layout of an existing grove changed.

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type CanopyLayout, type LayoutOptions, type Viewport, layoutCanopy } from "../src/index.js";
import { grove, measure } from "./fixtures/grove.js";

/**
 * The layout as it was serialised before the city, numbers to 1e-9. The city added two things to every layout,
 * and both are taken out again here: the list of buildings (which must be empty) and its four parameters. The floors added one more parameter.
 */
function digest(layout: CanopyLayout): string {
  const { buildings, ...rest } = layout as CanopyLayout & { buildings?: unknown[] };
  expect(buildings ?? []).toEqual([]);
  const { gapBlock: _g, blockHeight: _h, buildingZoom: _z, plazaShare: _p, floorHeight: _f, ...params } = rest.params as CanopyLayout["params"] & Record<string, unknown>;
  const json = JSON.stringify({ ...rest, params }, (_, v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 1e9) / 1e9 : v));
  return createHash("sha256").update(json).digest("hex");
}

const CASES: [string, number, number, Viewport, LayoutOptions?][] = [
  ["desktop, seed 7", 7, 1, { width: 1112, height: 792 }],
  ["desktop, seed 21", 21, 1, { width: 1112, height: 792 }],
  ["desktop, seed 99", 99, 1, { width: 1112, height: 792 }],
  ["wide, seed 7", 7, 1, { width: 1600, height: 1000 }],
  ["tall, seed 21", 21, 1, { width: 760, height: 900 }],
  ["phone (grouped), seed 7", 7, 1, { width: 390, height: 760 }],
  ["1.8x the nodes, seed 5", 5, 1.8, { width: 1112, height: 792 }],
  ["panel inset, seed 21", 21, 1, { width: 1600, height: 1000, inset: { top: 0, right: 420, bottom: 0, left: 0 } }],
  ["lens on library, seed 7", 7, 1, { width: 1112, height: 792 }, { focus: "library" }],
  ["lens on inbox, seed 7", 7, 1, { width: 1112, height: 792 }, { focus: "inbox" }],
  ["lens on studio, seed 99", 99, 1, { width: 760, height: 900 }, { focus: "studio" }],
];

describe("without level-3 regions the layout is what it was before the city", () => {
  for (const [name, seed, scale, viewport, options] of CASES) {
    it(name, () => {
      const data = grove(seed, scale);
      expect(digest(layoutCanopy(data, viewport, measure, options))).toMatchSnapshot();
    });
  }
});
