// SPDX-License-Identifier: MIT
export { findTerritories } from "./territories.js";
export type { Territory, Territories, TerritoryOptions } from "./territories.js";
export type { TerritoryEdge, TerritoryNode } from "./types.js";
export { seeded } from "./random.js";

export { DEFAULT_PARAMS, layoutCanopy, overviewZoom, regionNeighbours, resolveParams } from "./core/layout.js";
export { type CorridorGraph, type PlacedHub, type RhizomeLayout, type Strand, corridorGraph, routeRhizome } from "./core/rhizome.js";
export { type FloorsLayout, layoutFloors } from "./core/floors.js";
export { type MetroLayout, type MetroLine, type MetroOptions, type MetroStation, type MetroTunnel, routeMetro } from "./core/metro.js";
export { MORPH, bloomEase, cubicBezier, regrowOf, searchBoost } from "./core/motion.js";
export { type CanopyFrame, type FrameBuilding, type FrameRegion, type FrameTuft, frameOf, interpolateLayout, layoutAt } from "./core/morph.js";
export { type CheckView, type Violation, type ViolationKind, checkFrame, checkGuarantees, defaultViews, leafRing, titleScale } from "./core/check.js";
export { type Basis, DEG, dropToPlane, fitZoom, guaranteeHolds, labelDisc, labelDiscPx, project, safeSize, viewBasis, worstSquash } from "./core/camera.js";
export { type Crown, type Facet, type LeafOptions, type LeafSlot, crown, crownHeight, fitPitch, leafSlots } from "./core/crown.js";
export { BUILDING_FORMS, type Block, type BlockCap, type BlockRect, type BuildingForm, type FaceLook, formFor } from "./core/block.js";
export {
  type Circle,
  type Edge,
  type Polygon,
  type Treemap,
  type TreemapItem,
  type Vec2,
  clipHalf,
  contains,
  incircle,
  insetOf,
  insetPoly,
  intersectionArea,
  polyArea,
  polyCentroid,
  polyEdges,
  powerCells,
  reach,
  regularPolygon,
  solveTreemap,
  spiralSites,
} from "./core/geometry.js";
export type * from "./core/types.js";
