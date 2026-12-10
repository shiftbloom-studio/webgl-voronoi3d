// SPDX-License-Identifier: MIT

/** Distance of the tooltip from the pointer, px. */
export const TIP_GAP = 14;

/** Where a tooltip of w x h px goes for a pointer at (x, y) in a view of width x height px. */
export function tipPlace(x: number, y: number, w: number, h: number, width: number, height: number): { left: number; top: number } {
  const side = (at: number, size: number, room: number) => {
    const after = at + TIP_GAP;
    if (after + size <= room) return after;
    // No room after the pointer: before it, and inside the view whatever happens.
    return Math.max(0, Math.min(at - TIP_GAP - size, room - size));
  };
  return { left: side(x, w, width), top: side(y, h, height) };
}
