---
"@shiftbloom-studio/webgl-voronoi3d": patch
---

A lens that folds regions into the group region opens and closes in one movement. Until now two layouts with different regions could not be blended, and the canopy was cut from one to the other at the halfway point of the morph. Now a region that only one of the two layouts draws shrinks to nothing where it stands, or grows from nothing there, while the others take or give the room; its title stays until its heart gets too small for it. `interpolateLayout` and `layoutAt` do this for any two layouts. A frame marks such a region with `untitled` once its title is not drawn, and `checkFrame` does not ask it for one. New `frame` on the canopy and on the React handle gives the frame that is on screen.
