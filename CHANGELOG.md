# @shiftbloom-studio/webgl-voronoi3d

## 0.2.0

### Minor Changes

- [#16](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/16) [`1b7573e`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/1b7573ecbd863cd23f0084f33af58ba4a09df409) Thanks [@fabianzimber](https://github.com/fabianzimber)! - The lens shows more: the camera moves in and tilts, the region grows by what it holds, the other regions turn into a veil, the focused region's runners to the hubs it shares are drawn along the corridors with the hubs named, and its heart lists its most important notes (hover finds the leaf, click selects it). `RhizomeLayout.runners` gives each runner whole.

## 0.1.1

### Patch Changes

- [#12](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/12) [`9aebe9a`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/9aebe9adf67a1a089e0ed3f28cfc51182a60bd23) Thanks [@fabianzimber](https://github.com/fabianzimber)! - A lens or search that arrives while the canopy is still morphing now turns it from where it is instead of jumping to the previous target first. New `layoutAt(a, b, k)` returns the layout a morph shows at position k.

- [#15](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/15) [`24e75b8`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/24e75b897584b1b92196d2769a56ce4c1da7ef87) Thanks [@fabianzimber](https://github.com/fabianzimber)! - Build without deprecated tsdown options; type declarations are now generated with isolated declarations. No change to the public API.

## 0.1.0

### Minor Changes

- [#5](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/5) [`1fbccfb`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/1fbccfb26a98a4d055c4aa6bb1128ae0d1365bef) Thanks [@fabianzimber](https://github.com/fabianzimber)! - Core layout engine: `layoutCanopy` (power-diagram treemap of regions, hearts and topic tufts, hip-roof crowns, leaf slots, grouping on small viewports, warm start, lens), `interpolateLayout` for morph frames, and `checkGuarantees` / `checkFrame` to prove that no cell, leaf or label can hide another at any permitted view.

- [#1](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/1) [`066693a`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/066693a2843d00489b64a018b5f59e1e3a3f0977) Thanks [@fabianzimber](https://github.com/fabianzimber)! - First release: `findTerritories` splits a graph into named territories (seeded Louvain, no giant regions, no crumbs, bounded count).

- [#9](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/9) [`6b204c4`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/6b204c4f73b585b4eb55a7de01f8717a62857631) Thanks [@fabianzimber](https://github.com/fabianzimber)! - The lens and search now morph: cells, crowns and trunks move through valid frames (600 ms, Bloom Ease; a jump with reduced motion), leaves shrink away and regrow at their new slots, titles ride on their hearts. Weighted search hits (`highlight` as a Map) grow the regions where the answers are (`searchBoost`, capped at 40 % of the shares). `checkGuarantees()` on the handle checks the frame on screen while a morph runs.

- [#10](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/10) [`452060c`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/452060ccff6260410cb16d41b9b95dd3125bb868) Thanks [@fabianzimber](https://github.com/fabianzimber)! - The rhizome below ground: `routeRhizome` places hubs on corridor junctions and routes their runners along the edges between regions, so the network is planar and bundles; `corridorGraph` routes between regions. The renderer draws footprints, runners and hubs, adds the depth dial (`depth`, `onDepthChange`, the `d` key), puts titles on the trunk bases below ground, names hubs through a greedy label solver that never overlaps anything, picks and announces hubs, and draws the selected node's links as routes (leaf, branch, trunk, corridor, trunk, branch, leaf).

- [#7](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/7) [`d8ea0c4`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/d8ea0c4deeb266e08f18c20a9f6351368672cd82) Thanks [@fabianzimber](https://github.com/fabianzimber)! - Renderer and React component: `createCanopy` (`./three`) draws the grove with an orthographic turntable, DOM titles and topic names on their reserved discs, picking without raycasts, selection and search dimming, an outline tree for assistive technology, and render on demand. `<Voronoi3D>` (`./react`) wraps it with controlled or uncontrolled props.

- [#11](https://github.com/shiftbloom-studio/webgl-voronoi3d/pull/11) [`9d24f04`](https://github.com/shiftbloom-studio/webgl-voronoi3d/commit/9d24f04211de8c31714ae84004d6d0207513a3b7) Thanks [@fabianzimber](https://github.com/fabianzimber)! - Time dial and fallen leaves: `time` hides nodes with `t` above the cut without moving anything (they cannot be picked and leave the outline tree), and nodes with `state: "fallen"` lie flat on the ground inside their footprint as leaf litter, solid below ground and pickable there.
