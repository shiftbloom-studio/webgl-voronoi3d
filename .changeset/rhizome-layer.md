---
"@shiftbloom-studio/webgl-voronoi3d": minor
---

The rhizome below ground: `routeRhizome` places hubs on corridor junctions and routes their runners along the edges between regions, so the network is planar and bundles; `corridorGraph` routes between regions. The renderer draws footprints, runners and hubs, adds the depth dial (`depth`, `onDepthChange`, the `d` key), puts titles on the trunk bases below ground, names hubs through a greedy label solver that never overlaps anything, picks and announces hubs, and draws the selected node's links as routes (leaf, branch, trunk, corridor, trunk, branch, leaf).
