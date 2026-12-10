---
"@shiftbloom-studio/webgl-voronoi3d": patch
---

A region that is clicked opens, however crowded the grove is. When the titles of the other regions left no room for the lens, the region kept the size it had in the overview and the click changed nothing. A lens that takes 1.45 times that area or more is laid out as before. One that does not get there now asks for 1.6 times that area (or 72 % of the bed, when that is less), and the smallest regions fold into the group region while the lens is open and come back when it closes. Where nothing is left to fold, the lens is the one it was. `onFocusChange(null)` is now also called when the lens is left because its region is not drawn, such as after a click on a group that only the lens made.
