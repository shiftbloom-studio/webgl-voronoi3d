// SPDX-License-Identifier: MIT
//
// createCanopy: the vanilla renderer. Orthographic turntable, render on demand, DOM labels on reserved
// discs, picking without raycasts, and an outline tree for assistive technology.

import * as THREE from "three";
import { fitZoom } from "../core/camera.js";
import { type Violation, checkFrame, checkGuarantees, leafRing, titleScale } from "../core/check.js";
import { type Vec2, contains, polyArea } from "../core/geometry.js";
import { LENS_LIST, LENS_ZOOM, layoutCanopy, regionNeighbours, resolveParams } from "../core/layout.js";
import { type FloorsLayout, layoutFloors } from "../core/floors.js";
import { type MetroLayout, routeMetro } from "../core/metro.js";
import { type CanopyFrame, frameOf, interpolateLayout, layoutAt } from "../core/morph.js";
import { MORPH, bloomEase, regrowOf, searchBoost } from "../core/motion.js";
import { type CorridorGraph, type RhizomeLayout, corridorGraph, routeRhizome } from "../core/rhizome.js";
import type { BuildingLayout, CanopyLayout, FloorInput, HubInput, Inset, LeafLayout, LinkInput, Measure, NodeInput, Params, RegionInput, TuftLayout } from "../core/types.js";
import { OutlineTree, type TreeItem } from "./a11y.js";
import {
  type CrownBuffers,
  type GroundBuffers,
  type LeafBuffers,
  type LeafRef,
  type UnderBuffers,
  crownBuffers,
  disposeObject,
  fadeCrown,
  groundBuffers,
  leafBuffers,
  placeTrunks,
  routeBuffers,
  tintTrunks,
  underBuffers,
  RIM_INNER,
  RIM_LIFT,
  samePlaces,
} from "./mesh.js";
import { type MetroBuffers, metroBuffers } from "./metro.js";
import { type Veil, placeVeil, veilBuffers } from "./stack.js";
import { DEFAULT_STRINGS, type Strings, type ThemeInput, canvasMeasure, resolveTheme, titleLines } from "./theme.js";
import { DEFAULT_VIEW, type Projection, type Screen, type View, clampView, lensZoom, projection, safeRect, stackShare, toPlan, toScreen, viewOn, zoomAt } from "./view.js";

export interface CanopyHit {
  type: "node" | "region" | "hub" | "building";
  id: string;
  /** Building hits only: the top-level region the building stands in. */
  region?: string;
  /** Building hits only: the topic (quarter) it stands on. */
  quarter?: string;
}

export type Highlight = Map<string, number> | Set<string> | null;

export interface CanopyOptions {
  regions: RegionInput[];
  nodes: NodeInput[];
  hubs?: HubInput[];
  links?: LinkInput[];
  /**
   * Floors, from the lowest to the highest. Every floor is a canopy of its own on the same plan, holding the nodes
   * that name it (`NodeInput.floor`). One floor is solid, the others are a veil. Without floors there is one canopy.
   */
  floors?: FloorInput[];
  /** The floor being read, by id. Default: the lowest. */
  floor?: string | null;
  /**
   * What is drawn below ground. "metro" (default with `hubs` or `floors`): hubs as metro lines, thickness by links, everything else added
   * up in the tunnels. "runners": hubs as dots on the corridors between regions, with one runner to each region.
   */
  underground?: "metro" | "runners";
  /** Metro: how many hubs get a line of their own, heaviest first. Default 14. */
  metroLines?: number;
  selected?: string | null;
  /** The lens: a top-level region id, or null for the overview. */
  focus?: string | null;
  /** Search hits: node ids, optionally with weights. Hits keep their colour, the rest dims. */
  highlight?: Highlight;
  /** Depth dial, 0..1: 0 = the canopy, 1 = below ground (the rhizome of hubs and runners). */
  depth?: number;
  /** Time dial: nodes with `t` above this are not grown yet. null shows everything. The layout never changes with it. */
  time?: number | null;
  view?: Partial<View>;
  /** What panels cover; the grove fits the rest. */
  inset?: Inset;
  theme?: ThemeInput;
  strings?: Partial<Strings>;
  reducedMotion?: boolean | "auto";
  /** Show the outline tree as a visible panel instead of only to assistive technology. */
  showOutline?: boolean;
  /** Text sizes in px; default: canvas measureText with the theme fonts. */
  measure?: Measure;
  params?: Partial<Params>;
  /**
   * Where the regions stood on an earlier visit, as `onSitesChange` gave them. The first overview starts from there,
   * so it looks the same again, also when sizes changed or a region joined. Read once, when the view is made.
   */
  sites?: Record<string, Vec2>;
  /** The overview was laid out: the places of its regions, and those `sites` knew of regions it does not show. Keep them for the next visit. */
  onSitesChange?: (sites: Record<string, Vec2>) => void;
  onSelect?: (hit: CanopyHit | null) => void;
  onFocusChange?: (id: string | null) => void;
  /** Another floor was opened from inside (its tag, a click on its veil, Page Up and Page Down). */
  onFloorChange?: (id: string) => void;
  /** The depth dial moved from inside (the `d` key). */
  onDepthChange?: (depth: number) => void;
  onViewChange?: (view: View) => void;
  /** Hovered item and its screen position (px, relative to the container), for a tooltip. */
  onHover?: (hit: CanopyHit | null, at: { x: number; y: number } | null) => void;
}

export interface Canopy {
  update(options: Partial<CanopyOptions>): void;
  readonly layout: CanopyLayout | null;
  /** What is drawn right now: mid-morph the frame on its way, else the layout as a frame. */
  readonly frame: CanopyFrame | null;
  readonly view: View;
  setView(view: Partial<View>, animate?: boolean): void;
  flyTo(id: string): void;
  resetView(): void;
  /** The floor being read; null without floors. */
  readonly floor: string | null;
  /** Every floor's layout on the shared plan; null without floors. `layout` is that of the floor being read. */
  readonly floors: FloorsLayout | null;
  /** The metro below ground; null when `underground` is "runners". */
  readonly metro: MetroLayout | null;
  /** Where the hubs went: placed on corridor junctions, or dropped when none was free. */
  readonly rhizome: RhizomeLayout | null;
  /** The guarantee check over a sweep of permitted views for the current layout: [] when nothing can hide anything. */
  checkGuarantees(): Violation[];
  /** Screen position (px, relative to the container) of a node, region, topic, building or hub; null when unknown. */
  screenOf(id: string): { x: number; y: number } | null;
  dispose(): void;
}

const TAU_MS = 120;
const DIM = 0.78;
/** The lens: opacity of the other regions' veil, and how far their trunks and branches go toward the colour of the ground. */
const VEIL = 0.4;
const QUIET = 0.82;
/** Floors: opacity of a floor that is not being read. */
const FLOOR_VEIL = 0.42;

export function createCanopy(container: HTMLElement, initial: CanopyOptions): Canopy {
  let opts: CanopyOptions = { ...initial };
  let theme = resolveTheme(opts.theme);
  let strings: Strings = { ...DEFAULT_STRINGS, ...opts.strings };
  let measure: Measure = opts.measure ?? canvasMeasure(theme);
  let layout: CanopyLayout | null = null;
  let nodes = new Map<string, NodeInput>();
  let neighbours = new Map<string, string[]>();
  let selected: string | null = opts.selected ?? null;
  let focus: string | null = opts.focus ?? null;
  let hover: CanopyHit | null = null;
  let treeItem: TreeItem | null = null;
  let disposed = false;

  // ---------------------------------------------------------------- DOM
  const root = document.createElement("div");
  root.style.cssText = `position:relative;width:100%;height:100%;overflow:hidden;background:${theme.paper};outline:none`;
  container.appendChild(root);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(2, Math.max(1, window.devicePixelRatio || 1)));
  renderer.setClearColor(theme.paper);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const canvas = renderer.domElement;
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none;outline:none";
  canvas.setAttribute("aria-hidden", "true");
  canvas.tabIndex = -1;
  root.appendChild(canvas);

  const labelLayer = document.createElement("div");
  labelLayer.setAttribute("aria-hidden", "true");
  labelLayer.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden";
  root.appendChild(labelLayer);

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible";
  const ring = document.createElementNS("http://www.w3.org/2000/svg", "path");
  ring.setAttribute("fill", "none");
  ring.setAttribute("stroke-width", "2");
  ring.setAttribute("stroke-linejoin", "round");
  const leaders = document.createElementNS("http://www.w3.org/2000/svg", "path");
  leaders.setAttribute("fill", "none");
  leaders.setAttribute("stroke-width", "1");
  leaders.setAttribute("stroke-opacity", "0.35");
  svg.append(leaders, ring);
  root.appendChild(svg);

  // The floor switch: a tag beside every floor, and one for what is below ground.
  const tags = document.createElement("div");
  tags.setAttribute("role", "group");
  tags.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden";
  root.appendChild(tags);

  const live = document.createElement("div");
  live.setAttribute("aria-live", "polite");
  live.style.cssText = "position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap";
  root.appendChild(live);

  const tree = new OutlineTree({
    label: strings.label,
    onMove: (item) => {
      treeItem = item;
      announce(item);
      schedule();
    },
    onActivate: (item) => {
      if (item.type === "node") select(item.id);
      else if (item.type === "hub") {
        // Hubs live below ground: take the view down so the chosen one shows.
        if (depthTarget < 0.5) setDepth(1);
        selectHub(item.id);
      } else if (item.type !== "below") setFocus(item.type === "region" ? item.id : item.region); // a topic or a building opens its region
    },
    onEscape: () => escape(),
    belowLabel: strings.belowGround,
    hubText: (h) => strings.hubSummary(h.label, h.regions.length),
  });
  root.appendChild(tree.el);
  tree.shows = (id) => grown(nodes.get(id));
  const outlineStyle = () =>
    `position:absolute;left:12px;top:12px;bottom:12px;width:260px;overflow:auto;margin:0;padding:8px 8px 8px 20px;background:${theme.heart};color:${theme.ink};border-radius:12px;font:${theme.fonts.topic};list-style:none`;
  tree.setVisible(Boolean(opts.showOutline), outlineStyle());

  // ---------------------------------------------------------------- scene
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -2000, 4000);
  const sky = new THREE.HemisphereLight();
  scene.add(sky);
  const sun = new THREE.DirectionalLight();
  sun.position.set(-95, 120, 55);
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 420;
  sun.shadow.bias = -0.0012;
  sun.shadow.radius = 3;
  const lightUp = () => {
    sky.color.set(theme.light.sky);
    sky.groundColor.set(theme.light.ground);
    sky.intensity = theme.light.skyIntensity;
    sun.color.set(theme.light.sun);
    sun.intensity = theme.light.sunIntensity;
    sun.castShadow = theme.light.shadow > 0;
  };
  lightUp();
  scene.add(sun);
  let world: THREE.Group | null = null;
  let crowns: CrownBuffers | null = null;
  let leaves: LeafBuffers | null = null;
  let ground: GroundBuffers | null = null;

  // A running morph between two layouts (lens, query-driven areas). `old` holds the leaves of the layout
  // we came from while they shrink; `shown` is the frame on screen, which titles follow.
  interface Morph {
    from: CanopyLayout;
    to: CanopyLayout;
    start: number;
    old: LeafBuffers | null;
  }
  let morph: Morph | null = null;
  let shown: CanopyFrame | null = null;

  // Below ground: hubs and runners (6.2), the depth dial (6.3), and the routes of the selected node's links.
  const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
  let depth = clamp01(opts.depth ?? 0);
  let depthTarget = depth;
  let rhizome: RhizomeLayout | null = null;
  let corridors: CorridorGraph | null = null;
  let under: UnderBuffers | null = null;
  let metro: MetroLayout | null = null;
  let metroMade: unknown[] = [];
  let rails: MetroBuffers | null = null;
  // Without hubs and floors there is nothing to ride: below ground stays as it was before the metro.
  const isMetro = () => (opts.underground ?? (opts.hubs?.length || opts.floors?.length ? "metro" : "runners")) === "metro";

  // Floors: `level` is the floor being read, `shownLevel` follows it while the floors turn.
  let floors: FloorsLayout | null = null;
  let level = 0;
  let shownLevel = 0;
  let veils: Veil[] = [];
  let veilsOf: FloorsLayout | null = null;
  let hoverFloor: number | null = null;
  const floorIndex = (id: string | null | undefined) => Math.max(0, (opts.floors ?? []).findIndex((f) => f.id === id));
  /** How solid the floor being read is: it comes out of its veil as the floors turn. */
  const solid = () => (floors ? FLOOR_VEIL + (1 - FLOOR_VEIL) * Math.max(0, 1 - Math.abs(shownLevel - level)) : 1);
  let routes: THREE.Group | null = null;
  // The lens: the focused region stays solid while the others turn into a veil, roots run from its trunk to
  // the hubs it shares, and its heart lists its most important notes.
  let lensCrown: CrownBuffers | null = null;
  /** The region the lens shows (`focus` may have moved on by the time the lens closes). */
  let lensRegion: string | null = null;
  /** The crown of a lens that has just closed: it fades out with the veil, so closing the lens does not cut either. */
  let lensGone: { crown: CrownBuffers; region: string; nodes: Set<string> | null } | null = null;
  let lensRoots: THREE.Group | null = null;
  let lensNodes: Set<string> | null = null;
  let lensHubs: Set<string> | null = null;
  let lensList: { el: HTMLDivElement; items: HTMLDivElement[] } | null = null;
  /** How far the veil has come over the other regions, 0..1: it settles in when the lens has opened, it does not cut in. */
  let veil = 0;
  let veilTarget = 0;
  /** The tilt the view had when the lens opened, to go back to when it closes. */
  let tiltBeforeLens: number | null = null;
  // Time dial (6.4): nodes newer than the cut are not drawn; nothing moves while scrubbing.
  let time: number | null = opts.time ?? null;
  const grown = (n: NodeInput | undefined) => !n || time === null || n.t === undefined || n.t <= time;
  /** Where a node's leaf is drawn: on its crown, or on the ground when it has fallen (replaced memories as leaf litter). */
  const leafAt = (lf: LeafLayout): [number, number, number] =>
    nodes.get(lf.node)?.state === "fallen" && layout ? [lf.p[0], -layout.params.trunk + 0.08, lf.p[1]] : [lf.p[0], lf.y, lf.p[1]];

  interface Label {
    el: HTMLDivElement;
    kind: "title" | "topic" | "building" | "hub" | "station";
    id: string;
    /** Topic and building names: the tuft they belong to. */
    tuft?: string;
    /**
     * Names on the city level: the flat ground they may use and its height. A building's name has its roof. A
     * quarter's name has its table, without the lots the buildings stand on: the plaza and the streets around it.
     */
    area?: { poly: Vec2[]; h: number; lots?: Vec2[][] };
    at: [number, number, number];
    /** Titles: where they go below ground (the trunk base), with the room of the footprint there. */
    ground?: [number, number, number];
    groundRoom?: number;
    /** Hubs: dot radius in world units, weight for the solver, and the side the label took last time. */
    dot?: number;
    weight?: number;
    side?: number;
    /** Metro: the points the label may stand at, with the directions (on the ground) in which tracks leave them. */
    spots?: { at: [number, number, number]; busy: Vec2[] }[];
    spot?: number;
    size: { width: number; height: number };
    room: number;
    need: number;
    caption?: HTMLSpanElement;
    /**
     * Titles that are drawn shorter than the region's name: the element that holds the name, the name in full
     * with its size, and which of the two it shows. The whole name comes back where the heart has room for it.
     */
    name?: { el: HTMLElement; short: string; full: string; size: { width: number; height: number }; shortSize: { width: number; height: number }; whole: boolean };
    /** The title of a region that only the layout a morph comes from draws: it goes when the morph ends. */
    leaving?: true;
  }
  let labels: Label[] = [];
  /** The overview as it was laid out last, and what it was laid out from. */
  let overview: { layout: CanopyLayout; made: unknown[]; floors: FloorsLayout | null } | null = null;
  /** Regions of the layout a running morph comes from that the new one does not draw. */
  let leaving: CanopyLayout["regions"] = [];
  /** The layout a running morph comes from: a title that is cut short there and whole where the morph goes starts short. */
  let comingFrom: CanopyLayout | null = null;
  /** The frame the `frame` getter gives while nothing moves, kept for the layout it was made of. */
  let restFrame: { layout: CanopyLayout; frame: CanopyFrame } | null = null;

  // ---------------------------------------------------------------- view
  const screen: Screen = { width: 1, height: 1, inset: opts.inset ?? { top: 0, right: 0, bottom: 0, left: 0 } };
  const params = () => layout?.params ?? resolveParams(opts.params);
  let view: View = clampView({ ...DEFAULT_VIEW, ...opts.view }, params());
  let target: View = view;
  let last = 0;
  let raf = 0;

  const reduced = () => {
    if (opts.reducedMotion === true || opts.reducedMotion === false) return opts.reducedMotion;
    return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  };

  function setTarget(v: Partial<View>, animate = true) {
    target = clampView({ ...target, ...v, center: v.center ?? target.center }, params());
    if (!animate || reduced()) view = target;
    opts.onViewChange?.(target);
    schedule();
  }

  function schedule() {
    if (raf || disposed) return;
    raf = requestAnimationFrame(frame);
  }

  function frame(now: number) {
    raf = 0;
    if (!layout || disposed) return;
    const dt = last ? Math.min(100, now - last) : 16;
    last = now;
    const k = 1 - Math.exp(-dt / TAU_MS);
    const settle = (a: number, b: number) => (Math.abs(b - a) < 1e-5 ? b : a + (b - a) * k);
    view = {
      azimuth: settle(view.azimuth, target.azimuth),
      tilt: settle(view.tilt, target.tilt),
      zoom: settle(view.zoom, target.zoom),
      center: [settle(view.center[0], target.center[0]), settle(view.center[1], target.center[1])],
    };
    // The drawn tilt never leaves the permitted range, even mid-animation.
    view.tilt = Math.min(params().maxTilt, Math.max(0, view.tilt));
    if (depth !== depthTarget) {
      depth = settle(depth, depthTarget);
      applyDepth();
    }
    if (shownLevel !== level) {
      shownLevel = settle(shownLevel, level);
      if (Math.abs(shownLevel - level) < 0.004) shownLevel = level;
      applyDepth();
    }
    if (morph) morphStep(now);
    if (veil !== veilTarget) {
      veil = settle(veil, veilTarget);
      applyDepth();
      paintLeaves();
    }
    draw();
    const moving = veil !== veilTarget || view.azimuth !== target.azimuth || view.tilt !== target.tilt || view.zoom !== target.zoom || view.center[0] !== target.center[0] || view.center[1] !== target.center[1];
    if (moving || morph || depth !== depthTarget || shownLevel !== level) schedule();
    else last = 0;
  }

  function currentProjection(): Projection {
    screen.rise = floors ? (shownLevel - level) * params().floorHeight : 0;
    screen.foot = floors ? 8 + 46 * tagRows : 0;
    screen.dive = isMetro() ? depth * depth * (3 - 2 * depth) : 0;
    return projection(view, screen, params());
  }

  function draw() {
    if (!layout) return;
    const pr = currentProjection();
    const { width: w, height: h } = screen;
    camera.left = -w / 2;
    camera.right = w / 2;
    camera.top = h / 2;
    camera.bottom = -h / 2;
    camera.zoom = pr.z;
    const b = pr.basis;
    // The camera looks at the world point that lands in the middle of the canvas.
    const tr = (w / 2 - pr.ox) / pr.z;
    const tu = (pr.oy - h / 2) / pr.z;
    const T = new THREE.Vector3(b.right[0] * tr + b.up[0] * tu, b.right[1] * tr + b.up[1] * tu, b.right[2] * tr + b.up[2] * tu);
    camera.position.set(T.x + b.d[0] * 1000, T.y + b.d[1] * 1000, T.z + b.d[2] * 1000);
    camera.up.set(b.up[0], b.up[1], b.up[2]);
    camera.lookAt(T);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    placeVeils();
    renderer.render(scene, camera);
    placeTags(pr);
    placeLabels(pr);
    drawRing(pr);
  }

  // ---------------------------------------------------------------- layout and scene building
  let places: Record<string, Vec2> = { ...opts.sites };

  function relayout(animate = false) {
    if (disposed) return;
    // A morph that is still running hands over where it is now, so the next one turns from there (no jump).
    const before = morph && layout ? layoutAt(morph.from, morph.to, bloomEase(Math.min(1, (performance.now() - morph.start) / MORPH.duration))) : layout;
    nodes = new Map(opts.nodes.map((n) => [n.id, n]));
    // While a search is on, the hit count takes the caption's place: it is measured with the title, so the
    // heart holds it, and it is about as wide as the caption it replaces, so no region gets folded away by a search.
    const hits = hitCounts();
    const regions = hits ? opts.regions.map((r) => (hits.get(r.id) ? { ...r, caption: strings.hits(hits.get(r.id)!) } : r)) : opts.regions;
    const areaBoost = opts.highlight instanceof Map ? (searchBoost(opts.regions, opts.nodes, opts.highlight) ?? undefined) : undefined;
    // The overview is laid out once for what it is made of. Closing the lens goes back to that layout, every
    // region where it was: laid out again from where the lens left the cells, it would be another overview.
    const plain = !focus && !hits && !areaBoost;
    const made = [opts.regions, opts.nodes, screen.width, screen.height, screen.inset.top, screen.inset.right, screen.inset.bottom, screen.inset.left, measure, opts.params, strings.more, strings.rest, opts.floors];
    level = opts.floors?.length ? floorIndex(opts.floor) : 0;
    if (!morph && !layout) shownLevel = level;
    if (plain && overview && overview.made.every((x, i) => x === made[i])) [layout, floors] = [overview.floors?.floors[level] ?? overview.layout, overview.floors];
    else {
      const viewport = { width: screen.width, height: screen.height, inset: screen.inset };
      const options = {
        focus,
        areaBoost,
        // Seeded from where the canopy is now, not from the old target: a running morph's cells then keep their
        // order and do not pass through each other on the way to the new target.
        // With kept places an overview always starts from them, also after a lens the page opened in or notes that
        // loaded while a lens was open: a lens pushes the other regions aside, and that is not to be kept.
        previous: opts.sites && (plain || !before) ? { sites: places } : before,
        params: opts.params,
        more: strings.more,
        rest: strings.rest,
      };
      floors = opts.floors?.length ? layoutFloors({ regions, nodes: opts.nodes, floors: opts.floors }, viewport, measure, options) : null;
      layout = floors ? floors.floors[level]! : layoutCanopy({ regions, nodes: opts.nodes }, viewport, measure, options);
      if (plain) {
        overview = { layout, made, floors };
        places = { ...places, ...layout.sites };
        opts.onSitesChange?.(places);
      }
    }
    if (focus && !layout.regions.some((r) => r.id === focus)) {
      // The focused region is gone (folded into a group, or no longer given): the camera leaves the lens too.
      // The host hears of it too: a group that only a lens made was announced by the click on it a moment ago.
      focus = null;
      opts.onFocusChange?.(null);
      setTarget(lensView());
    }
    neighbours = linkNeighbours(opts.links ?? []);
    view = clampView(view, layout.params);
    target = clampView(target, layout.params);
    if (animate && before && !reduced()) startMorph(before, layout);
    else {
      endMorph();
      build();
    }
  }

  /**
   * Takes new nodes that sit where the old ones sat (`samePlaces`) without laying anything out. The overview
   * that was made for the old nodes stays the overview of the new ones.
   */
  function recolour(old: NodeInput[]) {
    const rimmed = (list: NodeInput[]) => list.map((n) => (n.rim ? "1" : "0")).join("");
    nodes = new Map(opts.nodes.map((n) => [n.id, n]));
    if (overview && overview.made[1] === old) overview.made[1] = opts.nodes;
    // A leaf that gains or loses its rim needs another set of instances: the leaves are built again, on the same layout.
    if (rimmed(old) !== rimmed(opts.nodes)) {
      veilsOf = null;
      if (morph) relayout();
      else build();
      return;
    }
    for (const set of [leaves, morph?.old, ...veils.map((v) => v.leaves)]) {
      if (!set) continue;
      for (const ref of set.refs.values()) {
        const n = nodes.get(ref.node.id);
        if (!n) continue;
        ref.node = n;
        ref.color.set(n.color ?? theme.leaf);
        if (ref.rim && n.rim) ref.rim.color.set(n.rim);
      }
    }
    paintVeils();
    paintLeaves();
  }

  function startMorph(from: CanopyLayout, to: CanopyLayout) {
    // A morph that is still running hands over where its cells are (`from`, from layoutAt). Its leaves sit
    // where the first or the interrupted target had them, not on these cells: they go, and regrow at the end.
    if (morph?.old) disposeLeaves(morph.old);
    clearLens();
    const old = morph ? null : leaves;
    if (old) for (const m of Object.values(old.meshes)) m.removeFromParent();
    morph = null;
    const sticks = (l: CanopyLayout) => 2 * l.regions.length + l.tufts.length;
    // Regions that fold away on the way are drawn next to the ones that take their place, each with its trunks
    // and, while its heart holds it, its title.
    leaving = from.regions.filter((r) => !to.regions.some((x) => x.id === r.id));
    comingFrom = from;
    build(frameOf(from), sticks(from) + sticks(to));
    morph = { from, to, start: performance.now(), old };
    if (old && world) for (const m of Object.values(old.meshes)) world.add(m);
    if (leaves) for (const m of Object.values(leaves.meshes)) m.visible = false;
    shown = frameOf(from);
    showBelow(false);
    paintLeaves();
    schedule();
  }

  /**
   * The rhizome and the routes are laid along the target layout's corridors and trunks. While the cells are
   * still moving those would cut across them, so they wait for the morph to settle, like the leaves.
   */
  function showBelow(on: boolean) {
    if (under) under.group.visible = on;
    if (rails) rails.group.visible = on;
    if (routes) routes.visible = on;
  }

  /** One step of the morph: cells, crowns and trunks follow the eased frame; leaves shrink, then regrow. */
  function morphStep(now: number) {
    if (!morph || !layout) return;
    const elapsed = now - morph.start;
    if (elapsed >= MORPH.duration) {
      endMorph();
      if (crowns) crownBuffers(frameOf(layout), layout.params, theme, crowns);
      if (ground) placeTrunks(ground.trunks, frameOf(layout), layout.params);
      applyDepth();
      paintLeaves();
      return;
    }
    shown = interpolateLayout(morph.from, morph.to, bloomEase(elapsed / MORPH.duration));
    if (crowns) crownBuffers(shown, layout.params, theme, crowns);
    if (ground) placeTrunks(ground.trunks, shown, layout.params);
    if (morph.old && elapsed >= MORPH.shrink) {
      disposeLeaves(morph.old);
      morph.old = null;
      if (leaves) for (const m of Object.values(leaves.meshes)) m.visible = true;
    }
    paintLeaves();
  }

  function endMorph() {
    if (!morph) return;
    for (const l of labels) if (l.leaving) l.el.remove();
    labels = labels.filter((l) => !l.leaving);
    leaving = [];
    comingFrom = null;
    if (morph.old) disposeLeaves(morph.old);
    if (leaves) for (const m of Object.values(leaves.meshes)) m.visible = true;
    morph = null;
    shown = null;
    showBelow(true);
    buildLens();
  }

  function disposeLeaves(set: LeafBuffers) {
    // Adding them to a throwaway group takes them out of the scene first.
    disposeObject(new THREE.Group().add(...Object.values(set.meshes)));
  }

  function build(start: CanopyFrame | null = null, trunkCapacity = 0) {
    if (!layout) return;
    if (world) {
      scene.remove(world);
      disposeObject(world);
    }
    world = new THREE.Group();
    lensCrown = null;
    lensGone = null;
    lensRoots = null;
    const veiledBefore = veil;
    const at = start ?? frameOf(layout);
    crowns = crownBuffers(at, layout.params, theme);
    const reach = layout.params.bedRadius * 1.3;
    sun.shadow.camera.left = sun.shadow.camera.bottom = -reach;
    sun.shadow.camera.right = sun.shadow.camera.top = reach;
    sun.shadow.camera.updateProjectionMatrix();
    crowns.mesh.castShadow = true;
    crowns.mesh.receiveShadow = true;
    world.add(crowns.mesh, crowns.lines);
    leaves = leafBuffers(layout, nodes, theme);
    for (const m of Object.values(leaves.meshes)) world.add(m);
    ground = groundBuffers(at, layout.params, theme, trunkCapacity);
    world.add(ground.group);
    rhizome = null;
    corridors = corridorGraph(layout);
    if (isMetro()) {
      under = underBuffers(layout, { hubs: [], strands: [], roots: [], runners: [], dropped: [] }, theme);
      buildMetro();
    } else {
      metro = rails = null;
      under = underBuffers(layout, runners(), theme);
    }
    world.add(under.group);
    buildVeils();
    routes = null;
    buildRoutes();
    scene.add(world);
    buildLabels();
    buildTags();
    if (!start) {
      buildLens();
      // Another floor under an open lens: the veil is there already.
      if (lensCrown && veiledBefore > 0.5) veil = veiledBefore;
    }
    applyDepth();
    // New labels start in place, not stacked at the corner until the next frame.
    placeLabels(currentProjection());
    tree.update(layout, nodes, opts.hubs ?? []);
    paintLeaves();
    schedule();
  }

  /** Hubs on the corridors (underground "runners"). In the metro nothing draws them; they are placed when asked for. */
  function runners(): RhizomeLayout {
    return (rhizome ??= routeRhizome(layout!, opts.hubs ?? []));
  }

  /** Builds the scene again on the same layout. A morph that is still running goes straight to its end first. */
  function rebuild() {
    endMorph();
    build();
  }

  /** The metro of the shared plan: the same on every floor, laid out once for what it is made of. */
  function buildMetro() {
    if (!layout || !world || !under) return;
    if (rails) {
      rails.group.removeFromParent();
      disposeObject(rails.group);
    }
    const hubs = opts.hubs ?? [];
    const chosen = selected && hubs.some((h) => h.id === selected) ? selected : null;
    const plan = floors?.plan ?? layout;
    const made = [plan, hubs, opts.links, opts.metroLines];
    // A line that is on the map already needs no other map when its hub is selected.
    if (!metro || !made.every((x, i) => x === metroMade[i]) || (chosen && metro.bundled.includes(chosen))) {
      metro = routeMetro(plan, hubs, opts.links, { maxLines: opts.metroLines, always: chosen ? [chosen] : [] });
      metroMade = made;
    }
    const net = metro;
    rails = metroBuffers(layout, net, theme, new Map(hubs.flatMap((h) => (h.color ? [[h.id, h.color] as const] : []))));
    rails.group.visible = !morph;
    world.add(rails.group);
    const at = new Map(net.stations.map((s) => [s.id, s]));
    const { y, r } = rails;
    // A line is named at one of its stations; the end of the line comes first.
    under.hubs = net.lines.map((l) => {
      const s = at.get(l.stations[0]!)!;
      return { id: l.id, at: [s.at[0], y, s.at[1]] as [number, number, number], r };
    });
  }

  function buildVeils() {
    if (!world) return;
    if (veilsOf !== floors || !floors) {
      for (const v of veils) {
        v.group.removeFromParent();
        disposeObject(v.group);
      }
      veils = floors ? veilBuffers(floors, nodes, theme) : [];
      veilsOf = floors;
      paintVeils();
    }
    for (const v of veils) scene.add(v.group);
  }

  /** Every frame: where the veils are, and how much of them shows. They go as the camera moves in on one floor, in the lens, and below ground. */
  function placeVeils() {
    if (!veils.length) return;
    const near = stackShare(view.zoom);
    const h = params().floorHeight;
    veils.forEach((v, i) => {
      const here = Math.max(0, 1 - Math.abs(i - shownLevel));
      const rest = (FLOOR_VEIL + (hoverFloor === i ? 0.22 : 0)) * near * (morph ? 0.6 : 1);
      placeVeil(v, i, i - level, h, (rest + (1 - rest) * here) * (1 - depth) * (1 - veil), theme.ground);
    });
  }

  /** Search and time reach every floor: on a veil too, only hits keep their colour and only what has grown shows. */
  function paintVeils() {
    const hl = opts.highlight;
    const c = new THREE.Color();
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const { leaves: set } of veils) {
      for (const ref of set.refs.values()) {
        const mesh = set.meshes[ref.mesh]!;
        const dim = (hl && !hl.has(ref.node.id)) || ref.node.state === "muted" ? DIM : 0;
        mesh.setColorAt(ref.index, c.copy(ref.color).lerp(ref.tone, dim));
        mesh.setMatrixAt(ref.index, grown(ref.node) ? ref.base : none);
        if (!ref.rim) continue;
        const rim = set.meshes[ref.rim.mesh]!;
        rim.setColorAt(ref.rim.index, c.copy(ref.rim.color).lerp(ref.tone, dim));
        rim.setMatrixAt(ref.rim.index, grown(ref.node) ? ref.base : none);
      }
      for (const m of Object.values(set.meshes)) {
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
    }
  }

  /** Opens another floor. Nothing moves on the plan: an open lens stays open on the same region. */
  function setFloor(index: number, tell = true) {
    if (!floors || !layout || index === level || !floors.floors[index]) return;
    endMorph();
    level = index;
    opts.floor = opts.floors![index]!.id;
    layout = floors.floors[index]!;
    if (reduced()) shownLevel = level;
    hoverFloor = null;
    hover = null;
    opts.onHover?.(null, null);
    build();
    const f = opts.floors![index]!;
    live.textContent = strings.floorSummary(f.label, Object.keys(layout.nodeRegion).length);
    if (tell) opts.onFloorChange?.(f.id);
  }

  interface Tag {
    el: HTMLButtonElement;
    /** Index of the floor, or -1 for below ground. */
    floor: number;
    width: number;
  }
  let tagList: Tag[] = [];

  function buildTags() {
    const hadFocus = tagList.findIndex((t) => t.el === document.activeElement);
    tags.textContent = "";
    tagList = [];
    tags.setAttribute("aria-label", strings.floors);
    tags.style.display = floors ? "" : "none";
    if (!floors || !opts.floors?.length) return;
    const hl = opts.highlight;
    const hits = floors.floors.map(() => 0);
    if (hl) for (const id of hl.keys()) if (floors.floorOf.has(id)) hits[floors.floorOf.get(id)!]!++;
    const add = (floor: number, label: string, caption: string) => {
      const el = document.createElement("button");
      el.type = "button";
      const on = floor < 0 ? depthTarget > 0.5 : floor === level && depthTarget <= 0.5;
      el.setAttribute("aria-pressed", String(on));
      if (floor >= 0) el.dataset.floor = opts.floors![floor]!.id;
      else el.dataset.below = "";
      el.style.cssText = `position:absolute;left:0;top:0;pointer-events:auto;cursor:pointer;border:0;border-radius:8px;padding:5px 10px;text-align:left;white-space:nowrap;will-change:transform;color:${on ? theme.paper : theme.ink};background:${on ? theme.ink : theme.paper}`;
      const b = document.createElement("span");
      b.textContent = label;
      b.style.cssText = `display:block;font:${theme.fonts.title};font-size:14px;line-height:18px`;
      const s = document.createElement("span");
      s.textContent = caption;
      s.style.cssText = `display:block;font:${theme.fonts.caption};line-height:14px;opacity:.8`;
      el.append(b, s);
      el.addEventListener("click", () => {
        if (floor < 0) setDepth(1);
        else {
          if (depthTarget > 0.5) setDepth(0);
          setFloor(floor);
        }
        buildTags();
      });
      el.addEventListener("pointerenter", () => {
        hoverFloor = floor >= 0 && floor !== level ? floor : null;
        schedule();
      });
      el.addEventListener("pointerleave", () => {
        hoverFloor = null;
        schedule();
      });
      tags.appendChild(el);
      tagList.push({ el, floor, width: el.offsetWidth });
    };
    for (let i = opts.floors.length - 1; i >= 0; i--) {
      const f = opts.floors[i]!;
      add(i, f.label, hl ? strings.hits(hits[i]!) : (f.caption ?? String(Object.keys(floors.floors[i]!.nodeRegion).length)));
    }
    if (opts.hubs?.length) add(-1, strings.belowGround, strings.linkCount(opts.links?.length ?? 0));
    if (hadFocus >= 0) tagList[hadFocus]?.el.focus({ preventScroll: true });
  }

  /** Room the tags take on screen, for the labels to keep clear of. */
  let tagRects: Rect[] = [];
  /** Rows the tags take at the bottom: more than one where the screen is too narrow for all of them side by side. */
  let tagRows = 1;

  /** The tags stand left of the stack, each at the height of its floor with a line to its edge; in a row at the bottom where there is no room. */
  function placeTags(pr: Projection) {
    tagRects = [];
    leaders.setAttribute("d", "");
    if (!tagList.length) return;
    leaders.setAttribute("stroke", theme.ink);
    const safe = safeRect(screen);
    const p = params();
    const h = 42;
    const wide = Math.max(...tagList.map((t) => t.width));
    const b = pr.basis;
    const R = p.bedRadius;
    // The side of the bed as it is at the overview: the tags keep their place while the camera moves in.
    const flat = projection({ ...view, zoom: 1, center: [0, 0] }, screen, p);
    const edgeOf = (t: Tag) => toScreen(flat, -R * b.right[0], t.floor < 0 ? -p.trunk : (t.floor - level) * p.floorHeight, -R * b.right[2]);
    const edge = edgeOf(tagList[0]!)[0];
    if (edge - safe.x < wide + 30) {
      const length = (row: Tag[]) => row.reduce((s, t) => s + t.width + 4, -4);
      const rows: Tag[][] = [[]];
      for (const t of tagList) {
        const row = rows[rows.length - 1]!;
        if (row.length && length([...row, t]) > safe.w - 12) rows.push([t]);
        else row.push(t);
      }
      rows.forEach((row, i) => {
        let x = Math.max(safe.x + 6, safe.x + (safe.w - length(row)) / 2);
        const y = safe.y + safe.h - (rows.length - i) * (h + 4) - 2;
        for (const t of row) {
          t.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
          tagRects.push([x, y, x + t.width, y + h]);
          x += t.width + 4;
        }
      });
      if (tagRows !== rows.length) {
        tagRows = rows.length;
        schedule();
      }
      return;
    }
    tagRows = 1;
    const ys = tagList.map((t) => edgeOf(t)[1]);
    // Seen from above the floors lie on each other: the tags keep their distance.
    const mid = ys.reduce((s, y) => s + y, 0) / ys.length;
    const at = [...ys];
    for (let i = 1; i < at.length; i++) at[i] = Math.max(at[i]!, at[i - 1]! + h + 6);
    const shift = mid - at.reduce((s, y) => s + y, 0) / at.length;
    const x = Math.max(safe.x + 8, edge - wide - 46);
    let d = "";
    tagList.forEach((t, i) => {
      const y = Math.min(safe.y + safe.h - h / 2 - (at.length - 1 - i) * (h + 6), Math.max(safe.y + h / 2 + i * (h + 6), at[i]! + shift));
      t.el.style.transform = `translate(${x.toFixed(1)}px, ${(y - h / 2).toFixed(1)}px)`;
      tagRects.push([x, y - h / 2, x + t.width, y + h / 2]);
      if (stackShare(view.zoom) > 0.5 && depth < 0.5) {
        const [ex, ey] = edgeOf(t);
        const from = x + t.width + 5;
        d += `M${from.toFixed(1)},${y.toFixed(1)}L${Math.max(from, ex - 16).toFixed(1)},${y.toFixed(1)}L${(ex - 2).toFixed(1)},${ey.toFixed(1)}`;
      }
    });
    leaders.setAttribute("d", d);
  }

  /** The veiled floor under a screen point that the floor being read leaves free. */
  function floorAt(sx: number, sy: number): number | null {
    if (!floors || depth > 0.5 || stackShare(view.zoom) < 0.5) return null;
    const pr = currentProjection();
    const { bedRadius: R, floorHeight: h } = params();
    const inside = (i: number) => Math.hypot(...planAt(pr, sx, sy, (i - level) * h)) < R;
    if (inside(level)) return null;
    const order = floors.floors.map((_, i) => i).sort((a, b) => Math.abs(a - level) - Math.abs(b - level));
    return order.find(inside) ?? null;
  }

  function screenOfNode(id: string): { x: number; y: number } | null {
    const lf = carrierOf(id)?.leaf;
    if (!lf) return null;
    const at = leafAt(lf);
    const [x, y] = toScreen(currentProjection(), at[0], at[1], at[2]);
    return { x, y };
  }

  /** Every leaf of a region: those on its tufts and those on the buildings that stand on them. */
  function leavesIn(region: string): LeafLayout[] {
    if (!layout) return [];
    return [...layout.tufts.filter((t) => t.region === region).flatMap((t) => t.leaves), ...layout.buildings.filter((b) => b.region === region).flatMap((b) => b.leaves)];
  }

  /** The notes a focused region's heart lists: its most important ones, by rank. */
  function listedNotes(region: string): NodeInput[] {
    return leavesIn(region)
      .map((l) => nodes.get(l.node))
      .filter((n): n is NodeInput => Boolean(n) && n!.state !== "fallen" && n!.state !== "muted" && n!.shape !== "seed")
      .sort((a, b) => (b.rank ?? 0.5) - (a.rank ?? 0.5) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, LENS_LIST.max);
  }

  function dropLensGone() {
    for (const o of [lensGone?.crown.mesh, lensGone?.crown.lines]) {
      if (!o) continue;
      o.removeFromParent();
      disposeObject(o);
    }
    lensGone = null;
  }

  function clearLens() {
    dropLensGone();
    // The veil goes back the way it came: the closed lens's crown stays and fades out with it.
    if (lensCrown && lensRegion && veil > 0 && !reduced()) {
      lensGone = { crown: lensCrown, region: lensRegion, nodes: lensNodes };
      lensCrown = null;
    }
    for (const o of [lensCrown?.mesh, lensCrown?.lines, lensRoots]) {
      if (!o) continue;
      o.removeFromParent();
      disposeObject(o);
    }
    lensCrown = null;
    lensRegion = null;
    lensRoots = null;
    lensNodes = null;
    lensHubs = null;
    lensList?.el.remove();
    lensList = null;
    veilTarget = 0;
    if (!lensGone) veil = 0;
  }

  function buildLens() {
    clearLens();
    const r = focus && layout && world && !morph ? layout.regions.find((x) => x.id === focus) : null;
    if (!r || !layout || !world) {
      applyDepth();
      return;
    }
    const frame = frameOf(layout);
    lensCrown = crownBuffers(
      { k: 0, regions: frame.regions.filter((x) => x.id === r.id), tufts: frame.tufts.filter((t) => t.region === r.id), buildings: frame.buildings.filter((b) => b.region === r.id) },
      layout.params,
      theme,
    );
    world.add(lensCrown.mesh, lensCrown.lines);
    lensRegion = r.id;
    veilTarget = 1;
    lensCrown.mesh.castShadow = true;
    lensCrown.mesh.receiveShadow = true;
    if (reduced()) veil = 1;
    lensNodes = new Set(leavesIn(r.id).map((l) => l.node));
    // Roots: this region's runners, from its trunk base along the corridors to every hub it shares, drawn in full.
    // In the metro these are the lines that stop under it: they stay lit, the others step back.
    const mineRunners = metro ? [] : runners().runners.filter((x) => x.region === r.id);
    const stops = new Set(metro?.stations.filter((s) => s.region === r.id).map((s) => s.id));
    lensHubs = new Set(metro ? metro.lines.filter((l) => l.stations.some((s) => stops.has(s))).map((l) => l.id) : mineRunners.map((x) => x.hub));
    const g = -layout.params.trunk + 0.4;
    const lines = mineRunners.map((x) => x.points.map((q): [number, number, number] => [q[0], g, q[1]]));
    if (lines.length) {
      lensRoots = routeBuffers(lines, theme.runner);
      world.add(lensRoots);
    }
    // The heart's reading list: the region's notes by rank, as many as the heart holds at the current zoom.
    const notes = listedNotes(r.id);
    if (notes.length) {
      const el = document.createElement("div");
      el.style.cssText = `position:absolute;left:0;top:0;display:flex;flex-direction:column;align-items:center;will-change:transform;transition:opacity 240ms cubic-bezier(.22,1.1,.36,1);opacity:0`;
      const items = notes.map((n) => {
        const it = document.createElement("div");
        it.dataset.node = n.id;
        it.textContent = n.label ?? n.id;
        it.style.cssText = `max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:${theme.fonts.node};line-height:${LENS_LIST.line}px;color:${theme.ink};opacity:.78;cursor:pointer;pointer-events:auto`;
        it.addEventListener("pointerenter", () => {
          if (!grown(nodes.get(n.id))) return;
          hover = { type: "node", id: n.id };
          opts.onHover?.(hover, screenOfNode(n.id));
          paintLeaves();
        });
        it.addEventListener("pointerleave", () => {
          if (hover?.id !== n.id) return;
          hover = null;
          opts.onHover?.(null, null);
          paintLeaves();
        });
        it.addEventListener("click", (e) => {
          e.stopPropagation();
          // The keys (Escape, arrows) keep working on the canopy after a click on the list.
          canvas.focus({ preventScroll: true });
          select(n.id);
        });
        el.appendChild(it);
        return it;
      });
      labelLayer.appendChild(el);
      lensList = { el, items };
    }
    applyDepth();
    paintLeaves();
    placeLabels(currentProjection());
  }

  function buildLabels() {
    if (!layout) return;
    labelLayer.textContent = "";
    labels = [];
    const base = "position:absolute;left:0;top:0;white-space:nowrap;text-align:center;will-change:transform;transition:opacity 240ms cubic-bezier(.22,1.1,.36,1)";
    for (const r of [...layout.regions, ...leaving]) {
      const el = document.createElement("div");
      el.style.cssText = `${base};color:${theme.ink}`;
      const b = document.createElement("b");
      b.style.cssText = `display:block;white-space:pre;font:${theme.fonts.title};line-height:22px`;
      // Cut short here, or where a running morph comes from: the title has both texts, and shows the short one first.
      const short = r.title ? r : comingFrom?.regions.find((x) => x.id === r.id && x.title);
      b.textContent = titleLines(short?.title ?? r.label).join("\n");
      const span = document.createElement("span");
      span.style.cssText = `display:block;white-space:pre;font:${theme.fonts.caption};line-height:14px;letter-spacing:.03em;opacity:.86`;
      const marks = opts.regions.find((q) => q.id === r.id)?.captionColors;
      let mark = 0;
      for (const part of (r.caption ?? "").split(/(\u25CF)/)) {
        if (part === "\u25CF" && marks) {
          const dot = document.createElement("span");
          dot.textContent = part;
          dot.style.color = marks[mark++] ?? "";
          span.append(dot);
        } else span.append(part);
      }
      el.append(b, span);
      labelLayer.appendChild(el);
      labels.push({
        el,
        kind: "title",
        id: r.id,
        at: [r.heart.c[0], 0, r.heart.c[1]],
        ...(metro?.titles[r.id]
          ? { ground: [metro.titles[r.id]!.at[0], -layout.params.trunk, metro.titles[r.id]!.at[1]] as [number, number, number], groundRoom: metro.titles[r.id]!.r }
          : { ground: [r.c[0], -layout.params.trunk, r.c[1]] as [number, number, number], groundRoom: r.r }),
        size: r.titleSize,
        room: r.heart.r,
        need: 0,
        caption: span,
        ...(short?.title
          ? {
              name: {
                el: b,
                short: short.title,
                full: r.label,
                size: r.title ? { width: Math.max(measure(r.label, "title").width, r.titleSize.width), height: r.titleSize.height } : r.titleSize,
                shortSize: short.titleSize,
                whole: false,
              },
            }
          : {}),
        ...(layout.regions.includes(r) ? {} : { leaving: true as const }),
      });
    }
    for (const t of layout.tufts) {
      if (!t.label || !t.labelSize || !Number.isFinite(t.labelZoom)) continue;
      const el = document.createElement("div");
      el.dataset.topic = t.id;
      el.style.cssText = `${base};font:${theme.fonts.topic};line-height:18px;letter-spacing:.08em;color:${theme.ink};opacity:0`;
      el.textContent = t.label;
      labelLayer.appendChild(el);
      // On a quarter that carries buildings the name sits on the plaza, on two lines when it is long.
      const c = t.city ? t.city.plaza.c : t.crown.c;
      if (t.labelLines) {
        el.style.whiteSpace = "pre";
        el.textContent = t.labelLines.join("\n");
      }
      labels.push({
        el,
        kind: "topic",
        id: t.id,
        tuft: t.id,
        at: [c[0], t.crown.height, c[1]],
        size: t.labelSize,
        room: 0,
        need: t.labelZoom,
        ...(t.city ? { area: { poly: t.crown.table, h: t.crown.height, lots: layout.buildings.filter((b) => b.tuft === t.id).map((b) => b.lot) } } : {}),
      });
    }
    for (const b of layout.buildings) {
      if (!b.label || !b.labelSize || !Number.isFinite(b.labelZoom)) continue;
      const el = document.createElement("div");
      el.dataset.building = b.id;
      el.style.cssText = `${base};font:${theme.fonts.building ?? theme.fonts.topic};line-height:16px;letter-spacing:.06em;color:${theme.ink};opacity:0`;
      el.textContent = b.labelLines ? b.labelLines.join("\n") : b.label;
      if (b.labelLines) el.style.whiteSpace = "pre";
      labelLayer.appendChild(el);
      const h = b.base + b.block.roofHeight;
      labels.push({ el, kind: "building", id: b.id, tuft: b.tuft, at: [b.block.c[0], h, b.block.c[1]], size: b.labelSize, room: 0, need: b.labelZoom, area: { poly: b.block.roof, h } });
    }
    if (metro && rails) {
      metroLabels(base);
      return;
    }
    const placed = new Map((rhizome?.hubs ?? []).map((h) => [h.id, h]));
    for (const h of under?.hubs ?? []) {
      const hub = placed.get(h.id)!;
      const el = document.createElement("div");
      el.style.cssText = `${base};font:${theme.fonts.hub};line-height:16px;letter-spacing:.08em;color:${theme.ink};background:${theme.paper};padding:2px 8px;border-radius:999px;opacity:0`;
      el.textContent = hub.label;
      labelLayer.appendChild(el);
      labels.push({ el, kind: "hub", id: h.id, at: h.at, size: measure(hub.label, "hub"), room: 0, need: 0, dot: h.r, weight: hub.weight });
    }
  }

  /** Names below ground: every line at one of its stations in the line's colour, and every station. */
  function metroLabels(base: string) {
    if (!metro || !rails) return;
    const { y, r, colors } = rails;
    const at = new Map(metro.stations.map((s) => [s.id, s]));
    const ways = (q: Vec2): Vec2[] =>
      metro!.tunnels.flatMap((t): Vec2[] => {
        const from = Math.hypot(t.a[0] - q[0], t.a[1] - q[1]) < 1e-6 ? t.b : Math.hypot(t.b[0] - q[0], t.b[1] - q[1]) < 1e-6 ? t.a : null;
        if (!from) return [];
        const l = Math.hypot(from[0] - q[0], from[1] - q[1]);
        return [[(from[0] - q[0]) / l, (from[1] - q[1]) / l]];
      });
    const spotOf = new Map(metro.stations.map((s) => [s.id, { at: [s.at[0], y, s.at[1]] as [number, number, number], busy: ways(s.at) }]));
    const reach = (s: { bar: [Vec2, Vec2] }) => r + Math.hypot(s.bar[0][0] - s.bar[1][0], s.bar[0][1] - s.bar[1][1]) / 2;
    for (const l of metro.lines) {
      const el = document.createElement("div");
      el.dataset.line = l.id;
      const color = colors.get(l.id)!;
      const lum = new THREE.Color(color).getHSL({ h: 0, s: 0, l: 0 }).l;
      el.style.cssText = `${base};font:${theme.fonts.hub};line-height:16px;letter-spacing:.04em;color:${lum > 0.66 ? theme.ink : "#fff"};background:${color};padding:1px 8px;border-radius:5px;opacity:0`;
      el.textContent = l.label;
      labelLayer.appendChild(el);
      // Ends first, then the stops in between.
      const ids = [l.stations[0]!, l.stations[l.stations.length - 1]!, ...l.stations.slice(1, -1)];
      labels.push({ el, kind: "hub", id: l.id, at: spotOf.get(ids[0]!)!.at, size: { ...measure(l.label, "hub"), height: 18 }, room: 0, need: 0, dot: r, weight: l.links, spots: ids.map((id) => spotOf.get(id)!) });
    }
    for (const s of metro.stations) {
      if (!s.label || !at.has(s.id)) continue;
      const el = document.createElement("div");
      el.dataset.station = s.id;
      const halo = `0 0 3px ${theme.footprint}`;
      el.style.cssText = `${base};font:${theme.fonts.topic};line-height:14px;letter-spacing:.04em;color:${theme.ink};text-shadow:${halo},${halo},${halo},${halo};opacity:0`;
      el.textContent = s.label;
      labelLayer.appendChild(el);
      labels.push({ el, kind: "station", id: s.id, at: spotOf.get(s.id)!.at, size: { width: measure(s.label, "topic").width - 4, height: 15 }, room: 0, need: 0, dot: reach(s), weight: s.links, spots: [spotOf.get(s.id)!] });
    }
  }

  /**
   * Places the names of the metro: lines first, then stations, heaviest first. A name takes the side of its station
   * where no track leaves, never lies on a title, a station or another name, and stays hidden rather than do so.
   */
  function placeMetroLabels(pr: Projection, taken: Rect[]) {
    const below = depth > 0.6 && !morph;
    const inLens = Boolean(lensCrown) && !morph && !below;
    const safe = safeRect(screen);
    const lensPoly = inLens ? ccw((layout?.regions.find((r) => r.id === focus)?.poly ?? []).map((q) => toScreen(pr, q[0], 0, q[1]))) : null;
    const lit = below ? litLines() : null;
    const free = labels.filter((l) => l.kind === "hub" || l.kind === "station").sort((a, b) => Number(a.kind === "station") - Number(b.kind === "station") || (b.weight ?? 0) - (a.weight ?? 0) || (a.id < b.id ? -1 : 1));
    const show = (l: Label) => (below ? l.kind === "station" || !lit || lit.has(l.id) : inLens && l.kind === "hub" && Boolean(lensHubs?.has(l.id)));
    if (below)
      for (const l of free) {
        if (l.kind !== "station") continue;
        const [x, y] = toScreen(pr, l.at[0], l.at[1], l.at[2]);
        const r = Math.min(l.dot ?? 1, 2) * pr.z;
        taken.push([x - r, y - r, x + r, y + r]);
      }
    const o = toScreen(pr, 0, 0, 0);
    for (const l of free) {
      let found: { c: Rect; spot: number; side: number } | null = null;
      if (show(l)) {
        const w = l.size.width;
        const h = l.size.height;
        const off = (l.dot ?? 1) * pr.z + 4;
        const spots = l.spots!;
        const order = spots.map((_, i) => i);
        if (l.spot !== undefined && l.spot < order.length) order.unshift(...order.splice(l.spot, 1));
        for (const i of order) {
          const { at, busy } = spots[i]!;
          const [x, y] = toScreen(pr, at[0], at[1], at[2]);
          if (x < safe.x || x > safe.x + safe.w || y < safe.y || y > safe.y + safe.h) continue;
          const ways = busy.map((d) => {
            const s = toScreen(pr, d[0], 0, d[1]);
            const n = Math.hypot(s[0] - o[0], s[1] - o[1]) || 1;
            return [(s[0] - o[0]) / n, (s[1] - o[1]) / n];
          });
          const k = Math.SQRT1_2 * off;
          const sides: [Rect, number, number][] = [
            [rectAt(x + off + w / 2, y, w, h), 1, 0],
            [rectAt(x - off - w / 2, y, w, h), -1, 0],
            [rectAt(x, y - off - h / 2, w, h), 0, -1],
            [rectAt(x, y + off + h / 2, w, h), 0, 1],
            [rectAt(x + k + w / 2, y - k - h / 2, w, h), 0.8, -0.6],
            [rectAt(x + k + w / 2, y + k + h / 2, w, h), 0.8, 0.6],
            [rectAt(x - k - w / 2, y - k - h / 2, w, h), -0.8, -0.6],
            [rectAt(x - k - w / 2, y + k + h / 2, w, h), -0.8, 0.6],
          ];
          const cost = sides.map(([, dx, dy], s) => Math.max(-1, ...ways.map((q) => q[0]! * dx + q[1]! * dy)) - (l.side === s && l.spot === i ? 0.5 : 0) + s * 0.01);
          for (const s of cost.map((_, j) => j).sort((a, b) => cost[a]! - cost[b]!)) {
            const c = sides[s]![0];
            if (c[0] < safe.x || c[1] < safe.y || c[2] > safe.x + safe.w || c[3] > safe.y + safe.h) continue;
            if (taken.some((t) => overlaps(c, t))) continue;
            if (lensPoly && lensPoly.length >= 3 && ([[c[0], c[1]], [c[2], c[1]], [c[0], c[3]], [c[2], c[3]], [(c[0] + c[2]) / 2, (c[1] + c[3]) / 2]] as Vec2[]).some((q) => contains(lensPoly, q))) continue;
            found = { c, spot: i, side: s };
            break;
          }
          if (found) break;
        }
      }
      if (found) {
        const { c } = found;
        taken.push(c);
        [l.spot, l.side] = [found.spot, found.side];
        l.el.style.transform = `translate(${((c[0] + c[2]) / 2).toFixed(1)}px, ${((c[1] + c[3]) / 2).toFixed(1)}px) translate(-50%, -50%)`;
      } else l.spot = l.side = undefined;
      l.el.style.transitionProperty = found ? "opacity" : "none";
      l.el.style.opacity = found ? "1" : "0";
    }
  }

  /** The lines in full colour: the hovered one, the selected one, those a selected node is linked to, or those that stop under the lens. */
  function litLines(): Set<string> | null {
    if (!metro) return null;
    const known = (id: string | null | undefined) => Boolean(id && metro!.lines.some((l) => l.id === id));
    if (hover?.type === "hub" && known(hover.id)) return new Set([hover.id]);
    if (known(selected)) return new Set([selected!]);
    if (selected) {
      const mine = (neighbours.get(selected) ?? []).filter(known);
      if (mine.length) return new Set(mine);
    }
    return lensHubs && lensCrown ? lensHubs : null;
  }

  function hitCounts(): Map<string, number> | null {
    const hl = opts.highlight;
    if (!hl) return null;
    const parent = new Map(opts.regions.map((r) => [r.id, r.parent ?? null]));
    const top = (id: string) => {
      const seen = new Set<string>();
      for (let cur = id; ; ) {
        const up = parent.get(cur);
        if (!up || !parent.has(up) || seen.has(up)) return cur;
        seen.add(cur);
        cur = up;
      }
    };
    const out = new Map<string, number>();
    for (const id of hl.keys()) {
      const n = nodes.get(id);
      if (!n) continue;
      const r = top(n.region);
      out.set(r, (out.get(r) ?? 0) + 1);
    }
    return out;
  }

  function placeLabels(pr: Projection) {
    // Mid-morph, titles ride on the hearts of the frame on screen; names of topics and buildings wait for the new layout.
    const hearts = shown ? new Map(shown.regions.map((r) => [r.id, r.untitled ? null : r.heart])) : null;
    const cut = shown ? new Set(shown.regions.filter((r) => r.title).map((r) => r.id)) : null;
    // Below the middle of the dial the titles move to the trunk bases on the ground, on a paper pill.
    const below = depth > 0.5;
    const taken: Rect[] = [...tagRects];
    const muted = `#${new THREE.Color(theme.ink).lerp(new THREE.Color(theme.paper), 0.4).getHexString()}`;
    for (const l of labels) {
      if (l.kind === "hub" || l.kind === "station") continue;
      let at = l.at;
      let room = l.room;
      let show = true;
      if (l.kind === "title" && below && l.ground) [at, room] = [l.ground, l.groundRoom ?? room];
      else if (hearts && l.kind === "title") {
        const h = hearts.get(l.id);
        if (h && h.r > 0) [at, room] = [[h.c[0], 0, h.c[1]], h.r];
        else show = false;
      }
      let [x, y] = toScreen(pr, at[0], at[1], at[2]);
      let scale = 1;
      // In the lens, everything outside the focused region steps back with its veil.
      const away = lensCrown && !below && (l.kind === "title" ? l.id !== focus : !lensTufts().has(l.tuft ?? l.id));
      let size = l.size;
      if (l.kind === "title" && l.name) {
        // A name that was cut short is whole again once its heart holds it as the view is now (zoomed in, or seen
        // from above). It comes back with a little room to spare and goes when the room is gone, so it does not flicker.
        // Mid-morph the frame says which of the two its heart holds.
        const has = (room * pr.z * 0.97) / Math.hypot(l.name.size.width / 2, l.name.size.height / (2 * Math.cos(view.tilt)));
        const whole = cut && !(below && l.ground) ? show && !cut.has(l.id) : show && has >= (l.name.whole ? 1 : 1.03);
        if (whole !== l.name.whole) {
          l.name.whole = whole;
          l.name.el.textContent = whole ? l.name.full : l.name.short;
        }
        size = whole ? l.name.size : l.name.shortSize;
      }
      if (l.kind === "title") {
        scale = titleScale(room, pr.z, size.width, size.height, view.tilt);
        // A title with a reading list under it shrinks back to its base size when the list needs the room.
        if (lensList && l.id === focus && scale > 1 && !listFits(size.width * scale, size.height * scale, room * pr.z)) scale = 1;
        // Below ground, and behind the lens's veil, a title sits on a paper pill so nothing shows through it.
        const open = below && Boolean(metro);
        l.el.style.background = (below && !open) || away ? theme.paper : "";
        l.el.style.textShadow = open ? `0 0 4px ${theme.footprint},0 0 4px ${theme.footprint},0 0 4px ${theme.footprint}` : "";
        l.el.style.borderRadius = below || away ? "10px" : "";
        const w = size.width * scale;
        const h = size.height * scale;
        if (lensList && l.id === focus) {
          const block = placeList(x, y, w, h, room * pr.z, show && !below);
          y -= block / 2;
          if (show) taken.push([x - w / 2, y - h / 2, x + w / 2, y - h / 2 + block + h]);
        } else if (show) taken.push(rectAt(x, y, w, h));
      } else {
        show = !morph && !below && (view.zoom >= l.need - 1e-6 || fitsArea(l, pr, x, y));
        // Every name that shows is in the way of hub names like titles are: on a plaza, a roof or a plain tuft.
        if (show) taken.push(rectAt(x, y, l.size.width, l.size.height));
      }
      l.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
      // Behind the veil, a title cut by the edge of the screen says less than none: it is hidden.
      if (away && l.kind === "title" && show) {
        const sr = safeRect(screen);
        const w = (size.width * scale) / 2;
        const h = (size.height * scale) / 2;
        if (tagRects.some((t) => overlaps([x - w, y - h, x + w, y + h], t))) show = false;
        if (x - w < sr.x || x + w > sr.x + sr.w || y - h < sr.y || y + h > sr.y + sr.h) show = false;
      }
      l.el.style.opacity = show ? (away && l.kind !== "title" ? "0.45" : "1") : "0";
      if (l.kind === "title") l.el.style.color = away ? muted : theme.ink;
    }
    if (metro) placeMetroLabels(pr, taken);
    else placeHubLabels(pr, taken);
  }

  /**
   * A name on a plaza or a roof shows from its label zoom on, whatever the view. Before that it shows when it
   * fits as the view is now (a long roof seen along its length, a plaza with a street beside it): on its own
   * roof, or on its own table clear of every lot, it cannot touch anything else. No block reaches past its lot
   * on screen, because no face is steeper than the slope.
   */
  function fitsArea(l: Label, pr: Projection, x: number, y: number): boolean {
    if (!l.area || l.area.poly.length < 3) return false;
    const w = l.size.width / 2 + 1;
    const h = l.size.height / 2 + 1;
    if (x + w < 0 || x - w > screen.width || y + h < 0 || y - h > screen.height) return false;
    const on = ccw(l.area.poly.map((q) => toScreen(pr, q[0], l.area!.h, q[1])));
    for (let i = 0, n = on.length; i < n; i++) {
      const a = on[i]!;
      const b = on[(i + 1) % n]!;
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      // Every corner of the name on the inner side of this edge.
      for (const [cx, cy] of [[x - w, y - h], [x + w, y - h], [x + w, y + h], [x - w, y + h]] as const) if (ex * (cy - a[1]) - ey * (cx - a[0]) < 0) return false;
    }
    for (const lot of l.area.lots ?? []) {
      const P = ccw(lot.map((q) => toScreen(pr, q[0], l.area!.h, q[1])));
      // Apart when the lot lies beyond one side of the name, or the name beyond one side of the lot.
      let apart = P.every((q) => q[0] <= x - w) || P.every((q) => q[0] >= x + w) || P.every((q) => q[1] <= y - h) || P.every((q) => q[1] >= y + h);
      for (let i = 0, n = P.length; i < n && !apart; i++) {
        const a = P[i]!;
        const b = P[(i + 1) % n]!;
        const ex = b[0] - a[0];
        const ey = b[1] - a[1];
        apart = [[x - w, y - h], [x + w, y - h], [x + w, y + h], [x - w, y + h]].every(([cx, cy]) => ex * (cy! - a[1]) - ey * (cx! - a[0]) <= 0);
      }
      if (!apart) return false;
    }
    return true;
  }

  let tuftsInLens: { of: Set<string> | null; ids: Set<string> } = { of: null, ids: new Set() };
  function lensTufts(): Set<string> {
    if (tuftsInLens.of !== lensNodes) tuftsInLens = { of: lensNodes, ids: new Set(layout?.tufts.filter((t) => t.region === focus).map((t) => t.id) ?? []) };
    return tuftsInLens.ids;
  }

  /**
   * How many list lines fit under a title of w x h px in the heart's ellipse (radius `rx` px across, squashed by
   * the tilt), and how wide each of them may be: a line gets the width the ellipse has at its lower edge, so the
   * lines near the middle of the heart are longer than the last one.
   */
  function listRoom(w: number, h: number, rx: number, count: number): { n: number; widths: number[] } {
    const ry = rx * Math.cos(view.tilt);
    const inside = (dx: number, dy: number) => (dx / rx) ** 2 + (dy / ry) ** 2 <= 1;
    const across = (y: number) => 2 * rx * Math.sqrt(Math.max(0, 1 - (y / ry) ** 2)) * 0.94;
    for (let n = count; n > 0; n--) {
      const block = 6 + n * LENS_LIST.line;
      const top = -(h + block) / 2;
      // The title's corners must lie inside the ellipse, and the last line must still be worth reading.
      if (!inside(w / 2, top) || !inside(w / 2, top + h)) continue;
      if (across(top + h + block) < Math.min(120, rx)) continue;
      // A line above the middle is as wide as the ellipse is at its upper edge.
      const widths = Array.from({ length: n }, (_, k) => Math.min(across(top + h + 6 + k * LENS_LIST.line), across(top + h + 6 + (k + 1) * LENS_LIST.line)));
      return { n, widths };
    }
    return { n: 0, widths: [] };
  }

  const liveItems = () => lensList?.items.filter((it) => grown(nodes.get(it.dataset.node ?? ""))) ?? [];

  /** Whether a title this size leaves the list at least three lines (or all it has). */
  function listFits(w: number, h: number, rx: number): boolean {
    const count = liveItems().length;
    return listRoom(w, h, rx, count).n >= Math.min(3, count);
  }

  /**
   * The reading list under the focused region's title, inside the ellipse its heart's incircle makes on screen
   * (radius `rx` px across, squashed by the tilt). Lines are dropped from the end until title and list fit, and
   * every line is cut where the heart ends for it. Returns how much taller the title block got (0 without a list).
   */
  function placeList(x: number, y: number, w: number, h: number, rx: number, on: boolean): number {
    if (!lensList) return 0;
    const live = liveItems();
    const { n, widths } = on ? listRoom(w, h, rx, live.length) : { n: 0, widths: [] };
    for (const it of lensList.items) {
      const k = live.indexOf(it);
      it.style.display = k >= 0 && k < n ? "" : "none";
      if (k >= 0 && k < n) it.style.maxWidth = `${widths[k]!.toFixed(0)}px`;
    }
    if (n <= 0) {
      lensList.el.style.opacity = "0";
      return 0;
    }
    const block = 6 + n * LENS_LIST.line;
    const top = y - (h + block) / 2 + h + 6;
    const width = Math.max(...widths);
    lensList.el.style.width = `${width.toFixed(0)}px`;
    lensList.el.style.transform = `translate(${(x - width / 2).toFixed(1)}px, ${top.toFixed(1)}px)`;
    lensList.el.style.opacity = "1";
    return block;
  }

  /**
   * Free labels (5.3): hub names go through one greedy solver in screen space. Blockers are the titles, every
   * hub dot and the edges of the safe rectangle; heavier hubs go first, each tries right, left, above, below
   * (the side it had last time first) and stays hidden when every side collides.
   */
  function placeHubLabels(pr: Projection, taken: Rect[]) {
    const hubs = labels.filter((l) => l.kind === "hub").sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || (a.id < b.id ? -1 : 1));
    const below = depth > 0.6 && !morph;
    // In the lens the hubs the focused region shares are named too: the ends of its roots.
    const on = (id: string) => below || (Boolean(lensCrown) && !morph && Boolean(lensHubs?.has(id)));
    const safe = safeRect(screen);
    // A hub name never lies on the solid canopy of the lens.
    const lensPoly = lensCrown && !below ? ccw((layout?.regions.find((r) => r.id === focus)?.poly ?? []).map((q) => toScreen(pr, q[0], 0, q[1]))) : null;
    const onLens = (c: Rect) =>
      Boolean(lensPoly && lensPoly.length >= 3) &&
      ([[c[0], c[1]], [c[2], c[1]], [c[0], c[3]], [c[2], c[3]], [(c[0] + c[2]) / 2, (c[1] + c[3]) / 2]] as Vec2[]).some((q) => contains(lensPoly!, q));
    const dots = hubs.map((l) => {
      const [x, y] = toScreen(pr, l.at[0], l.at[1], l.at[2]);
      const r = (l.dot ?? 1) * pr.z + 2;
      return { x, y, r };
    });
    hubs.forEach((l, i) => {
      const d = dots[i]!;
      if (on(l.id)) taken.push([d.x - d.r, d.y - d.r, d.x + d.r, d.y + d.r]);
    });
    hubs.forEach((l, i) => {
      const { x, y, r } = dots[i]!;
      let spot: Rect | null = null;
      if (on(l.id)) {
        const w = l.size.width;
        const h = l.size.height;
        const off = r + 6;
        const sides: Rect[] = [rectAt(x + off + w / 2, y, w, h), rectAt(x - off - w / 2, y, w, h), rectAt(x, y - off - h / 2, w, h), rectAt(x, y + off + h / 2, w, h)];
        const order = l.side !== undefined ? [l.side, ...[0, 1, 2, 3].filter((s) => s !== l.side)] : [0, 1, 2, 3];
        for (const s of order) {
          const c = sides[s]!;
          const inside = c[0] >= safe.x && c[1] >= safe.y && c[2] <= safe.x + safe.w && c[3] <= safe.y + safe.h;
          if (inside && !taken.some((t) => overlaps(c, t)) && !onLens(c)) {
            spot = c;
            l.side = s;
            break;
          }
        }
      }
      if (spot) {
        taken.push(spot);
        l.el.style.transform = `translate(${((spot[0] + spot[2]) / 2).toFixed(1)}px, ${((spot[1] + spot[3]) / 2).toFixed(1)}px) translate(-50%, -50%)`;
      } else l.side = undefined;
      // A hub name that loses its spot goes at once. It is not moved any more, so while it faded it would stay
      // where the view has left it, over whatever takes that place.
      l.el.style.transitionProperty = spot ? "opacity" : "none";
      l.el.style.opacity = spot ? "1" : "0";
    });
  }

  const usualSizes = new WeakMap<object, number>();
  /** The median leaf size (half length) of a set of leaves. */
  function usualLeaf(set: { refs: Map<string, LeafRef> }): number {
    let size = usualSizes.get(set);
    if (size === undefined) {
      const all = [...set.refs.values()].map((ref) => ref.leaf.a).sort((x, y) => x - y);
      size = all[Math.floor(all.length / 2)] ?? 0;
      usualSizes.set(set, size);
    }
    return size;
  }

  function paintLeaves() {
    // During a morph the old leaves shrink to nothing first, then the new ones regrow at their slots.
    const elapsed = morph ? performance.now() - morph.start : Infinity;
    rails?.paint(litLines(), depth, veil);
    const set = morph?.old ?? leaves;
    if (!set) return;
    const scaleOf = morph?.old ? () => Math.max(0, 1 - elapsed / MORPH.shrink) : morph ? (ref: LeafRef) => regrowOf(elapsed, ref.node.rank ?? 0.5) : () => 1;
    const hl = opts.highlight;
    const near = selected ? new Set([selected, ...(neighbours.get(selected) ?? [])]) : null;
    const c = new THREE.Color();
    const m = new THREE.Matrix4();
    const size = new THREE.Matrix4();
    // A search hit is a mark to find. On a crowded building (the narrow tiers of a tower) leaves are small, so a
    // hit there is drawn as large as a usual leaf of this canopy, at most three times its own size.
    const usual = hl ? usualLeaf(set) : 0;
    const veilNodes = lensNodes ?? lensGone?.nodes ?? null;
    for (const ref of set.refs.values()) {
      const mesh = set.meshes[ref.mesh]!;
      // Outside the lens, leaves dim as its veil comes (and come back as it goes), not in one frame.
      const shown = (!hl || hl.has(ref.node.id)) && (!near || near.has(ref.node.id)) && ref.node.state !== "muted";
      const away = veilNodes ? !veilNodes.has(ref.node.id) : false;
      const lit = shown && !away;
      const dim = !shown ? DIM : away ? DIM * veil : 0;
      c.copy(ref.color);
      if (dim) c.lerp(ref.tone, dim);
      mesh.setColorAt(ref.index, c);
      const hit = hl && lit && ref.leaf.a > 0 && ref.leaf.a < usual ? Math.min(3, usual / ref.leaf.a) : 1;
      // Scaled about the leaf centre (the origin of its own frame); a hovered leaf grows 1.3x.
      const k = grown(ref.node) ? scaleOf(ref) * hit * (hover?.type === "node" && hover.id === ref.node.id ? 1.3 : 1) : 0;
      if (ref.rim) {
        // The rim is the leaf at its full size; the leaf sits inside it, smaller and a little above.
        const rim = set.meshes[ref.rim.mesh]!;
        c.copy(ref.rim.color);
        if (dim) c.lerp(ref.tone, dim);
        rim.setColorAt(ref.rim.index, c);
        rim.setMatrixAt(ref.rim.index, k === 1 ? ref.base : m.multiplyMatrices(ref.base, size.makeScale(k, k, k)));
        size.makeScale(k * RIM_INNER, k * RIM_INNER, k).setPosition(0, 0, RIM_LIFT);
        mesh.setMatrixAt(ref.index, m.multiplyMatrices(ref.base, size));
      } else if (k === 1) mesh.setMatrixAt(ref.index, ref.base);
      else mesh.setMatrixAt(ref.index, m.multiplyMatrices(ref.base, size.makeScale(k, k, k)));
    }
    for (const mesh of Object.values(set.meshes)) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    schedule();
  }

  // ---------------------------------------------------------------- depth and link routes
  /** Depth dial (6.3): the canopy fades, footprint outlines and full-colour runners come up. */
  function applyDepth() {
    // Over the metro the canopy goes altogether: the map is a picture of its own. Over the runners a hint of it stays.
    const d = depth;
    const gone = metro ? 1 : 0.93;
    const hint = metro ? 0 : 0.03;
    const front = solid();
    const fade = (m: THREE.Material, cap = front) => {
      const o = Math.min(cap, 1 - gone * d);
      m.visible = o > 0.004;
      m.transparent = o < 0.999;
      m.opacity = o;
      m.depthWrite = !m.transparent;
      m.needsUpdate = true;
    };
    // Translucent objects are drawn in this order: the rest (footprints, routes, the ground's shadow), then the
    // focused crown, the veil, the crown edges, the leaves on top. See fadeCrown.
    const ORDER = { lens: 1, crowns: 3, lines: 5, leaves: 6 };
    // In the lens the whole canopy is the veil; the focused region is drawn again, solid, over its own part of it.
    // Under the veil the trunks and branches of the other regions step back too: through it they were a thicket
    // of dark lines around the one region that is open.
    // Without a lens the veil is 0, or on its way there from a lens that has just closed.
    if (lensGone && veil === 0) dropLensGone();
    const veiled = (1 - (1 - VEIL) * veil) * front;
    // A veil casts no shadow: only what is solid does. Its shadow goes as the veil comes, not in one frame.
    if (crowns) {
      fadeCrown(crowns, Math.min(veiled, 1 - gone * d), ORDER.crowns, (1 - veil) * (floors ? Math.max(0, 1 - Math.abs(shownLevel - level)) : 1) * (metro ? 1 - depth : 1));
      crowns.lines.renderOrder = ORDER.lines;
      crowns.lines.material.opacity = (0.16 * (1 - d) + hint * d) * veiled;
    }
    if (ground) {
      tintTrunks(ground.trunks, lensRegion ?? lensGone?.region ?? null, QUIET * veil, theme.ground);
      // The trunks stand on the stations: they go with the canopy, so nothing stands in front of the map.
      const t = ground.trunks.material;
      const o = metro ? 1 - depth : 1;
      if (t.transparent !== o < 0.999) t.needsUpdate = true;
      t.transparent = o < 0.999;
      t.opacity = o;
      ground.trunks.visible = o > 0.004;
    }
    rails?.paint(litLines(), depth, veil);
    if (lensCrown) {
      fadeCrown(lensCrown, Math.min(front, 1 - gone * d), ORDER.lens);
      lensCrown.lines.renderOrder = ORDER.lines;
      lensCrown.lines.material.opacity = 0.16 * (1 - d) + hint * d;
    }
    if (lensGone) {
      fadeCrown(lensGone.crown, Math.min(veil, 1 - gone * d), ORDER.lens, veil);
      lensGone.crown.lines.renderOrder = ORDER.lines;
      lensGone.crown.lines.material.opacity = (0.16 * (1 - d) + hint * d) * veil;
    }
    for (const set of [leaves, morph?.old]) {
      if (!set) continue;
      fade(set.material);
      for (const m of Object.values(set.meshes)) m.renderOrder = ORDER.leaves;
    }
    // Below the middle of the dial the canopy is a veil: routes are drawn over it, so they never disappear behind it.
    routes?.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) m.depthTest = d <= 0.5 && !floors;
      o.renderOrder = d > 0.5 || floors ? 10 : 0;
    });
    if (under) {
      under.footLines.material.opacity = 0.3 * d;
      // While a node's routes are drawn, the rest of the rhizome steps back so the routes read.
      const quiet = routes ? 0.6 : 0;
      under.runner.color.set(theme.runner).lerp(new THREE.Color(theme.ground), Math.max(quiet, 0.55 * (1 - d)));
      // Seen through the gaps from above, the hubs stay a hint; they turn to ink as the view goes below ground.
      under.hub.color.set(theme.ink).lerp(new THREE.Color(theme.hubFaint), 1 - d);
    }
    schedule();
  }

  function setDepth(d: number, animate = true) {
    depthTarget = clamp01(d);
    if (!animate || reduced()) {
      depth = depthTarget;
      applyDepth();
    }
    opts.onDepthChange?.(depthTarget);
    if (floors) buildTags();
    schedule();
  }

  /** World position of a node's leaf, and the stations of its way down: tuft base, fork, trunk base. */
  function wayDown(id: string): { leaf: [number, number, number]; tuft: string; region: string; stations: [number, number, number][] } | null {
    if (!layout) return null;
    const on = carrierOf(id);
    const t = on?.tuft;
    const lf = on?.leaf;
    const r = t && layout.regions.find((x) => x.id === t.region);
    if (!on || !t || !lf || !r) return null;
    const g = -layout.params.trunk;
    // A leaf on a building goes down through its block to the table first.
    const b = on.building;
    return {
      leaf: leafAt(lf),
      tuft: t.id,
      region: r.id,
      stations: [
        ...(b ? [[b.block.c[0], b.base, b.block.c[1]] as [number, number, number]] : []),
        [t.crown.c[0], -layout.params.skirt, t.crown.c[1]],
        [r.c[0], g + layout.params.trunk * 0.5, r.c[1]],
        [r.c[0], g, r.c[1]],
      ],
    };
  }

  /** Where a node on another floor is, seen from the floor being read. */
  function threadTo(id: string): [number, number, number] | null {
    const f = floors?.floorOf.get(id);
    if (!floors || !layout || f === undefined || f === level) return null;
    elsewhere.of === floors || (elsewhere = { of: floors, nodes: new Map(floors.floors.flatMap((l) => [...l.tufts, ...l.buildings].flatMap((t) => t.leaves.map((lf) => [lf.node, lf] as const)))) });
    const lf = elsewhere.nodes.get(id);
    return lf ? [lf.p[0], lf.y + (f - level) * layout.params.floorHeight, lf.p[1]] : null;
  }
  let elsewhere: { of: FloorsLayout | null; nodes: Map<string, LeafLayout> } = { of: null, nodes: new Map() };

  /** Links of the selected node drawn as routes: leaf, branch, trunk, corridor, trunk, branch, leaf (6.3). */
  function buildRoutes() {
    if (routes) {
      routes.removeFromParent();
      disposeObject(routes);
      routes = null;
      applyDepth();
    }
    if (!layout || !world || !selected || !nodes.has(selected)) return;
    const from = wayDown(selected);
    if (!from) return;
    const g = -layout.params.trunk + 0.35;
    const lines: [number, number, number][][] = [];
    const threads: [number, number, number][][] = [];
    for (const other of (neighbours.get(selected) ?? []).slice(0, 40)) {
      // A leaf the time dial has not grown yet has no route either.
      if (!grown(nodes.get(other))) continue;
      const to = wayDown(other);
      if (!to) {
        // On another floor: a straight thread through the storeys.
        const up = threadTo(other);
        if (up) threads.push([from.leaf, up]);
        continue;
      }
      if (to.region === from.region) {
        lines.push([from.leaf, from.stations[0]!, from.stations[1]!, to.stations[0]!, to.leaf]);
        continue;
      }
      const path = corridors?.route(from.region, to.region);
      if (!path) continue;
      const mid = path.slice(1, -1).map((q): [number, number, number] => [q[0], g, q[1]]);
      lines.push([from.leaf, ...from.stations, ...mid, ...[...to.stations].reverse(), to.leaf]);
    }
    if (!lines.length && !threads.length) return;
    routes = lines.length ? routeBuffers(lines, theme.accent) : new THREE.Group();
    if (threads.length) routes.add(routeBuffers(threads, theme.accent, 0.16));
    routes.visible = !morph;
    world.add(routes);
    applyDepth();
  }

  // ---------------------------------------------------------------- focus ring
  function drawRing(pr: Projection) {
    const item = morph ? null : (treeItem ?? (selected ? (nodes.has(selected) ? nodeItem(selected) : { type: "hub" as const, id: selected }) : null));
    const pts = item ? outline(item, pr) : null;
    if (!pts || pts.length < 3) {
      ring.setAttribute("d", "");
      return;
    }
    ring.setAttribute("stroke", theme.accent);
    ring.setAttribute("d", `M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("L")}Z`);
  }

  function nodeItem(id: string): Extract<TreeItem, { type: "node" }> | null {
    const on = carrierOf(id);
    return on ? { type: "node", id, region: on.tuft.region, tuft: on.tuft.id, ...(on.building ? { building: on.building.id } : {}) } : null;
  }

  function outline(item: TreeItem, pr: Projection): Vec2[] | null {
    if (!layout) return null;
    if (item.type === "hub") {
      // A metro line is marked by its colour: the others step back.
      if (metro) return null;
      const h = under?.hubs.find((x) => x.id === item.id);
      if (!h) return null;
      const [x, y] = toScreen(pr, h.at[0], h.at[1], h.at[2]);
      const r = h.r * pr.z + 3;
      return Array.from({ length: 24 }, (_, i): Vec2 => [x + r * Math.cos((i / 24) * Math.PI * 2), y + r * Math.sin((i / 24) * Math.PI * 2)]);
    }
    if (item.type === "region") return layout.regions.find((r) => r.id === item.id)?.poly.map((q) => toScreen(pr, q[0], 0, q[1])) ?? null;
    if (item.type === "below") return null;
    if (item.type === "topic") return layout.tufts.find((t) => t.id === item.id)?.poly.map((q) => toScreen(pr, q[0], 0, q[1])) ?? null;
    if (item.type === "building") {
      // The footprint, on the table the building stands on.
      const b = layout.buildings.find((x) => x.id === item.id);
      return b?.poly.map((q) => toScreen(pr, q[0], b.base, q[1])) ?? null;
    }
    const on = carrierOf(item.id);
    const t = on?.building ?? on?.tuft;
    const lf = on?.leaf;
    if (!t || !lf) return null;
    if (!grown(nodes.get(lf.node))) return null;
    if (nodes.get(lf.node)?.state === "fallen") {
      const at = leafAt(lf);
      const [x, y] = toScreen(pr, at[0], at[1], at[2]);
      const r = (Math.max(lf.a, lf.b) / 2) * pr.z + 3;
      return Array.from({ length: 20 }, (_, i): Vec2 => [x + r * Math.cos((i / 20) * Math.PI * 2), y + r * Math.sin((i / 20) * Math.PI * 2)]);
    }
    // A ring 3 px outside the leaf: its rim, pushed out from the centre.
    const c = toScreen(pr, lf.p[0], lf.y, lf.p[1]);
    return leafRing(t, lf, 20).map((q) => {
      const s = toScreen(pr, q[0], q[1], q[2]);
      const dx = s[0] - c[0];
      const dy = s[1] - c[1];
      const l = Math.hypot(dx, dy) || 1;
      return [s[0] + (dx / l) * 3, s[1] + (dy / l) * 3] as Vec2;
    });
  }

  // ---------------------------------------------------------------- picking
  /** What carries a node's leaf: its tuft, and the building on that tuft when it sits on one. */
  interface Carrier {
    tuft: TuftLayout;
    building?: BuildingLayout;
    leaf: LeafLayout;
  }
  let carriers: { of: CanopyLayout | null; nodes: Map<string, Carrier>; onTuft: Map<string, BuildingLayout[]> } = { of: null, nodes: new Map(), onTuft: new Map() };
  /** Looked up once per layout: with thousands of leaves, a search through every tuft per question is too slow. */
  function carrierIndex() {
    if (carriers.of !== layout) {
      const index = new Map<string, Carrier>();
      const onTuft = new Map<string, BuildingLayout[]>();
      const tuftById = new Map((layout?.tufts ?? []).map((t) => [t.id, t]));
      for (const t of layout?.tufts ?? []) for (const leaf of t.leaves) index.set(leaf.node, { tuft: t, leaf });
      for (const b of layout?.buildings ?? []) {
        const tuft = tuftById.get(b.tuft);
        if (!tuft) continue;
        (onTuft.get(b.tuft) ?? onTuft.set(b.tuft, []).get(b.tuft)!).push(b);
        for (const leaf of b.leaves) index.set(leaf.node, { tuft, building: b, leaf });
      }
      carriers = { of: layout, nodes: index, onTuft };
    }
    return carriers;
  }
  const carrierOf = (id: string): Carrier | null => carrierIndex().nodes.get(id) ?? null;

  /** Where the view ray through a screen point meets the plane at height h, as a plan point. */
  function planAt(pr: Projection, sx: number, sy: number, h: number): Vec2 {
    const q = toPlan(pr, sx, sy);
    const d = pr.basis.d;
    return [q[0] + (d[0] * h) / d[1], q[1] + (d[2] * h) / d[1]];
  }

  type Pick =
    | { type: "node"; id: string; region: string }
    | { type: "tuft"; id: string; region: string }
    | { type: "building"; id: string; tuft: string; region: string }
    | { type: "heart"; region: string }
    | { type: "hub"; id: string }
    | null;

  function pick(sx: number, sy: number, touch: boolean): Pick {
    if (!layout) return null;
    const pr = currentProjection();
    if (depth > 0.5 && under && !morph) {
      // Below ground the hubs come first: nearest dot within the picking radius.
      let best: string | null = null;
      let bestD = Infinity;
      const floor = metro ? planAt(pr, sx, sy, -layout.params.trunk) : null;
      if (metro && rails && floor) {
        // The nearest line within the picking radius.
        for (const l of metro.lines) {
          for (let i = 1; i < l.points.length; i++) {
            const [a, b] = [l.points[i - 1]!, l.points[i]!];
            const dx = b[0] - a[0];
            const dy = b[1] - a[1];
            const t = Math.min(1, Math.max(0, ((floor[0] - a[0]) * dx + (floor[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
            const d = (Math.hypot(floor[0] - a[0] - dx * t, floor[1] - a[1] - dy * t) - l.width / 2) * pr.z;
            if (d < (touch ? 16 : 6) && d < bestD) [best, bestD] = [l.id, d];
          }
        }
        if (best) return { type: "hub", id: best };
      } else for (const h of under.hubs) {
        const [x, y] = toScreen(pr, h.at[0], h.at[1], h.at[2]);
        const d = Math.hypot(x - sx, y - sy) - h.r * pr.z;
        if (d < (touch ? 22 : 14) && d < bestD) [best, bestD] = [h.id, d];
      }
      if (best) return { type: "hub", id: best };
      // Fallen leaves lie on the ground: below ground they can be picked there.
      let leaf: { id: string; region: string } | null = null;
      let leafD = touch ? 22 : 14;
      for (const t of [...layout.tufts, ...layout.buildings])
        for (const lf of t.leaves) {
          const n = nodes.get(lf.node);
          if (n?.state !== "fallen" || !grown(n)) continue;
          const at = leafAt(lf);
          const [x, y] = toScreen(pr, at[0], at[1], at[2]);
          const d = Math.hypot(x - sx, y - sy);
          if (d < leafD) [leaf, leafD] = [{ id: lf.node, region: t.region }, d];
        }
      if (leaf) return { type: "node", ...leaf };
      if (floor) {
        // Over the metro there is no canopy to point at: the footprint under the pointer is the region.
        const r = layout.regions.find((x) => contains(x.poly, floor));
        return r ? { type: "tuft", id: "", region: r.id } : null;
      }
    }
    const q = toPlan(pr, sx, sy);
    for (const t of layout.tufts) {
      if (!contains(t.poly, q)) continue;
      const radius = touch ? 22 : 14;
      let best: string | null = null;
      let bestD = radius;
      const blocks = carrierIndex().onTuft.get(t.id) ?? [];
      for (const on of [t, ...blocks]) {
        for (const lf of on.leaves) {
          const n = nodes.get(lf.node);
          if (n?.state === "fallen" || !grown(n)) continue;
          const s = toScreen(pr, lf.p[0], lf.y, lf.p[1]);
          const d = Math.hypot(s[0] - sx, s[1] - sy);
          if (d < bestD) [best, bestD] = [lf.node, d];
        }
      }
      if (best) return { type: "node", id: best, region: t.region };
      // No leaf under the pointer: a building, where the view ray meets it about halfway up, or the quarter itself.
      for (const b of blocks) if (contains(b.poly, planAt(pr, sx, sy, b.base + b.block.roofHeight / 2))) return { type: "building", id: b.id, tuft: t.id, region: t.region };
      return { type: "tuft", id: t.id, region: t.region };
    }
    for (const r of layout.regions) {
      if (contains(r.heart.poly, q)) return { type: "heart", region: r.id };
      if (contains(r.poly, q)) return { type: "tuft", id: "", region: r.id };
    }
    return null;
  }

  // ---------------------------------------------------------------- actions
  function selectHub(id: string) {
    selected = id;
    treeItem = null;
    opts.onSelect?.({ type: "hub", id });
    const h = opts.hubs?.find((x) => x.id === id);
    if (h) live.textContent = strings.hubSummary(h.label, h.regions.length);
    // A hub without a line of its own gets one while it is selected.
    if (metro?.bundled.includes(id)) rebuild();
    else buildRoutes();
    paintLeaves();
  }

  /** A fallen leaf lies under the canopy: selecting one takes the view below ground, so nothing selected is hidden. */
  function uncover(id: string | null) {
    const f = id ? floors?.floorOf.get(id) : undefined;
    if (f !== undefined && f !== level) setFloor(f);
    if (id && nodes.get(id)?.state === "fallen" && depthTarget <= 0.5) setDepth(1);
  }

  function select(id: string | null) {
    selected = id;
    treeItem = null;
    uncover(id);
    opts.onSelect?.(id ? { type: "node", id } : null);
    buildRoutes();
    if (id) {
      const n = nodes.get(id);
      const item = nodeItem(id);
      const r = layout?.regions.find((x) => x.id === item?.region);
      if (n && r) live.textContent = strings.nodeSummary(n.label ?? n.id, r.label);
      if (item) tree.reveal(item);
    }
    paintLeaves();
  }

  function setFocus(id: string | null) {
    if (id === focus) return;
    focus = id;
    opts.onFocusChange?.(id);
    relayout(true);
    setTarget(lensView());
    const r = id ? layout?.regions.find((x) => x.id === id) : null;
    live.textContent = r ? strings.regionSummary(r.label, r.count, r.tufts.length) : strings.overview;
  }

  /**
   * Where the view goes when the lens opens or closes. The lens shows its topic names at once: at the overview
   * zoom when its tables have room, else zoomed onto the region just as far as the last name needs (at most 1.6x;
   * beyond that the names keep waiting for the zoom, as everywhere else).
   */
  function lensView(): Partial<View> {
    const r = focus && layout ? layout.regions.find((x) => x.id === focus) : null;
    if (!r || !layout) {
      // Leaving the lens: back to the overview, at the tilt the view had before it opened.
      const tilt = tiltBeforeLens ?? target.tilt;
      tiltBeforeLens = null;
      return { zoom: 1, center: [0, 0], tilt };
    }
    // The camera moves in on the region and tilts as far as the guarantees allow, so its trunk and roots show
    // below it. Zoomed so the region and the ground under it fill the safe rectangle.
    const p = layout.params;
    tiltBeforeLens ??= target.tilt;
    const at = { ...target, tilt: p.maxTilt };
    const zoom = lensZoom(layout, r, at, screen);
    // On a small screen the heart can be too small for its list even then: the camera moves in on the heart instead,
    // until the title and the first three notes fit.
    const count = Math.min(3, listedNotes(r.id).length);
    if (count && r.heart.r > 0) {
      const z1 = projection({ ...at, zoom: 1, center: [0, 0] }, screen, p).z;
      const block = r.titleSize.height + 6 + count * LENS_LIST.line;
      const rx = Math.max(r.titleSize.width / 2 + 8, (block / (2 * Math.cos(p.maxTilt))) * 1.25);
      const forList = rx / (r.heart.r * z1);
      // Aimed a little below the heart, so the screen shows its crowns and the ground under them.
      if (forList > zoom) return viewOn(at, screen, p, r.heart.c[0], -(p.stand ?? p.trunk) * 0.3, r.heart.c[1], Math.min(LENS_ZOOM * 1.5, forList));
    }
    // Below ground the footprint itself is what the camera looks at.
    const h = metro && depthTarget > 0.5 ? -p.trunk : -(p.stand ?? p.trunk) * 0.35;
    return viewOn(at, { ...screen, dive: metro && depthTarget > 0.5 ? 1 : 0 }, p, r.c[0], h, r.c[1], zoom);
  }

  function announce(item: TreeItem) {
    if (!layout) return;
    if (item.type === "region") {
      const r = layout.regions.find((x) => x.id === item.id);
      if (r) live.textContent = strings.regionSummary(r.label, r.count, r.tufts.length);
    } else if (item.type === "hub") {
      const h = opts.hubs?.find((x) => x.id === item.id);
      if (h) live.textContent = strings.hubSummary(h.label, h.regions.length);
    }
  }

  function escape() {
    if (hover) {
      hover = null;
      opts.onHover?.(null, null);
      paintLeaves();
    } else if (selected) select(null);
    else if (treeItem) {
      treeItem = null;
      schedule();
    } else if (focus) setFocus(null);
  }

  function fly(id: string) {
    if (!layout) return;
    const f = floors?.floorOf.get(id);
    if (f !== undefined && f !== level) setFloor(f);
    // A node flies to what carries it: its building when it sits on one, else its tuft.
    const on = carrierOf(id);
    const b = on?.building ?? layout.buildings.find((x) => x.id === id) ?? null;
    const t = on?.tuft ?? layout.tufts.find((x) => x.id === id) ?? null;
    const at = b ? { c: b.block.c, r: b.block.r, h: b.base + b.block.roofHeight } : t ? { c: t.crown.c, r: t.crown.r, h: t.crown.height } : null;
    if (!at) return;
    const safe = safeRect(screen);
    const p = layout.params;
    // The tuft or the building fills a third of the safe rectangle.
    const zoom = Math.min(safe.w, safe.h) / 3 / (2 * at.r * fitZoom({ width: safe.w, height: safe.h }, target.tilt, p));
    setTarget(viewOn(target, screen, p, at.c[0], at.h, at.c[1], zoom));
  }

  function step(dx: number, dy: number) {
    if (!layout) return;
    const from = treeItem?.type === "region" ? treeItem.id : (focus ?? layout.regions[0]?.id);
    if (!from) return;
    const pr = currentProjection();
    const r0 = layout.regions.find((r) => r.id === from)!;
    const c0 = toScreen(pr, r0.heart.c[0], 0, r0.heart.c[1]);
    let best: string | null = null;
    let bestCos = 0.2;
    for (const id of (regionNeighbourMap ??= regionNeighbours(layout.regions)).get(from) ?? []) {
      const r = layout.regions.find((x) => x.id === id)!;
      const c = toScreen(pr, r.heart.c[0], 0, r.heart.c[1]);
      const vx = c[0] - c0[0];
      const vy = c[1] - c0[1];
      const cos = (vx * dx + vy * dy) / (Math.hypot(vx, vy) || 1);
      if (cos > bestCos) [best, bestCos] = [id, cos];
    }
    if (!best) return;
    treeItem = { type: "region", id: best };
    tree.reveal(treeItem);
    announce(treeItem);
    schedule();
  }
  let regionNeighbourMap: Map<string, string[]> | null = null;

  // ---------------------------------------------------------------- input
  const pointers = new Map<number, { x: number; y: number }>();
  let gesture: { kind: "turn" | "pan" | "pinch"; x: number; y: number; view: View; dist: number; moved: number; t: number; touch: boolean } | null = null;
  const local = (e: { clientX: number; clientY: number }) => {
    const r = root.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  canvas.addEventListener("pointerdown", (e) => {
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    const at = local(e);
    pointers.set(e.pointerId, at);
    const touch = e.pointerType === "touch";
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      gesture = { kind: "pinch", x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, view: target, dist: Math.hypot(a.x - b.x, a.y - b.y), moved: 99, t: performance.now(), touch };
    } else {
      gesture = { kind: e.button === 2 || e.shiftKey ? "pan" : "turn", x: at.x, y: at.y, view: target, dist: 0, moved: 0, t: performance.now(), touch };
    }
  });
  canvas.addEventListener("pointermove", (e) => {
    const at = local(e);
    if (!gesture) {
      hoverAt(at.x, at.y, e.pointerType === "touch");
      return;
    }
    pointers.set(e.pointerId, at);
    const p = params();
    if (gesture.kind === "pinch" && pointers.size >= 2) {
      const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      let v = zoomAt(gesture.view, screen, p, d / Math.max(1, gesture.dist), gesture.x, gesture.y);
      const z = projection(v, screen, p).z;
      v = clampView({ ...v, center: [v.center[0] + (mx - gesture.x) / z, v.center[1] - (my - gesture.y) / z] }, p);
      setTarget(v, false);
      return;
    }
    const dx = at.x - gesture.x;
    const dy = at.y - gesture.y;
    gesture.moved = Math.max(gesture.moved, Math.hypot(dx, dy));
    if (gesture.moved < 3) return;
    if (gesture.kind === "pan") {
      const z = projection(gesture.view, screen, p).z;
      setTarget({ center: [gesture.view.center[0] + dx / z, gesture.view.center[1] - dy / z] }, false);
    } else setTarget({ azimuth: gesture.view.azimuth - dx * 0.006, tilt: gesture.view.tilt - dy * 0.005 }, false);
  });
  const end = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    const g = gesture;
    if (pointers.size === 0) gesture = null;
    if (g && g.kind !== "pinch" && g.moved < 4 && e.type === "pointerup") click(local(e).x, local(e).y, g.touch);
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("pointerleave", () => {
    if (!gesture && hover) {
      hover = null;
      opts.onHover?.(null, null);
      paintLeaves();
    }
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const at = local(e);
      setTarget(zoomAt(target, screen, params(), Math.exp(-e.deltaY * 0.0015), at.x, at.y));
    },
    { passive: false },
  );
  canvas.addEventListener("dblclick", (e) => {
    const at = local(e);
    const hit = pick(at.x, at.y, false);
    if (hit?.type === "node" || hit?.type === "building") fly(hit.id);
    else if (hit?.type === "tuft" && hit.id) fly(hit.id);
  });

  function hoverAt(x: number, y: number, touch: boolean) {
    const hit = pick(x, y, touch);
    const next: CanopyHit | null =
      hit?.type === "node" || hit?.type === "hub"
        ? { type: hit.type, id: hit.id }
        : hit?.type === "building"
          ? { type: "building", id: hit.id, region: hit.region, quarter: hit.tuft }
          : hit?.type === "heart"
            ? { type: "region", id: hit.region }
            : null;
    const f = hit ? null : floorAt(x, y);
    if (f !== hoverFloor) {
      hoverFloor = f;
      canvas.style.cursor = f === null ? "" : "pointer";
      schedule();
    }
    if (next?.id === hover?.id && next?.type === hover?.type) return;
    hover = next;
    canvas.style.cursor = next ? "pointer" : "";
    opts.onHover?.(next, next ? { x, y } : null);
    paintLeaves();
  }

  function click(x: number, y: number, touch: boolean) {
    const hit = pick(x, y, touch);
    if (!hit) {
      const f = floorAt(x, y);
      if (f !== null) {
        setFloor(f);
        return;
      }
      select(null);
      return;
    }
    if (hit.type === "hub") {
      if (hit.id === selected) select(null);
      else selectHub(hit.id);
    } else if (hit.type === "node") select(hit.id === selected ? null : hit.id);
    else if (hit.type === "heart" && hit.region === focus) setFocus(null);
    else setFocus(hit.region);
  }

  canvas.addEventListener("keydown", (e) => {
    const p = params();
    let handled = true;
    switch (e.key) {
      case "+":
      case "=":
        setTarget(zoomAt(target, screen, p, 1.25, screen.width / 2, screen.height / 2));
        break;
      case "-":
      case "_":
        setTarget(zoomAt(target, screen, p, 0.8, screen.width / 2, screen.height / 2));
        break;
      case "q":
        setTarget({ azimuth: target.azimuth + Math.PI / 12 });
        break;
      case "e":
        setTarget({ azimuth: target.azimuth - Math.PI / 12 });
        break;
      case "r":
        setTarget({ tilt: target.tilt + Math.PI / 30 });
        break;
      case "f":
        setTarget({ tilt: target.tilt - Math.PI / 30 });
        break;
      case "0":
        resetView();
        break;
      case "ArrowLeft":
        step(-1, 0);
        break;
      case "ArrowRight":
        step(1, 0);
        break;
      case "ArrowUp":
        step(0, -1);
        break;
      case "ArrowDown":
        step(0, 1);
        break;
      case "Enter":
      case " ":
        if (treeItem?.type === "region") setFocus(treeItem.id);
        else if (hover?.type === "node") select(hover.id);
        break;
      case "d":
        setDepth(depthTarget > 0.5 ? 0 : 1);
        break;
      case "PageUp":
        if (!floors) handled = false;
        else if (depthTarget > 0.5) setDepth(0);
        else setFloor(level + 1);
        break;
      case "PageDown":
        if (!floors) handled = false;
        else if (level > 0 && depthTarget <= 0.5) setFloor(level - 1);
        else if (opts.hubs?.length) setDepth(1);
        break;
      case "Escape":
        escape();
        break;
      default:
        handled = false;
    }
    if (handled) e.preventDefault();
  });

  canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => build());

  // ---------------------------------------------------------------- size
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  /** The first layout; a lens open from the start gets its camera at once (a given view keeps its turn and tilt to return to). */
  function firstLayout() {
    relayout();
    if (focus) setTarget(lensView(), false);
  }
  const resize = () => {
    const r = root.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    if (w === screen.width && h === screen.height) return;
    const first = !layout;
    screen.width = w;
    screen.height = h;
    renderer.setSize(w, h, false);
    if (first) firstLayout();
    else {
      schedule();
      // Titles are sized for the viewport; recompute once the size has settled.
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(relayout, 150);
    }
  };
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
  ro?.observe(root);
  resize();
  if (!layout) firstLayout();
  document.fonts?.ready.then(() => {
    if (disposed || opts.measure) return;
    measure = canvasMeasure(theme);
    relayout();
  });

  function resetView() {
    setTarget({ ...DEFAULT_VIEW, ...initial.view });
  }

  return {
    update(next) {
      const prev = opts;
      opts = { ...opts, ...next };
      let needLayout = false;
      let needBuild = false;
      let animate = false;
      let focusMoved = false;
      if (next.theme && JSON.stringify(next.theme) !== JSON.stringify(prev.theme)) {
        theme = resolveTheme(opts.theme);
        lightUp();
        renderer.setClearColor(theme.paper);
        root.style.background = theme.paper;
        if (!opts.measure) measure = canvasMeasure(theme);
        needLayout = true;
      }
      if (next.strings && !shallowEqual(next.strings, prev.strings)) {
        strings = { ...DEFAULT_STRINGS, ...opts.strings };
        needLayout = true;
      }
      if (next.measure && next.measure !== prev.measure) {
        measure = next.measure;
        needLayout = true;
      }
      // Nodes that only changed colour or rim keep the layout: the leaves are painted again where they are.
      const repaint = Boolean(next.nodes && next.nodes !== prev.nodes && (!next.regions || next.regions === prev.regions) && samePlaces(prev.nodes, next.nodes));
      if ((next.regions && next.regions !== prev.regions) || (next.nodes && next.nodes !== prev.nodes && !repaint) || (next.params && JSON.stringify(next.params) !== JSON.stringify(prev.params)))
        needLayout = true;
      // Floors are compared by content, like params: a new array with the same floors per render changes nothing.
      const floorsChanged = "floors" in next && JSON.stringify(next.floors ?? null) !== JSON.stringify(prev.floors ?? null);
      if (floorsChanged) needLayout = true;
      else opts.floors = prev.floors;
      if (!("floor" in next)) opts.floor = prev.floor;
      if (("underground" in next && next.underground !== prev.underground) || ("metroLines" in next && next.metroLines !== prev.metroLines)) {
        metroMade = [];
        needLayout = true;
      }
      if (next.links && next.links !== prev.links) {
        neighbours = linkNeighbours(opts.links ?? []);
        needBuild = true;
      }
      if ("hubs" in next && next.hubs !== prev.hubs) needLayout = true;
      if ("time" in next && (next.time ?? null) !== time) {
        time = next.time ?? null;
        if (selected && nodes.has(selected) && !grown(nodes.get(selected))) select(null);
        else buildRoutes();
        paintVeils();
        paintLeaves();
      }
      if ("depth" in next && next.depth !== undefined && clamp01(next.depth) !== depthTarget) {
        // A controlled dial (a slider) moves the view directly; only the `d` key animates.
        const under = depthTarget > 0.5;
        depthTarget = depth = clamp01(next.depth);
        applyDepth();
        if (floors && under !== depthTarget > 0.5) buildTags();
      }
      const inset = opts.inset ?? { top: 0, right: 0, bottom: 0, left: 0 };
      if ("inset" in next && JSON.stringify(inset) !== JSON.stringify(screen.inset)) {
        screen.inset = inset;
        needLayout = true;
      }
      if ("focus" in next && (next.focus ?? null) !== focus) {
        focus = next.focus ?? null;
        needLayout = true;
        animate = true;
        focusMoved = true;
      }
      // Compared by content: a new Set or Map with the same hits per render must not relayout or reset the view.
      const highlightChanged = "highlight" in next && !sameHighlight(next.highlight ?? null, prev.highlight ?? null);
      if (highlightChanged) {
        needLayout = true;
        animate = true;
      }
      if (needLayout) {
        regionNeighbourMap = null;
        relayout(animate);
      } else if (repaint) {
        // New links in the same call: their routes are drawn before the leaves are painted.
        if (needBuild) buildRoutes();
        recolour(prev.nodes);
        if (needBuild && metro) rebuild();
      } else if (needBuild) {
        if (metro) rebuild();
        else buildRoutes();
        paintLeaves();
      }
      if (floors && "floor" in next && next.floor != null && floorIndex(next.floor) !== level) setFloor(floorIndex(next.floor), false);
      if (highlightChanged) paintVeils();
      if (focusMoved) setTarget(lensView());
      if ("selected" in next && (next.selected ?? null) !== selected) {
        selected = next.selected ?? null;
        uncover(selected);
        if (selected && metro?.bundled.includes(selected)) rebuild();
        else buildRoutes();
        paintLeaves();
      }
      if (next.view && !sameView(next.view, target)) setTarget(next.view);
      // A new search shows every hit: back to the whole grove.
      if (highlightChanged && next.highlight) setTarget({ zoom: 1, center: [0, 0] });
      if ("showOutline" in next) tree.setVisible(Boolean(opts.showOutline), outlineStyle());
      schedule();
    },
    get layout() {
      return layout;
    },
    get frame() {
      if (morph && shown) return shown;
      if (!layout) return null;
      // Outside a morph the frame is that of the layout: made once per layout, not on every read.
      if (restFrame?.layout !== layout) restFrame = { layout, frame: frameOf(layout) };
      return restFrame.frame;
    },
    get floor() {
      return floors ? (opts.floors?.[level]?.id ?? null) : null;
    },
    get floors() {
      return floors;
    },
    get metro() {
      return metro;
    },
    get rhizome() {
      return layout ? runners() : null;
    },
    get view() {
      return target;
    },
    setView: (v, animate = true) => setTarget(v, animate),
    flyTo(id) {
      // The lens opens on the node's top-level region. (`nodeRegion` names the topic or building the node is drawn on.)
      const region = carrierOf(id)?.tuft.region;
      if (region && region !== focus) setFocus(region);
      fly(id);
      if (nodes.has(id)) select(id);
    },
    resetView,
    // Mid-morph the frame on screen is checked: the guarantees hold on every frame, not just at rest.
    checkGuarantees: () => (!layout ? [] : morph && shown ? checkFrame(shown, layout) : checkGuarantees(layout)),
    screenOf(id) {
      if (!layout) return null;
      const pr = currentProjection();
      const lf = carrierOf(id)?.leaf;
      if (lf) {
        const at = leafAt(lf);
        return xy(toScreen(pr, at[0], at[1], at[2]));
      }
      const b = layout.buildings.find((x) => x.id === id);
      if (b) return xy(toScreen(pr, b.block.c[0], b.base + b.block.roofHeight, b.block.c[1]));
      const r = layout.regions.find((x) => x.id === id);
      if (r) return xy(toScreen(pr, r.heart.c[0], 0, r.heart.c[1]));
      const hub = under?.hubs.find((x) => x.id === id);
      if (hub) return xy(toScreen(pr, hub.at[0], hub.at[1], hub.at[2]));
      const tf = layout.tufts.find((x) => x.id === id);
      return tf ? xy(toScreen(pr, tf.crown.c[0], tf.crown.height, tf.crown.c[1])) : null;
    },
    dispose() {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      endMorph();
      if (resizeTimer) clearTimeout(resizeTimer);
      ro?.disconnect();
      if (world) disposeObject(world);
      for (const v of veils) disposeObject(v.group);
      renderer.dispose();
      root.remove();
    },
  };
}

function shallowEqual(a: object, b: object | undefined): boolean {
  if (!b) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}

function sameHighlight(a: Highlight, b: Highlight): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size || a instanceof Map !== b instanceof Map) return false;
  if (a instanceof Map) return [...a].every(([k, v]) => (b as Map<string, number>).get(k) === v && b.has(k));
  for (const k of a) if (!b.has(k)) return false;
  return true;
}

const xy = (s: Vec2) => ({ x: s[0], y: s[1] });
const ccw = (P: Vec2[]): Vec2[] => (polyArea(P) < 0 ? [...P].reverse() : P);

function sameView(a: Partial<View>, b: View): boolean {
  return (
    (a.azimuth === undefined || a.azimuth === b.azimuth) &&
    (a.tilt === undefined || a.tilt === b.tilt) &&
    (a.zoom === undefined || a.zoom === b.zoom) &&
    (a.center === undefined || (a.center[0] === b.center[0] && a.center[1] === b.center[1]))
  );
}

function linkNeighbours(links: LinkInput[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const l of links) {
    (out.get(l.source) ?? out.set(l.source, []).get(l.source)!).push(l.target);
    (out.get(l.target) ?? out.set(l.target, []).get(l.target)!).push(l.source);
  }
  return out;
}

type Rect = [number, number, number, number];
const rectAt = (x: number, y: number, w: number, h: number): Rect => [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
const overlaps = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
