# @shiftbloom-studio/webgl-voronoi3d

## 0.6.0

### Minor Changes

- Floors: pass `floors` and name one on each node (`floor`), and the canopy becomes a stack to flip through (`floor`, `onFloorChange`, PageUp and PageDown). Every floor stands on the same plan, one is solid, the others are a veil.
- **Changed look if you pass `hubs`:** below ground is now a metro map instead of the network of runners, without any change in your code. A line is a hub, stations lie under the topics it touches, and shared tunnels carry everything else, so it stays readable with 100,000 links. An open lens lights the lines that stop under it instead of drawing its runners. Hubs that touch fewer than two stations are not drawn; `metro.dropped` lists them. To keep the earlier network, set `underground="runners"`. Without `hubs` and `floors` nothing changes.

  `metroLines` sets how many hubs get a line and `HubInput.color` their colour.

- Regions can keep their place from one visit to the next. `onSitesChange` hands you the places of the overview, and passing them back as `sites` starts the next one from there, so a region is found where it was, also when sizes changed or a region joined. Without `sites` nothing changes.

### Patch Changes

- The React entry carries `"use client"`, so a server component in Next.js can render `<Voronoi3D>` directly.

- Graphics memory is freed when the view is built again (a lens, a search, another floor) and on `dispose()`. The buffers of instanced meshes used to stay.

## 0.5.0

### Minor Changes

- 6de10cc: A clearer default look. The sun is stronger and the sky light weaker, and crowns, tufts and buildings cast soft shadows onto the ground. The theme gets `light` (sky and sun colours and strengths, and `shadow`, the darkness of the shadow on the ground; 0 turns cast shadows off), plus optional `roof` and `wall` colours for buildings; `ThemeInput` takes every key partially. A long title breaks once onto two lines, at the hyphen or space nearest its middle, so its heart can be smaller and the room goes to the leaves; titles default to 16 px and captions to 11 px. A caption may hold a second line (`\n`), and `RegionInput.captionColors` colours its `●` marks in order, for counts by state. A leaf with a `rank` grows with it, from about two thirds of the size for the least important to full size for the top third; leaves without a rank keep their size.

### Patch Changes

- 9dd772b: The canopy no longer jumps in colour when it starts to fade. Moving the depth dial off 0, or opening and closing the lens, used to turn the crowns translucent in a single frame: their undersides and back walls showed through the tops and covered the leaves, so the whole canopy went grey at once. A depth-only pass now draws first, so only the nearest surface blends, and the fade starts exactly at the solid look. Opening and closing the lens also fades the shadows of the other regions and the dimming of their leaves, and the closed lens's crown fades out with the veil instead of going at once. Layout and guarantees are unchanged.

## 0.4.0

### Minor Changes

- 659a36b: Nodes take a `rim`: a CSS colour for a rim around the leaf, as a mark for nodes that need a look. The rim is the leaf's own outline and the leaf sits smaller inside it, so a marked leaf takes no more room and the guarantees hold as before. Passing nodes that differ from the last ones only in `color` or `rim` no longer lays the grove out again: the leaves are painted where they are, and the overview stays the one that closing the lens goes back to.

### Patch Changes

- 1a9213d: Hub names in the lens no longer lie over another name: a hub name that loses its spot goes at once instead of fading where the view left it, and topic names on plain tufts are in the way of hub names like every other name. `checkGuarantees` takes about a third less time on a grove with buildings.

## 0.3.0

### Minor Changes

- 1cf0744: The lens opens and closes in one movement. Until now two layouts with different regions could not be blended, and the canopy was cut from one to the other at the halfway point of the morph. Now a region that only one of the two layouts draws shrinks to nothing where it stands, or grows from nothing there, while the others take or give the room; its title stays until its heart gets too small for it. A region whose topics change takes them in and lets them go on the way, and regions that change places go around each other instead of passing through. `interpolateLayout` and `layoutAt` do this for any two layouts, and a frame on a large grove takes a few milliseconds. A frame marks such a region with `untitled` once its title is not drawn, and `checkFrame` does not ask it for one. New `frame` on the canopy and on the React handle gives the frame that is on screen; outside a morph it is made once per layout.
  Closing the lens goes back to the overview as it was laid out before the lens opened: titles no longer move and regions no longer change places. This needs the same `regions`, `nodes`, `params` and `measure` objects as when the overview was made; with new ones the overview is laid out again, as before.
  Changed: in a crowded grove, sizes in the overview follow what a region holds, not how long its name is. When the overview with whole titles would fold regions into the group, a long title (more than 12 characters) on a region that holds little is cut short there, with an ellipsis, so a nearly empty region with a long name is no longer among the largest. `RegionLayout.title` and `FrameRegion.title` carry the short text, and `titleSize` and the heart are sized for it: a renderer that draws `layoutCanopy` output itself should draw `title ?? label`. A grove with room keeps every title whole, as before. The region in the lens always has its whole title, and the renderer shows the whole name wherever its heart has room for it (zoomed in, for example).
  Changed: when `previous` is passed and the overview's regions do not all fit in the places they had there (where a lens left them), the overview is laid out again from fresh places before any region is folded. A host that passes `previous` can get a different overview than before, with fewer regions folded.
  In an opened district every quarter has a name. A region's own notes next to quarters with buildings used to land in an unnamed tuft; they now get a quarter named "other" (new optional `LayoutOptions.rest` and `Strings.rest` to rename it), or join a quarter of that name if the region has one. In such a region the names of plain topics may also go on two lines, as quarter names with buildings already did.
  The note lines under an opened region's title are as long as its heart is wide where each line is drawn, instead of being cut at a fixed width. While a region is open, the trunks and branches of the other regions step back toward the colour of the ground, and the veil over them settles in instead of cutting in.

## 0.2.1

### Patch Changes

- bd1780a: A region that is clicked opens, however crowded the grove is. When the titles of the other regions left no room for the lens, the region kept the size it had in the overview and the click changed nothing. A lens that takes 1.45 times that area or more is laid out as before. One that does not get there now asks for 1.6 times that area (or 72 % of the bed, when that is less), and the smallest regions fold into the group region while the lens is open and come back when it closes. Where nothing is left to fold, the lens is the one it was. `onFocusChange(null)` is now also called when the lens is left because its region is not drawn, such as after a click on a group that only the lens made.

## 0.2.0

### Minor Changes

- 6fe177c: The city level: a region whose parent is a topic becomes a building on that topic's table, and its nodes are leaves on the building. A building is a house, a row of houses, a hall, a stepped block or a tower, picked by its node count or set with the new optional `RegionInput.form`. Every face keeps the crown slope, so nothing can hide anything else, and `checkGuarantees` and `checkFrame` cover plots, buildings and their names. A grove without such regions is laid out as before, and its lens camera is the same.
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
- 1b7573e: The lens shows more: the camera moves in and tilts, the region grows by what it holds, the other regions turn into a veil, the focused region's runners to the hubs it shares are drawn along the corridors with the hubs named, and its heart lists its most important notes (hover finds the leaf, click selects it). `RhizomeLayout.runners` gives each runner whole.

## 0.1.1

### Patch Changes

- [#12](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/12) [`9aebe9a`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/9aebe9adf67a1a089e0ed3f28cfc51182a60bd23) A lens or search that arrives while the canopy is still morphing now turns it from where it is instead of jumping to the previous target first. New `layoutAt(a, b, k)` returns the layout a morph shows at position k.

- [#15](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/15) [`24e75b8`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/24e75b897584b1b92196d2769a56ce4c1da7ef87) Build without deprecated tsdown options; type declarations are now generated with isolated declarations. No change to the public API.

## 0.1.0

### Minor Changes

- [#5](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/5) [`1fbccfb`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/1fbccfb26a98a4d055c4aa6bb1128ae0d1365bef) Core layout engine: `layoutCanopy` (power-diagram treemap of regions, hearts and topic tufts, hip-roof crowns, leaf slots, grouping on small viewports, warm start, lens), `interpolateLayout` for morph frames, and `checkGuarantees` / `checkFrame` to prove that no cell, leaf or label can hide another at any permitted view.

- [#1](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/1) [`066693a`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/066693a2843d00489b64a018b5f59e1e3a3f0977) First release: `findTerritories` splits a graph into named territories (seeded Louvain, no giant regions, no crumbs, bounded count).

- [#9](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/9) [`6b204c4`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/6b204c4f73b585b4eb55a7de01f8717a62857631) The lens and search now morph: cells, crowns and trunks move through valid frames (600 ms, Bloom Ease; a jump with reduced motion), leaves shrink away and regrow at their new slots, titles ride on their hearts. Weighted search hits (`highlight` as a Map) grow the regions where the answers are (`searchBoost`, capped at 40 % of the shares). `checkGuarantees()` on the handle checks the frame on screen while a morph runs.

- [#10](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/10) [`452060c`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/452060ccff6260410cb16d41b9b95dd3125bb868) The rhizome below ground: `routeRhizome` places hubs on corridor junctions and routes their runners along the edges between regions, so the network is planar and bundles; `corridorGraph` routes between regions. The renderer draws footprints, runners and hubs, adds the depth dial (`depth`, `onDepthChange`, the `d` key), puts titles on the trunk bases below ground, names hubs through a greedy label solver that never overlaps anything, picks and announces hubs, and draws the selected node's links as routes (leaf, branch, trunk, corridor, trunk, branch, leaf).

- [#7](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/7) [`d8ea0c4`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/d8ea0c4deeb266e08f18c20a9f6351368672cd82) Renderer and React component: `createCanopy` (`./three`) draws the grove with an orthographic turntable, DOM titles and topic names on their reserved discs, picking without raycasts, selection and search dimming, an outline tree for assistive technology, and render on demand. `<Voronoi3D>` (`./react`) wraps it with controlled or uncontrolled props.

- [#11](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/11) [`9d24f04`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/9d24f04211de8c31714ae84004d6d0207513a3b7) Time dial and fallen leaves: `time` hides nodes with `t` above the cut without moving anything (they cannot be picked and leave the outline tree), and nodes with `state: "fallen"` lie flat on the ground inside their footprint as leaf litter, solid below ground and pickable there.
