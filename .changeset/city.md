---
"@shiftbloom-studio/webgl-voronoi3d": minor
---

The city level: a region whose parent is a topic becomes a building on that topic's table, and its nodes are leaves on the building. A building is a house, a row of houses, a hall, a stepped block or a tower, picked by its node count or set with the new optional `RegionInput.form`. Every face keeps the crown slope, so nothing can hide anything else, and `checkGuarantees` and `checkFrame` cover plots, buildings and their names. A grove without such regions is laid out as before, and its lens camera is the same.

Building names show on their roofs from their `labelZoom` on, and earlier where they fit as the view is now. Names of buildings, and of quarters that carry buildings, go on two lines when that needs less room. The plaza for a quarter's name takes at most a quarter of its table, and in the lens at most `params.plazaShare`. On a district with buildings the lens camera may move in further than on plain topics when names need it and the screen has room. The outline tree gets a third level, hover gives a `CanopyHit` of type `"building"` (with `region` and `quarter`), a double click flies to a building, and labels carry `data-topic` and `data-building`.

What existing code has to know:

- `Params` has four more required fields: `gapBlock`, `blockHeight`, `buildingZoom` and `plazaShare`. The `params` option stays partial; only code that builds a whole `Params` by hand has to add them.
- `CanopyLayout.buildings` and `CanopyFrame.buildings` are required. `checkGuarantees`, `checkFrame` and `interpolateLayout` read them, so a layout or frame kept from 0.1 cannot be passed to them; lay it out again. `TuftLayout` gains optional `city` and `labelLines`, `LeafLayout` optional `building`, `Facet` optional fields for the faces of blocks.
- `LabelRole` gains `"building"`, so a custom `measure` is called with it. `Theme.fonts.building` is optional and defaults to the topic font you set (without one, the default topic font one step smaller). Indexing `theme.fonts` with a `LabelRole` now gives `string | undefined`.
- `ViolationKind` gains `plotEscapes`, `blockOverlap`, `blockEscapes`, `blockTooSteep` and `buildingLabelEscapes`.
- New exports from the package root: `BUILDING_FORMS`, `formFor`, and the types `BuildingForm`, `Block`, `BlockCap`, `BlockRect`, `FaceLook`, `BuildingLayout`, `CityLayout`, `PlazaLayout` and `FrameBuilding`.
- A search hit on a crowded building (the narrow tiers of a tower) is drawn as large as a usual leaf, so it can be found.
- The React tooltip flips to the other side of the pointer at the right and bottom edge instead of being cut.

Fix: `flyTo` on a node opens the lens on the node's top-level region. It used to pass the topic's id to `onFocusChange`, which closed the lens again.
