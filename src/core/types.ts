// SPDX-License-Identifier: MIT

import type { Block, BuildingForm } from "./block.js";
import type { Crown } from "./crown.js";
import type { Polygon, Vec2 } from "./geometry.js";

export interface RegionInput {
  id: string;
  /**
   * null or absent = top level (a district). A region whose parent is a top-level region is a topic (a quarter);
   * one whose parent is a topic is a building on that quarter. Deeper levels fold into their building.
   */
  parent?: string | null;
  /** Shown in the cell; the full text also goes to the accessibility tree. */
  label: string;
  /** Second line of a top-level title, e.g. "214 notes". A "\n" starts a line of its own, e.g. for state marks. */
  caption?: string;
  /** CSS colours for the marks ("\u25CF") in the caption, in order, e.g. one per state the counts stand for. */
  captionColors?: string[];
  /** Extra area share. Default: the number of nodes inside. */
  weight?: number;
  /** Top level only: keep at the centre of the bed. */
  pin?: boolean;
  /** Buildings only: the form to build. Default: picked by the number of nodes the building holds. */
  form?: BuildingForm;
}

export interface NodeInput {
  id: string;
  /** The region the node belongs to: a top-level region, a topic, or a building. */
  region: string;
  label?: string;
  /** 0..1; higher sits closer to the table and gets a label first. */
  rank?: number;
  shape?: "leaf" | "diamond" | "seed";
  /** CSS colour; default theme leaf colour. */
  color?: string;
  /**
   * CSS colour of a rim around the leaf: a mark for nodes that need a look (changed, disputed, new). The rim is
   * the leaf's own outline and the leaf is drawn smaller inside it, so a marked leaf takes no more room than a
   * plain one and every guarantee holds as before.
   */
  rim?: string;
  /** Any monotonic number (ms); used by the time dial. */
  t?: number;
  /** The floor the node is on: the id of one of the `floors`. Without one (or with an unknown one) it is on the lowest. */
  floor?: string;
  state?: "normal" | "muted" | "fallen";
}

/**
 * One floor of the canopy. Floors are given from the lowest to the highest and share one plan: a region stands on
 * the same place on every floor, so what is above a note is about the same thing. What a floor means (how condensed
 * the knowledge is, a period, a source) is up to the caller.
 */
export interface FloorInput {
  id: string;
  label: string;
  /** Second part of the floor's tag, e.g. "214 notes". Default: the number of nodes on it. */
  caption?: string;
  /** Captions of top-level regions on this floor, by region id. A region without one keeps its own `caption`. */
  captions?: Record<string, string>;
}

export interface HubInput {
  id: string;
  label: string;
  weight?: number;
  /** Regions of any level. In the metro each one is a stop: a topic where one is named, else the region itself. */
  regions: string[];
  /** CSS colour of the hub's metro line. Default: one of the theme's `lines`. */
  color?: string;
}

export interface LinkInput {
  source: string;
  target: string;
  weight?: number;
  kind?: string;
}

export interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Viewport {
  width: number;
  height: number;
  /** What panels cover; the grove fits the rest. */
  inset?: Inset;
}

export type LabelRole = "title" | "caption" | "topic" | "node" | "hub" | "building";
export type Measure = (text: string, role: LabelRole) => { width: number; height: number };

export interface Params {
  bedRadius: number;
  /** Radians: the camera never tilts further than this from the vertical. */
  maxTilt: number;
  /** Radians: the steepest side of any crown. slope + maxTilt must stay below 90°. */
  slope: number;
  gapRegion: number;
  gapTuft: number;
  /** Height of the canopy above the ground. With floors, the layout of a floor holds the height of that floor. */
  trunk: number;
  /** Height between two floors. */
  floorHeight: number;
  /** Set on the layout of a floor: the height of the floors above it. */
  stack?: number;
  /** Set on the layout of a floor: the height above the floor (or ground) it stands on. */
  stand?: number;
  skirt: number;
  /** Zoom (x overview) from which topic names are promised outside the lens. */
  focusZoom: number;
  focusShare: number;
  /** Sloped ring of a crown as a share of its inradius, at least and at most; the table gets the rest. */
  minRing: number;
  maxRing: number;
  leafAspect: number;
  leafFill: number;
  /** Width of the streets between the buildings on a quarter. */
  gapBlock: number;
  /** No building is taller than this. */
  blockHeight: number;
  /** Zoom (x overview) for which the roofs of buildings are sized to hold their names outside the lens. */
  buildingZoom: number;
  /**
   * In the lens, the most of a quarter's table that the plaza may take so that the quarter's name shows as soon
   * as the lens has opened. A name that needs more waits for the zoom, and the buildings keep the table.
   */
  plazaShare: number;
}

export interface LayoutOptions {
  focus?: string | null;
  /** Area multiplier per top-level region id, e.g. from search hits. */
  areaBoost?: Map<string, number>;
  /** Warm start: regions keep their place. */
  previous?: CanopyLayout | { sites: Record<string, Vec2> } | null;
  params?: Partial<Params>;
  /** Label of the group region that collects small regions when the viewport cannot hold every title. */
  more?: (count: number) => string;
  /**
   * Name of the quarter that takes a region's own nodes where the region has quarters with buildings but fewer
   * than three quarters in all. Default: "other". A quarter the region already has under that name takes them.
   */
  rest?: string;
}

export interface LeafLayout {
  node: string;
  tuft: string;
  p: Vec2;
  /** Height on the crown. */
  y: number;
  facet: number;
  a: number;
  b: number;
  /** Set when the leaf sits on a building: its id. `tuft` is then the quarter the building stands on. */
  building?: string;
}

/** The square in the middle of a quarter that carries buildings: the quarter's own name sits here. */
export interface PlazaLayout {
  c: Vec2;
  r: number;
  poly: Polygon;
}

/** What a quarter with buildings adds to its tuft. */
export interface CityLayout {
  plaza: PlazaLayout;
  /** Ids of the buildings drawn on this quarter. */
  buildings: string[];
  /** Table radius as a share of the tuft's inradius, and the smallest ring it keeps. Kept for the morph. */
  tableShare: number;
  minRing: number;
  /** Sub-diagram on the table: site 0 is the plaza, site k + 1 the k-th building of `ids`. Kept for the morph. */
  sub: { ids: (string | null)[]; sites: Vec2[]; weights: number[]; roofRadius: number[]; forms: (BuildingForm | null)[] };
}

export interface BuildingLayout {
  id: string;
  /** The top-level region (district). */
  region: string;
  /** The quarter it stands on (`TuftLayout.id`). */
  tuft: string;
  label: string;
  /** Its share of the quarter's table. */
  plot: Polygon;
  /** The lot: the plot without half a street on every side. */
  lot: Polygon;
  /** Footprint of the block: a rectangle on the lot. */
  poly: Polygon;
  /** Height it stands on: the quarter's table. */
  base: number;
  /** The form that was built: the region's `form`, or the default for its number of nodes. */
  form: BuildingForm;
  block: Block;
  /** Zoom (x overview) from which the name fits on the roof. Infinity for unnamed buildings. */
  labelZoom: number;
  labelSize: { width: number; height: number } | null;
  /** Roof radius the name asks for at the zoom it is sized for. */
  roofRadius: number;
  /** Set when the name is drawn on two lines. `labelSize` is that of the lines. */
  labelLines?: string[];
  leaves: LeafLayout[];
}

export interface TuftLayout {
  id: string;
  region: string;
  label: string;
  poly: Polygon;
  crown: Crown;
  /** Zoom (x overview) from which the label fits on the table. Infinity for unnamed tufts. */
  labelZoom: number;
  labelSize: { width: number; height: number } | null;
  tableRadius: number;
  leaves: LeafLayout[];
  /** Only on a quarter that carries buildings. */
  city?: CityLayout;
  /** Set when the name is drawn on two lines (a long name in a region whose quarters carry buildings). `labelSize` is that of the lines. */
  labelLines?: string[];
}

export interface HeartLayout {
  c: Vec2;
  r: number;
  poly: Polygon;
}

export interface RegionLayout {
  id: string;
  label: string;
  /** Set when the title is drawn shorter than the label: the start of a long name and an ellipsis. `titleSize` is that of this text. */
  title?: string;
  caption: string | undefined;
  /** Power cell before the gap inset (corridors run along these edges). */
  cell: Polygon;
  poly: Polygon;
  c: Vec2;
  r: number;
  tone: number;
  count: number;
  titleSize: { width: number; height: number };
  titleDisc: number;
  heart: HeartLayout;
  tufts: string[];
  /** Ids of the regions merged into this one when it is a group (3.8). */
  members: string[] | null;
  /** Sub-diagram inside the region: site 0 is the heart, site k + 1 the k-th topic (`ids`). Kept for the morph. */
  sub: { ids: (string | null)[]; sites: Vec2[]; weights: number[]; tableRadius: number[] };
}

export interface CanopyLayout {
  params: Params;
  viewport: Viewport;
  bed: Polygon;
  regions: RegionLayout[];
  tufts: TuftLayout[];
  /** The buildings of the city level; empty when no region has a topic as its parent. */
  buildings: BuildingLayout[];
  /** Top-level sites and power weights, by region order. */
  sites: Record<string, Vec2>;
  weights: Record<string, number>;
  /** Node id -> id of the topic, building or region it was placed on (after grouping). */
  nodeRegion: Record<string, string>;
  focus: string | null;
  areaError: number;
}
