// SPDX-License-Identifier: MIT
//
// What the layout and the morph share about the city level: how a plot becomes a block.

import { type Block, type BuildingForm, block, footprint } from "./block.js";
import { type Polygon, insetPoly } from "./geometry.js";
import type { Params } from "./types.js";

/** The sloped ring a quarter with buildings keeps at least, as a share of its inradius: the table gets the rest. */
export const CITY_RING = 0.1;

/**
 * The block on a plot of a quarter's table: the plot loses half a street on every side, the rest is the lot,
 * and the block stands on the largest rectangle of its form's proportions on that lot. null when nothing is
 * left to build on.
 */
export function blockOn(plot: Polygon, roofRadius: number, form: BuildingForm, p: Pick<Params, "slope" | "gapBlock" | "blockHeight">): { lot: Polygon; poly: Polygon; block: Block } | null {
  const lot = plot.length >= 3 ? insetPoly(plot, p.gapBlock / 2) : [];
  const rect = lot.length >= 3 ? footprint(lot, form) : null;
  // A plot too thin for its streets insets to a sliver: like an empty one, it carries no block.
  if (!rect || rect.b < 1e-3) return null;
  const made = block(rect, p.slope, roofRadius, form, { maxHeight: p.blockHeight });
  return made.roof.length < 3 ? null : { lot, poly: made.P, block: made };
}
