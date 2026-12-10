---
"@shiftbloom-studio/webgl-voronoi3d": minor
---

The city level: a region whose parent is a topic becomes a building on that topic's table, and its nodes are leaves on the building. A building is a house, a row of houses, a hall, a stepped block or a tower, picked by its node count or set with `form` on the region; every face keeps the crown slope, so nothing can hide anything else, and `checkGuarantees` and `checkFrame` cover plots, buildings and their names. Building names show on their roofs from their `labelZoom` on. `CanopyHit` gets the type `"building"` (with `region` and `quarter`), `LabelRole` gets `"building"`, `CanopyLayout` gets `buildings`, and the outline tree gets a third level. A grove without such regions is laid out as before. `flyTo` on a node now opens the lens on the node's top-level region; it used to pass the topic's id to `onFocusChange`.
