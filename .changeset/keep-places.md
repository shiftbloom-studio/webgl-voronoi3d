---
"@shiftbloom-studio/webgl-voronoi3d": minor
---

Regions can keep their place from one visit to the next. `onSitesChange` hands you the places of the overview, and passing them back as `sites` starts the next one from there, so a region is found where it was, also when sizes changed or a region joined. Without `sites` nothing changes.
