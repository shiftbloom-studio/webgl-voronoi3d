---
"@shiftbloom-studio/webgl-voronoi3d": patch
---

The lens opens and closes in one movement. Until now two layouts with different regions could not be blended, and the canopy was cut from one to the other at the halfway point of the morph. Now a region that only one of the two layouts draws shrinks to nothing where it stands, or grows from nothing there, while the others take or give the room; its title stays until its heart gets too small for it. A region whose topics change takes them in and lets them go on the way, and regions that change places go around each other instead of passing through. `interpolateLayout` and `layoutAt` do this for any two layouts. A frame marks such a region with `untitled` once its title is not drawn, and `checkFrame` does not ask it for one. New `frame` on the canopy and on the React handle gives the frame that is on screen.

Closing the lens goes back to the overview as it was laid out before the lens opened: titles no longer move and regions no longer change places.

Sizes in the overview follow what a region holds, not how long its name is. A long title on a region that holds little is cut short there, with an ellipsis, so a nearly empty region with a long name is no longer among the largest. The whole name is shown where its heart has room for it: zoomed in, and on the region in the lens. `RegionLayout.title` and `FrameRegion.title` carry the short text when it differs from `label`; `titleSize` is that of the text drawn. Names of twelve characters or fewer are never cut.

In an opened district every quarter has a name. A region's own notes next to quarters with buildings used to land in an unnamed tuft; they now get a quarter named "other" (new optional `LayoutOptions.rest` and `Strings.rest` to rename it), or join a quarter of that name if the region has one. In such a region the names of plain topics may also go on two lines, as quarter names with buildings already did.

The note lines under an opened region's title are as long as its heart is wide where each line is drawn, instead of being cut at a fixed width. While a region is open, the trunks and branches of the other regions step back toward the colour of the ground, and the veil over them settles in instead of cutting in.
