// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { DEG, layoutCanopy, resolveParams } from "../src/index.js";
import { clampView, lensZoom, projection, toPlan, toScreen, viewOn, zoomAt } from "../src/three/view.js";
import { cityGrove } from "./fixtures/city.js";
import { grove, measure } from "./fixtures/grove.js";

const p = resolveParams();
const screen = { width: 1280, height: 800, inset: { top: 0, right: 300, bottom: 0, left: 0 } };

describe("turntable", () => {
  it("never tilts past maxTilt and never zooms out past the whole grove", () => {
    const v = clampView({ azimuth: 0, tilt: 80 * DEG, zoom: 0.2, center: [50, 50] }, p);
    expect(v.tilt).toBe(p.maxTilt);
    expect(v.zoom).toBe(1);
    expect(v.center).toEqual([0, 0]);
  });

  it("maps a screen point to the canopy plane and back", () => {
    const pr = projection({ azimuth: 0.7, tilt: 40 * DEG, zoom: 2.3, center: [5, -3] }, screen, p);
    for (const [x, z] of [
      [0, 0],
      [40, -12],
      [-73, 55],
    ] as const) {
      const s = toScreen(pr, x, 0, z);
      const q = toPlan(pr, s[0], s[1]);
      expect(q[0]).toBeCloseTo(x, 9);
      expect(q[1]).toBeCloseTo(z, 9);
    }
  });

  it("keeps the point under the pointer in place while zooming", () => {
    const v = { azimuth: -0.4, tilt: 30 * DEG, zoom: 1.5, center: [0, 0] as [number, number] };
    const before = toPlan(projection(v, screen, p), 700, 300);
    const next = zoomAt(v, screen, p, 1.6, 700, 300);
    const after = toPlan(projection(next, screen, p), 700, 300);
    expect(after[0]).toBeCloseTo(before[0], 6);
    expect(after[1]).toBeCloseTo(before[1], 6);
  });

  it("centres a world point in the safe rectangle", () => {
    const v = viewOn({ azimuth: 1, tilt: 35 * DEG, zoom: 1, center: [0, 0] }, screen, p, 20, 3, -10, 4);
    const s = toScreen(projection(v, screen, p), 20, 3, -10);
    expect(s[0]).toBeCloseTo((1280 - 300) / 2, 6);
    expect(s[1]).toBeCloseTo(400, 6);
  });
});

describe("lens camera", () => {
  const at = (tilt: number) => ({ azimuth: -0.6, tilt, zoom: 1, center: [0, 0] as [number, number] });
  const none = { top: 0, right: 0, bottom: 0, left: 0 };

  it("on a grove without buildings is the camera of 0.1: the region fills the view, names take it at most 12 % further", () => {
    let capped = 0;
    for (const [vp, seed] of [
      [{ width: 760, height: 900 }, 7],
      [{ width: 1600, height: 700 }, 21],
      [{ width: 1280, height: 800 }, 7],
      // Lenses that open and still have names asking for more: the first three screens have none left, since a
      // region that kept its overview size in the lens (which is where their capped names came from) now grows.
      [{ width: 560, height: 700 }, 21],
      [{ width: 1024, height: 600 }, 7],
    ] as const) {
      const data = grove(seed);
      const overview = layoutCanopy(data, vp, measure);
      for (const id of overview.regions.filter((r) => !r.members).map((r) => r.id)) {
        const lens = layoutCanopy(data, vp, measure, { focus: id, previous: overview });
        const r = lens.regions.find((x) => x.id === id)!;
        const q = lens.params;
        // The rule of 0.1, written out here on purpose.
        const fit = (q.bedRadius * 0.95) / (Math.max(...r.poly.map((v) => Math.hypot(v[0] - r.c[0], v[1] - r.c[1]))) + q.trunk * 0.35);
        const need = Math.max(1, ...lens.tufts.filter((t) => t.region === id && t.label && Number.isFinite(t.labelZoom)).map((t) => t.labelZoom));
        const was = Math.min(2.4, Math.max(1, Math.min(Math.max(fit, need * 1.002), fit * 1.12)));
        // Whatever the screen: room left on a wide screen does not move this camera.
        for (const size of [vp, { width: 2400, height: 700 }, { width: 700, height: 2400 }]) expect(lensZoom(lens, r, at(q.maxTilt), { ...size, inset: none })).toBe(was);
        if (need > fit * 1.12 && fit > 1) capped++;
      }
    }
    // The cases the rule is about: names that ask for more than the camera gives.
    expect(capped).toBeGreaterThan(3);
  }, 60_000);

  it("on a district with buildings goes further when names need it and the screen has room", () => {
    const vp = { width: 1280, height: 800 };
    const data = cityGrove(7);
    const overview = layoutCanopy(data, vp, measure);
    const lens = layoutCanopy(data, vp, measure, { focus: "studio", previous: overview });
    const r = lens.regions.find((x) => x.id === "studio")!;
    const q = lens.params;
    const fit = (q.bedRadius * 0.95) / (Math.max(...r.poly.map((v) => Math.hypot(v[0] - r.c[0], v[1] - r.c[1]))) + q.trunk * 0.35);
    const wide = { ...vp, inset: none };
    const zoom = lensZoom(lens, r, at(q.maxTilt), wide);
    expect(zoom).toBeGreaterThan(fit * 1.12);
    expect(zoom).toBeLessThanOrEqual(2.4);
    // The whole region is still on screen.
    const pr = projection(viewOn({ ...at(q.maxTilt), zoom }, wide, q, r.c[0], -q.trunk * 0.35, r.c[1], zoom), wide, q);
    for (const v of r.poly) {
      const s = toScreen(pr, v[0], 0, v[1]);
      expect(s[0]).toBeGreaterThan(-vp.width * 0.15);
      expect(s[0]).toBeLessThan(vp.width * 1.15);
    }
  });
});
