---
"@shiftbloom-studio/webgl-voronoi3d": minor
---

Nodes take a `rim`: a CSS colour for a rim around the leaf, as a mark for nodes that need a look. The rim is the leaf's own outline and the leaf sits smaller inside it, so a marked leaf takes no more room and the guarantees hold as before. Passing nodes that differ from the last ones only in `color` or `rim` no longer lays the grove out again: the leaves are painted where they are, and the overview stays the one that closing the lens goes back to.
