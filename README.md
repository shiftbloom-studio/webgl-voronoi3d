# webgl-voronoi3d

Explore large graphs as named 3D Voronoi territories in WebGL. Related nodes gather into territories, each territory gets a name and a cell, and no cell or label is ever hidden behind another.

> Early development. The core layout engine, the three.js renderer, the React component, the lens morph, the rhizome layer, the time dial and the city level are in.

## Install

```sh
npm install @shiftbloom-studio/webgl-voronoi3d
```

## Territories

`findTerritories` splits a graph into territories: seeded Louvain community detection, then a clean-up pass so the result reads as a map (no giant regions, no crumbs, a bounded count). Each territory is named after the nodes its members link to most and other territories link to least.

```ts
import { findTerritories } from "@shiftbloom-studio/webgl-voronoi3d";

const { territories, territoryOf } = findTerritories(nodes, edges, {
  // Which nodes may name a territory, e.g. tags or entities.
  namesFrom: (node) => node.kind === "tag",
  // How strongly an edge ties two nodes together, 0 to 1. `degree` helps weaken hubs.
  tie: (edge, degree) => (edge.weight ?? 1) * Math.min(1, 12 / degree),
  maxTerritories: 36,
});

territories[0]; // { id: 0, name: "Postgres · Migrations", group: "backend", members: [...] }
```

Nodes are `{ id, label?, group?, kind? }`, edges are `{ source, target, kind?, weight? }`. The same graph always gives the same territories.

## Canopy layout

`layoutCanopy` turns regions and nodes into a grove: every top-level region is a crown in one canopy plane, made of a heart (its title) and tufts (its topics); nodes are leaves on the sloped faces of the tufts. The layout is plain, serialisable data, so it can run in a worker and be cached.

```ts
import { checkGuarantees, layoutCanopy } from "@shiftbloom-studio/webgl-voronoi3d";

const layout = layoutCanopy(
  { regions, nodes },
  { width: 1112, height: 792, inset: { top: 0, right: 360, bottom: 0, left: 0 } },
  (text, role) => measureText(text, role), // label sizes in px
  { focus: "library", previous: lastLayout },
);

checkGuarantees(layout); // [] — nothing can hide anything else
```

What it guarantees, at every camera view the renderer allows (orthographic, tilt up to `maxTilt`):

- Cells never overlap, and no crown can cover another: every face is at most `slope` steep and `slope + maxTilt < 90°` (other parameters are refused with a `RangeError`).
- Leaves never overlap and stay on their own crown; every node gets a leaf.
- Region titles fit inside their heart and never touch each other. When a viewport cannot hold every title, the smallest regions are folded into one group region instead of shrinking titles.
- Topic names fit on their table from their `labelZoom` on; in the lens (`focus`) every topic name of the focused region shows at once where the bed has room for it.

`interpolateLayout(a, b, k)` gives the cells and crowns of one morph frame between two layouts (for example into and out of the lens); the same guarantees hold on every frame (`checkFrame`). `checkGuarantees` and `checkFrame` ship in the package so you can assert them in your own tests.

In a crowded grove, one whose overview with whole titles would fold regions into the group, a long title (more than 12 characters) on a region that holds little is cut short, so the region is sized by what it holds and not by the length of its name. The layout then gives the short text in `RegionLayout.title` (for example `"local-dev…"`), and `titleSize` and the heart are sized for that text. If you draw `layoutCanopy` output yourself, draw `title ?? label`. A grove with room keeps every title whole, and the region in the lens always has its whole title. The renderer shows the whole name again wherever its heart has room for it as the view is now.

A morph between two layouts that draw different regions shrinks a region that is leaving to nothing where it stands, and grows one that is arriving from nothing. A frame marks such a region with `untitled` once its heart is too small for its title: do not draw a title on it. `checkFrame` does not ask an `untitled` region for one. When `previous` is passed and the regions do not all fit in the places they had there, the overview is laid out again from fresh places before anything is folded.

## City

With a few thousand nodes a topic turns into a heap of leaves. A third level of regions sorts them: a region whose `parent` is a topic becomes a building on that topic's table, and its nodes are leaves on the building. Nothing else changes in the input, and a grove without such regions is laid out exactly as before.

```ts
const regions = [
  { id: "work", label: "work" }, // district: a crown
  { id: "work/hosting", parent: "work", label: "hosting" }, // quarter: a tuft
  { id: "work/hosting/dns", parent: "work/hosting", label: "dns" }, // building on that tuft
  { id: "work/hosting/tls", parent: "work/hosting", label: "tls", form: "tower" },
];
const nodes = [
  { id: "n1", region: "work/hosting/dns" }, // a leaf on the building
  { id: "n2", region: "work/hosting" }, // a leaf on the quarter's own ring, as before
];
```

The table of a quarter is split into plots, sized by the nodes each building holds, with a plaza for the quarter's own name. The buildings get most of the table: outside the lens the plaza takes at most a quarter of it, usually far less. Each plot carries one building on a rectangular footprint. Its form follows the node count unless the region sets `form`:

| `form` | what it is | default for |
| --- | --- | --- |
| `house` | walls under a ridge roof: two pitched faces, a gable end on either side | up to 5 nodes |
| `row` | two to four such houses side by side, each with its own ridge | 6 to 13 |
| `hall` | low and long, a wide terrace, a flat roof with sawtooth skylights | 14 to 29 |
| `stepped` | three tiers with terraces between them | 30 to 59 |
| `tower` | four narrow tiers and a parapet around the roof | 60 and more |

Walls cannot be vertical here. A vertical wall would hide what stands behind it as soon as the camera tilts, so every face of a building is at most `slope` steep, like the side of a crown. Height comes from setbacks and from the pitch of a roof, and is capped at `params.blockHeight`. A bigger plot gives a taller building, so the big sub-topics stand out. The renderer draws walls darker than roofs, each tier a little lighter than the one below, a dark line where a tier steps back, and a band of windows on walls wide enough for one. All of it comes from the theme's colours: walls and ridge roofs follow `skirt`, `trunk` and `runner` unless the theme sets `wall` and `roof`.

What `checkGuarantees` and `checkFrame` check on top of the canopy's guarantees:

- Plots stay inside their quarter's table, buildings inside their plot, and no two buildings share ground.
- No face is steeper than `slope`, so a building never covers its neighbour, the quarter or another crown.
- Leaves on a building lie on its sides, terraces and roof faces, never overlap and never leave it. Every node still gets a leaf: a building whose plot is too small for its leaves is not drawn, and its nodes go to the quarter.
- A building's name sits on its roof and shows from the building's `labelZoom` on (roofs are sized for `params.buildingZoom`, 6 times the overview by default). Names of quarters and buildings never touch. A name that would not fit stays hidden.

`labelZoom` is the zoom from which a name fits whichever way the bed is turned. The renderer also shows a name earlier when it fits as the view is now: a building's name inside its roof, a quarter's name on its table clear of every lot. A long name is set on two lines when that needs less room (`labelLines` in the layout).

In the lens the plazas of the focused region grow to what their names need where the lens camera stops, at most `params.plazaShare` of the table (0.45 by default), so the quarter names are there when the lens has opened. On a large district with long names that is a real share of each table: eight names of 80 px on one screen need the room. Lower `plazaShare` to give the buildings more and let the names wait for the zoom. Building names come closer in the lens, and most still need some zoom. Search, selection, routes, the time dial, fallen leaves and the morph treat a leaf on a building like any other leaf. Hovering a building gives `renderTooltip` a hit `{ type: "building", id, region, quarter }`, a click opens the lens on its region, a double click flies to it, and `flyTo` and `screenOf` take a building id. The outline tree gets a level for buildings between topics and nodes.

Levels below the third fold into their building. A region with fewer than three topics keeps them when one of them carries buildings. The region's own nodes then go to a quarter of their own, named "other", or to the quarter that already has that name. Set `LayoutOptions.rest` (or `Strings.rest` in the renderer) to rename it. In such a region the names of plain topics may also go on two lines. On a viewport so narrow that small regions are folded into one group, the buildings of a folded region are not drawn and their nodes are leaves of its tuft.

## React

```tsx
import { Voronoi3D } from "@shiftbloom-studio/webgl-voronoi3d/react";

<Voronoi3D
  regions={regions}
  nodes={nodes}
  focus={focus}
  onFocusChange={setFocus}
  selected={selected}
  onSelect={(hit) => setSelected(hit?.id ?? null)}
  highlight={searchHits} // Set or Map of node ids
  inset={{ top: 0, right: 360, bottom: 0, left: 0 }}
  renderTooltip={(hit) => <Tip id={hit.id} />}
  ref={handle} // { flyTo, resetView, setView, screenOf, checkGuarantees, layout, frame, floor, floors, metro, rhizome, view }
/>;
```

A layout starts cold on every page load, and other sizes can put a region somewhere else. To keep the map people know, store what `onSitesChange` gives you (region id to place) and pass it back as `sites` on the next visit.

In the lens the camera moves in on the focused region and tilts as far as the guarantees allow. The region takes room by what it holds (a handful of notes takes less than a full topic tree), stays solid while the other regions turn into a veil, and shows its roots: the metro lines that stop under it stay lit, with their names (with `underground="runners"` its runners along the corridors to every hub it shares, with the hubs named). Its heart lists its most important notes (by `rank`, as many as fit under the title; hover one to find its leaf, click it to select it); on a small screen the camera moves in on the heart until the first three fit. `rhizome.runners` gives each runner whole, from trunk base to hub. Opening or leaving the lens, and a new search, morph the canopy: cells and crowns move through valid frames (600 ms; a jump with reduced motion), leaves shrink away and regrow at their new slots. Pass `highlight` as a `Map` of node id to weight and the regions with hits grow (`searchBoost`, no region beyond 40 % of the shares); a `Set` only dims.

## Floors

Pass `floors` (`{ id, label, caption?, captions? }`, lowest first) and name one on each node (`floor`), and the canopy becomes a stack to flip through. What a floor means is up to your data, for example single notes at the bottom, summaries above them and key statements on top.

```tsx
<Voronoi3D regions={regions} nodes={nodes} floors={floors} floor={floor} onFloorChange={setFloor} />
```

Every floor stands on the same plan, laid out from all nodes together, so a region or topic keeps its place from floor to floor and an open lens stays open on it. One floor is solid at a time. The others are a veil: floors above are painted behind the solid one, so they never cover anything on it, and the guarantees hold on each floor. The switch beside the stack (a row at the bottom where there is no room) names every floor and the way below ground; PageUp and PageDown, or a click on a veil, turn the floors too. Selecting a node draws threads to the nodes it is linked to on other floors. A node that names no known floor lies on the lowest one. `layoutFloors` gives the same layouts without a renderer, `params.floorHeight` sets the distance between floors.

## Below ground

Pass `hubs` (things several regions share, `{ id, label, weight?, color?, regions }`) and `links` (`{ source, target }` between node or hub ids). Below ground they are a metro map. A line is a hub, a station is a topic it touches, and the width of a line grows with the number of links it stands for. Lines run in eight directions and share tunnels as parallel bundles. The heaviest 14 hubs get a line of their own (`metroLines`), and a selected hub always does; the links of all others run in the grey tunnels, whose width grows with them, so 100,000 links make a wider tunnel and not another line. Hovering or selecting a line, or a node linked to it, dims the rest. Hubs that touch fewer than two stations have nothing to connect and are listed in `handle.metro.dropped`. `routeMetro` does the routing without a renderer.

The depth dial (`depth` 0 to 1, `d` on the canvas) fades the canopy and brings up the map.

`underground="runners"` draws the earlier network instead: `routeRhizome` places each hub on a junction of the corridors between regions and routes its runners along those corridors, so the network is planar and shared stretches bundle into one thicker strand; hubs that find no free junction are listed in `dropped`. The depth dial brings up the footprints, the runners and the hub names; below the middle titles move to the trunk bases. Hub names go through a greedy solver and stay hidden rather than overlap anything. Selecting a node draws its links as routes: down its branch and trunk, along the corridors, up the other trunk.

Nodes with `state: "fallen"` (replaced, superseded) lie flat on the ground inside their region's footprint, as leaf litter; below ground they stay solid and can be picked. The time dial (`time`) hides every node whose `t` is above the cut. The layout does not change with it, so nothing moves while scrubbing.

```tsx
<Voronoi3D regions={regions} nodes={nodes} hubs={hubs} links={links} depth={depth} onDepthChange={setDepth} time={time} />
<input type="range" min={0} max={1} step={0.01} value={depth} onChange={(e) => setDepth(+e.target.value)} aria-label="Depth" />
```

The component fills its parent. Every stateful prop works controlled (value plus callback) or uncontrolled (`defaultFocus`, `defaultSelected`, `defaultView`). Keep `regions` and `nodes` referentially stable (for example with `useMemo`); a new array means a new layout. The exception is a `nodes` array that differs from the last one only in `color` and `rim`: the leaves are painted again where they are, nothing is laid out, so colouring the grove by another property costs one frame. `rim` (a CSS colour) draws a rim around a leaf to mark it, for example a note that changed or is disputed; the leaf sits smaller inside its rim and takes no more room than a plain one. Closing the lens goes back to the overview exactly as it was laid out, every region in its place, only when the same `regions`, `nodes`, `params` and `measure` objects are passed as when the overview was made; with new ones the overview is laid out again from where the lens left the cells. `handle.frame` is the frame on screen: mid-morph the one on its way, else the layout's frame, made once per layout. Peer dependencies: `react >= 19` and `three >= 0.170`.

Without React, `createCanopy(container, options)` from `@shiftbloom-studio/webgl-voronoi3d/three` takes the same options and returns the same handle plus `update(options)` and `dispose()`.

Controls: drag to turn and tilt, wheel or pinch to zoom at the pointer, right drag or shift drag to pan, click a title to open the lens on its region (again, or Esc, to close it), click a leaf to select it, double click to fly to a topic or a building; below ground, click a line or its name to select its hub. Keys on the canvas: `+` `-` zoom, `q` `e` turn, `r` `f` tilt, `0` reset, `d` depth, PageUp and PageDown turn the floors, arrows step to the neighbouring region, Enter opens it. The canvas is hidden from assistive technology; an outline tree (regions, topics, buildings, nodes) with WAI-ARIA tree keys mirrors it and drives the lens and the selection (`showOutline` shows it as a panel). The view renders only on input or while it settles.

## Development

```sh
nvm use
npm ci
npm run check
npm run playground    # sample grove with a city at http://localhost:5178 (?vanilla=1 plain renderer, ?city=0 no buildings, ?big=1 5000 notes, ?forms=1 one building of each form, ?dense=1 a large district with long names, ?floors=1 three floors over a metro, ?floors=big the same with 5500 nodes and 100000 links, ?under=runners the earlier network)
npm run test:browser  # mounts the component in Chromium and checks the guarantees after drag, zoom, lens and search (PW_PORT moves the port)
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © shiftbloom studio
