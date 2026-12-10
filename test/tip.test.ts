// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { tipPlace } from "../src/react/tip.js";

describe("tooltip", () => {
  it("opens below and right of the pointer where there is room", () => {
    expect(tipPlace(100, 80, 120, 30, 800, 600)).toEqual({ left: 114, top: 94 });
  });

  it("flips to the other side at the right and bottom edge", () => {
    expect(tipPlace(760, 590, 120, 30, 800, 600)).toEqual({ left: 760 - 14 - 120, top: 590 - 14 - 30 });
    // One axis at a time.
    expect(tipPlace(760, 80, 120, 30, 800, 600)).toEqual({ left: 626, top: 94 });
  });

  it("stays inside a view narrower than the tooltip's two sides", () => {
    const at = tipPlace(100, 20, 180, 30, 200, 60);
    expect(at.left).toBeGreaterThanOrEqual(0);
    expect(at.left + 180).toBeLessThanOrEqual(200);
    expect(at.top).toBeGreaterThanOrEqual(0);
    expect(at.top + 30).toBeLessThanOrEqual(60);
  });
});
