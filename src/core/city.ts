// SPDX-License-Identifier: MIT
//
// What the layout and the morph share about the city level: how a plot becomes a block.

import { type Block, type BuildingForm, block } from "./block.js";
import { type Polygon, insetPoly } from "./geometry.js";
import type { Params } from "./types.js";

/** The sloped ring a quarter with buildings keeps at least, as a share of its inradius: the table gets the rest. */
export const CITY_RING = 0.1;

/**
 * The block on a plot of a quarter's table: the plot loses half a street on every side, the rest is the
 * footprint. null when nothing is left to build on.
 */
export function blockOn(plot: Polygon, roofRadius: number, form: BuildingForm, p: Pick<Params, "slope" | "gapBlock" | "blockHeight">): { poly: Polygon; block: Block } | null {
  const poly = plot.length >= 3 ? insetPoly(plot, p.gapBlock / 2) : [];
  if (poly.length < 3) return null;
  const made = block(poly, p.slope, roofRadius, form, { maxHeight: p.blockHeight });
  // A plot too thin for its streets insets to a sliver: like an empty one, it carries no block.
  return made.r < 1e-3 || made.roof.length < 3 ? null : { poly, block: made };
}
