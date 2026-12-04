// SPDX-License-Identifier: MIT
//
// Timing of the morph (spec 3.9) and the area boost that lets the canopy open where search hits are.

import type { NodeInput, RegionInput } from "./types.js";

/** CSS-style cubic-bezier easing: x is time in [0, 1], the result is progress (may overshoot 1). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sx(t) - x;
      if (Math.abs(err) < 1e-6) break;
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    // Newton can leave [0, 1] on flat stretches; bisection finishes the job there.
    if (t < 0 || t > 1 || Math.abs(sx(t) - x) > 1e-4) {
      let lo = 0;
      let hi = 1;
      t = x;
      for (let i = 0; i < 30; i++) {
        if (sx(t) < x) lo = t;
        else hi = t;
        t = (lo + hi) / 2;
      }
    }
    return sy(t);
  };
}

/** Bloom Ease from the brand book: cubic-bezier(0.22, 1.1, 0.36, 1). */
export const bloomEase: (x: number) => number = cubicBezier(0.22, 1.1, 0.36, 1);

/** Durations of the morph in ms: the whole move, leaves shrinking at the start, leaves regrowing at the end. */
export const MORPH = { duration: 600, shrink: 120, regrow: 240 } as const;

/**
 * How far one leaf has regrown at `elapsed` ms into a morph, 0..1. Leaves regrow in the last `regrow` ms,
 * staggered by rank: the most important ones (next to the table) first, every leaf done by the end.
 */
export function regrowOf(elapsed: number, rank: number): number {
  const window = MORPH.regrow / 2;
  const start = MORPH.duration - MORPH.regrow + (1 - Math.min(1, Math.max(0, rank))) * (MORPH.regrow - window);
  return Math.min(1, Math.max(0, (elapsed - start) / window));
}

/**
 * Query-driven areas (spec 3.9): an area multiplier per top-level region from weighted search hits,
 * `1 + hits · k`, capped so no region's share of the free bed exceeds `maxShare`. Returns null when there
 * is nothing to boost (no hits, or plain ids without weights: those only dim, they do not move the canopy).
 */
export function searchBoost(
  regions: readonly RegionInput[],
  nodes: readonly NodeInput[],
  hits: ReadonlyMap<string, number> | null | undefined,
  { k = 2, maxShare = 0.4 }: { k?: number; maxShare?: number } = {},
): Map<string, number> | null {
  if (!hits || hits.size === 0) return null;
  const parent = new Map(regions.map((r) => [r.id, r.parent ?? null]));
  const top = (id: string) => {
    const seen = new Set<string>();
    let cur = id;
    for (;;) {
      const up = parent.get(cur);
      if (!up || !parent.has(up) || seen.has(cur)) return cur;
      seen.add(cur);
      cur = up;
    }
  };
  const tops = regions.filter((r) => !r.parent || !parent.has(r.parent));
  const size = new Map<string, number>(tops.map((r) => [r.id, 0]));
  const score = new Map<string, number>();
  for (const n of nodes) {
    const t = top(n.region);
    size.set(t, (size.get(t) ?? 0) + 1);
    const w = hits.get(n.id);
    if (w !== undefined && Number.isFinite(w) && w > 0) score.set(t, (score.get(t) ?? 0) + w);
  }
  if (score.size === 0) return null;
  const best = Math.max(...score.values());
  const share = (r: RegionInput) => r.weight ?? size.get(r.id) ?? 0;
  const boost = new Map(tops.map((r) => [r.id, 1 + (k * (score.get(r.id) ?? 0)) / best]));
  // Cap: a boosted region may not take more than maxShare of what the shares split. A few rounds settle it
  // (lowering one region's boost raises everyone else's share a little).
  for (let round = 0; round < 6; round++) {
    const total = tops.reduce((s, r) => s + share(r) * boost.get(r.id)!, 0);
    if (total <= 0) break;
    let changed = false;
    for (const r of tops) {
      const b = boost.get(r.id)!;
      const part = (share(r) * b) / total;
      if (part > maxShare + 1e-9 && b > 1) {
        const others = total - share(r) * b;
        // share·b' / (others + share·b') = maxShare  →  b' = maxShare·others / ((1 − maxShare)·share)
        const capped = Math.max(1, (maxShare * others) / ((1 - maxShare) * Math.max(share(r), 1e-9)));
        boost.set(r.id, capped);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return boost;
}
