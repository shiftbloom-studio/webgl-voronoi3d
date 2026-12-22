// SPDX-License-Identifier: MIT
//
// Regions and nodes in, canopy out: cells, hearts, tufts, crowns, leaf positions and label sizes.
// Deterministic: the same input gives the same layout; ties are broken by id.

import { DEG, fitZoom, guaranteeHolds, labelDisc } from "./camera.js";
import { BUILDING_FORMS, type BlockSlot, facetHeight, fitBlock, formFor } from "./block.js";
import { CITY_RING, blockOn } from "./city.js";
import { crown, crownHeight, fitPitch } from "./crown.js";
import { type Polygon, type Treemap, type Vec2, incircle, insetPoly, polyArea, reach, regularPolygon, solveTreemap, spiralSites } from "./geometry.js";
import type { BuildingLayout, CanopyLayout, LayoutOptions, LeafLayout, Measure, NodeInput, Params, RegionInput, RegionLayout, TuftLayout, Viewport } from "./types.js";

export const DEFAULT_PARAMS: Params = {
  bedRadius: 100,
  maxTilt: 52 * DEG,
  slope: 24 * DEG,
  gapRegion: 3.2,
  gapTuft: 1,
  trunk: 34,
  floorHeight: 30,
  skirt: 2.6,
  focusZoom: 3.6,
  focusShare: 0.46,
  minRing: 0.25,
  maxRing: 0.86,
  leafAspect: 1.45,
  leafFill: 0.9,
  gapBlock: 0.5,
  blockHeight: 6,
  buildingZoom: 6,
  plazaShare: 0.45,
};

/** Full parameters; throws when slope + maxTilt would let one crown cover another. */
export function resolveParams(p?: Partial<Params>): Params {
  const r = { ...DEFAULT_PARAMS, ...p };
  if (!guaranteeHolds(r.slope, r.maxTilt)) {
    throw new RangeError(`webgl-voronoi3d: slope (${(r.slope / DEG).toFixed(1)}°) + maxTilt (${(r.maxTilt / DEG).toFixed(1)}°) must stay below 90°, or cells could hide each other.`);
  }
  return r;
}

const FOCUS_SHARE_MAX = 0.72;
/**
 * The reading list in the lens: at most `max` notes under the focused region's title, `line` px apart. The heart
 * is sized for lines of `width` px; the renderer gives each line the width the heart has where the line is drawn.
 */
export const LENS_LIST = { max: 8, line: 17, width: 220 } as const;
/** A focused region with this many notes or more takes the full lens share; fewer take less, down to half of it. */
const LENS_FULL = 80;
/**
 * A region in the lens has opened when it holds this many times the area it has in the overview (a fifth wider),
 * and is then taken as it is. One that does not get there asks for LENS_GROWTH times that area, or for the largest
 * share a lens takes when that is less, and the smallest other regions fold until it has all but 6 % of it.
 */
const LENS_OPEN = 1.45;
const LENS_GROWTH = 1.6;

/**
 * A long title on a region that holds little is cut short in the overview: a title's room grows with the square
 * of its length, and a region that was little more than a long name got one of the largest cells. A title of
 * more than TITLE_WHOLE characters keeps as many as fit the room its region's share of the content gives it
 * TITLE_ROOM times over, at least TITLE_KEEP, and ends in an ellipsis. Never fewer than three are cut. The
 * region in the lens has its whole title. Titles are cut only in a crowded grove: one whose overview with whole
 * titles would fold regions. A grove with room keeps every title whole, in the overview and in the lens.
 */
const TITLE_WHOLE = 12;
const TITLE_KEEP = 9;
const TITLE_ROOM = 2;

/** Room on a quarter: a node on a building takes this much of the room a node on the quarter's ring takes, and every building this much on top. */
const CITY_NODE = 1.7;
const CITY_PLOT = 3;

/**
 * A name on one line or on two, whichever needs the smaller disc at the steepest view. Names share a table
 * with buildings on the city level, and a long name on one line would take the table for itself.
 */
export function wrapName(text: string, role: "topic" | "building", measure: Measure, maxTilt: number): { lines: string[]; size: { width: number; height: number } } {
  const one = measure(text, role);
  const disc = (s: { width: number; height: number }) => Math.hypot(s.width / 2, s.height / (2 * Math.cos(maxTilt)));
  let best = { lines: [text], size: one };
  let need = disc(one) * 0.88;
  for (let i = text.indexOf(" "); i > 0; i = text.indexOf(" ", i + 1)) {
    const a = text.slice(0, i).trim();
    const b = text.slice(i + 1).trim();
    if (!a || !b) continue;
    const ma = measure(a, role);
    const mb = measure(b, role);
    const size = { width: Math.max(ma.width, mb.width), height: ma.height + mb.height };
    // Two lines only when that saves at least an eighth of the radius.
    if (disc(size) < need) [best, need] = [{ lines: [a, b], size }, disc(size)];
  }
  return best;
}

/** Outside the lens, the name of a quarter with buildings is sized for this much more zoom than a topic name. */
const PLAZA_ZOOM = 1.25;

/** How far the lens camera moves in on a region at least (x overview): until the region and the ground under it fill the safe rectangle. */
export function lensFit(p: Pick<Params, "bedRadius" | "trunk">, poly: Polygon, c: Vec2): number {
  const extent = Math.max(...poly.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1])));
  return (p.bedRadius * 0.95) / (extent + p.trunk * 0.35);
}
/** The lens camera never moves in further than this on its own. */
export const LENS_ZOOM = 2.4;
/**
 * How far past `lensFit` the lens camera goes so that the last topic name shows: a little on a region of plain
 * topics, more on one whose quarters carry buildings, where every bit of zoom leaves the buildings more table.
 */
export const LENS_REACH = { topics: 1.12, city: 1.3 } as const;

const byId = (a: { id: string }, b: { id: string }) => Number(a.id > b.id) - Number(a.id < b.id);

interface Top {
  input: RegionInput;
  children: RegionInput[];
  members: string[] | null;
}

/** Regions resolved to three levels (district, quarter, building), and every node mapped to the one it is drawn on. */
function prepare(regions: RegionInput[], nodes: NodeInput[]) {
  const ids = new Map(regions.map((r) => [r.id, r]));
  // Level 3 is a building on its quarter; deeper levels fold into that building. Unknown parents make a region top-level.
  const levelOf = (r: RegionInput): RegionInput[] => {
    const chain = [r];
    let cur = r;
    const seen = new Set([r.id]);
    while (cur.parent && ids.has(cur.parent) && !seen.has(cur.parent)) {
      cur = ids.get(cur.parent)!;
      seen.add(cur.id);
      chain.unshift(cur);
    }
    return chain;
  };
  const top: Top[] = [];
  const topIndex = new Map<string, Top>();
  const drawnIn = new Map<string, string>();
  /** Quarter id -> its buildings. */
  const buildingsOf = new Map<string, RegionInput[]>();
  for (const r of [...regions].sort(byId)) {
    const chain = levelOf(r);
    if (chain.length === 1) {
      const t: Top = { input: r, children: [], members: null };
      top.push(t);
      topIndex.set(r.id, t);
    }
  }
  for (const r of [...regions].sort(byId)) {
    const chain = levelOf(r);
    if (chain.length === 2) topIndex.get(chain[0]!.id)!.children.push(r);
    if (chain.length === 3) {
      const list = buildingsOf.get(chain[1]!.id);
      if (list) list.push(r);
      else buildingsOf.set(chain[1]!.id, [r]);
    }
    drawnIn.set(r.id, (chain[2] ?? chain[1] ?? chain[0]!).id);
  }
  const nodesOf = new Map<string, NodeInput[]>();
  const nodeRegion: Record<string, string> = {};
  for (const n of [...nodes].sort(byId)) {
    const region = drawnIn.get(n.region);
    if (!region) continue;
    nodeRegion[n.id] = region;
    const list = nodesOf.get(region);
    if (list) list.push(n);
    else nodesOf.set(region, [n]);
  }
  return { top, nodesOf, nodeRegion, buildingsOf };
}

/** Folds the smallest top-level regions into one group region whose children are the folded regions. */
function group(
  top: Top[],
  nodesOf: Map<string, NodeInput[]>,
  nodeRegion: Record<string, string>,
  buildingsOf: Map<string, RegionInput[]>,
  count: (t: Top) => number,
  more: (n: number) => string,
  keep: string | null,
): Top[] {
  const existing = top.find((t) => t.members);
  // The region in the lens stays itself as long as anything else can be folded.
  const loose = top.filter((t) => !t.members && (t.input.id !== keep || top.length <= 2));
  // Pinned regions are folded last, only when nothing else is left.
  const candidates = (loose.some((t) => !t.input.pin) ? loose.filter((t) => !t.input.pin) : loose).sort((a, b) => count(a) - count(b) || byId(a.input, b.input));
  const take = candidates.slice(0, existing ? 1 : 2);
  if (!take.length) return top;
  const g: Top = existing ?? { input: { id: "group:more", label: "", parent: null }, children: [], members: [] };
  for (const t of take) {
    g.members!.push(t.input.id);
    g.children.push({ id: t.input.id, parent: g.input.id, label: t.input.label });
    // Everything inside a folded region is drawn in its one tuft, its buildings included.
    const inside = t.children.flatMap((c) => [c, ...(buildingsOf.get(c.id) ?? [])]);
    const all = [...(nodesOf.get(t.input.id) ?? []), ...inside.flatMap((c) => nodesOf.get(c.id) ?? [])];
    if (inside.length > t.children.length) all.sort(byId);
    for (const c of inside) nodesOf.delete(c.id);
    for (const c of t.children) buildingsOf.delete(c.id);
    nodesOf.set(t.input.id, all);
    for (const n of all) nodeRegion[n.id] = t.input.id;
  }
  g.input = { ...g.input, label: more(g.members!.length) };
  return [...top.filter((t) => !take.includes(t) && t !== g), g];
}

/**
 * Whether titles are cut in a grove: only when its overview with whole titles would fold regions, or could not
 * give every heart its title. Kept per `nodes` array for the last few groves asked about, since a lens asks again.
 */
const crowdedCache = new WeakMap<NodeInput[], { key: unknown[]; crowded: boolean }[]>();

export function layoutCanopy(input: { regions: RegionInput[]; nodes: NodeInput[] }, viewport: Viewport, measure: Measure, options: LayoutOptions = {}): CanopyLayout {
  // A grove whose titles are all short has nothing to cut.
  const long = input.regions.some((r) => !r.parent && [...r.label].length > TITLE_WHOLE);
  if (!long) return layoutWith(input, viewport, measure, options, false).layout;
  const plain = !options.focus && !options.previous && !options.areaBoost;
  const key = [input.regions, viewport.width, viewport.height, viewport.inset?.top, viewport.inset?.right, viewport.inset?.bottom, viewport.inset?.left, measure, options.params, options.more, options.rest];
  const known = crowdedCache.get(input.nodes)?.find((e) => e.key.every((x, i) => x === key[i]));
  let crowded = known?.crowded;
  if (crowded === undefined) {
    // The overview with whole titles, laid out cold: when it is the one asked for and has room, it is the answer.
    const whole = layoutWith(input, viewport, measure, { params: options.params, more: options.more, rest: options.rest }, false);
    crowded = whole.crowded;
    const list = crowdedCache.get(input.nodes) ?? [];
    list.unshift({ key, crowded });
    list.length = Math.min(list.length, 4);
    crowdedCache.set(input.nodes, list);
    if (plain && !crowded) return whole.layout;
  }
  return layoutWith(input, viewport, measure, options, crowded).layout;
}

function layoutWith(input: { regions: RegionInput[]; nodes: NodeInput[] }, viewport: Viewport, measure: Measure, options: LayoutOptions, cut: boolean): { layout: CanopyLayout; crowded: boolean } {
  const p = resolveParams(options.params);
  const more = options.more ?? ((n: number) => `${n} more`);
  const rest = options.rest ?? "other";
  const bed = regularPolygon(72, p.bedRadius);
  const bedArea = Math.abs(polyArea(bed));
  const { top: prepared, nodesOf, nodeRegion, buildingsOf } = prepare(input.regions, input.nodes);
  /** Nodes on the buildings of a quarter. */
  const onBuildings = (id: string, from: Map<string, NodeInput[]> = nodesOf) => (buildingsOf.get(id) ?? []).reduce((s, b) => s + (from.get(b.id)?.length ?? 0), 0);
  const count = (t: Top) => t.children.reduce((s, c) => s + (nodesOf.get(c.id)?.length ?? 0) + onBuildings(c.id), 0) + (nodesOf.get(t.input.id)?.length ?? 0);
  const share = (t: Top) => t.input.weight ?? count(t);

  /** The room a title of this text asks for on the bed: what `solveTop` takes as the region's floor. */
  const titleRoom = (text: string, caption: string | undefined) => {
    const a = measure(text, "title");
    const b = caption ? measure(caption, "caption") : { width: 0, height: 0 };
    const size = { width: Math.max(a.width, b.width), height: a.height + b.height };
    const disc = labelDisc(size.width, size.height, viewport, 1, p) * 1.06;
    return { size, disc, floor: Math.PI * disc * disc * 3.4 };
  };
  // What every region holds, counted once: regions that fold later keep what they hold.
  const allShares = prepared.reduce((s, t) => s + share(t), 0);
  const titles = new Map<string, string>();
  /** The title a region is drawn with: its label, or the start of it when the label is long and the region holds little. */
  const titleOf = (t: Top): string => {
    const label = t.input.label;
    const letters = [...label];
    if (!cut || t.members || t.input.id === options.focus || letters.length <= TITLE_WHOLE) return label;
    let text = titles.get(t.input.id);
    if (text === undefined) {
      const earned = allShares > 0 ? (TITLE_ROOM * bedArea * share(t)) / allShares : 0;
      text = label;
      if (titleRoom(label, t.input.caption).floor > earned) {
        for (let n = letters.length - 3; n >= TITLE_KEEP; n--) {
          text = `${letters.slice(0, n).join("").trimEnd()}…`;
          if (titleRoom(text, t.input.caption).floor <= earned) break;
        }
      }
      titles.set(t.input.id, text);
    }
    return text;
  };
  const titleSize = (t: Top) => titleRoom(titleOf(t), t.input.caption).size;

  const previousSites = options.previous?.sites ?? {};
  /** Set while a set of regions is tried once more from fresh places, see the loop below. */
  let fresh = false;
  const solveTop = (top: Top[], fit: number, focusShare: number, folding = false) => {
    const sizes = top.map(titleSize);
    const discs = sizes.map((s) => labelDisc(s.width, s.height, viewport, 1, p) * 1.06);
    const floors = discs.map((d) => Math.PI * d * d * 3.4);
    if (top.length > 1 && floors.reduce((s, f) => s + f, 0) > bedArea * 0.8) return null;
    const total = top.reduce((s, t) => s + share(t), 0);
    const free = Math.max(0.15 * bedArea, bedArea - floors.reduce((s, f) => s + f, 0));
    const boost = top.map((t) => options.areaBoost?.get(t.input.id) ?? 1);
    const boostedTotal = top.reduce((s, t, i) => s + share(t) * boost[i]!, 0);
    let targets = top.map((t, i) => floors[i]! + (free * share(t) * boost[i]!) / Math.max(boostedTotal || total, 1));
    // The lens: a focused region takes a large share of the bed, the others keep at least their floor.
    const fi = top.findIndex((t) => t.input.id === options.focus);
    if (fi >= 0) {
      const want = Math.max(targets[fi]!, focusShare * bedArea);
      const others = top.reduce((s, t, i) => s + (i === fi ? 0 : share(t) * boost[i]!), 0);
      const left = Math.max(0, bedArea - want - floors.reduce((s, f, i) => s + (i === fi ? 0 : f), 0));
      // While regions fold to make room for the lens: as long as the lens and the floors of the others are more
      // than the bed, the next fold is tried at once.
      if (folding && !left) return null;
      targets = top.map((t, i) => (i === fi ? want : floors[i]! + (left * share(t) * boost[i]!) / Math.max(others, 1)));
    }

    // Start sites: previous places first, new regions on the free spiral slot farthest from them.
    const order = top.map((_, i) => i).sort((a, b) => Number(Boolean(top[b]!.input.pin)) - Number(Boolean(top[a]!.input.pin)) || targets[b]! - targets[a]! || byId(top[a]!.input, top[b]!.input));
    const spiral = spiralSites(bed, Math.max(top.length * 2, 1), 0.6);
    const sites: Vec2[] = new Array(top.length);
    const taken: Vec2[] = [];
    for (const i of order) {
      const prev = fresh ? undefined : previousSites[top[i]!.input.id];
      if (top[i]!.input.pin) sites[i] = [0, 0];
      // Two regions on one spot would never come apart, so the second counts as new; so does one whose place is no pair of numbers.
      else if (prev && Number.isFinite(prev[0]) && Number.isFinite(prev[1]) && Math.hypot(prev[0], prev[1]) < p.bedRadius * 0.98 && taken.every((t) => Math.hypot(t[0] - prev[0], t[1] - prev[1]) > p.bedRadius * 0.001))
        sites[i] = [prev[0], prev[1]];
      else continue;
      taken.push(sites[i]!);
    }
    const hasPrevious = taken.length > 0;
    let spiralNext = 0;
    for (const i of order) {
      if (sites[i]) continue;
      if (!hasPrevious) {
        sites[i] = spiral[spiralNext++]!;
      } else {
        let best = spiral[0]!;
        let bestD = -1;
        for (const s of spiral) {
          const d = Math.min(...taken.map((t) => Math.hypot(t[0] - s[0], t[1] - s[1])));
          if (d > bestD) [best, bestD] = [s, d];
        }
        sites[i] = best;
      }
      taken.push(sites[i]!);
    }

    let solved: Treemap | null = null;
    for (let round = 0; round < 6; round++) {
      solved = solveTreemap(
        bed,
        top.map((t, i) => ({ target: targets[i]!, site: solved ? solved.sites[i]! : sites[i]!, pin: Boolean(t.input.pin) })),
      );
      // A region must hold its title disc with room to spare; if not, it gets more area.
      let tight = false;
      solved.cells.forEach((cell, i) => {
        const inner = insetPoly(cell, p.gapRegion / 2);
        const have = inner.length ? incircle(inner).r : 0;
        const need = discs[i]! * fit;
        if (have < need) {
          // At least x 1.18; a cell far short (a thin sliver next to a much larger region) grows with its deficit,
          // so six rounds are enough to make room instead of folding a region that would fit.
          targets[i]! *= have > 0 ? Math.min(3, Math.max(1.18, (need / have) ** 2 * 1.06)) : 3;
          tight = true;
        }
      });
      if (!tight) return { solved, sizes, discs };
    }
    return top.length <= 1 ? { solved: solved!, sizes, discs } : null;
  };

  // Fewest groups first: a roomy fit, then a tighter one, then fold the smallest regions together (3.8).
  // A set of regions is accepted only when every heart holds its title.
  let top = prepared;
  let built: ReturnType<typeof buildRegions> = null;
  // The lens grows a region from the size it has without it: the one on screen when the lens opens from an
  // overview, else the one this set of regions gives it. `plain` is the first layout found that did not get there.
  const shown = options.previous && "regions" in options.previous && !options.previous.focus ? options.previous.regions.find((r) => r.id === options.focus) : undefined;
  let from = shown ? Math.abs(polyArea(shown.cell)) : 0;
  let plain: { built: NonNullable<ReturnType<typeof buildRegions>>; top: Top[]; nodeRegion: Record<string, string> } | null = null;
  for (;;) {
    // In the lens a smaller lens is better than more folding: the focus shrinks before anything is grouped.
    // It does not shrink to nothing: a region that is clicked opens (LENS_OPEN). When the other titles leave no
    // room for that, the smallest regions fold into the group while the lens is open, and come back when it closes.
    // Last resort, with one other region left: the region keeps its overview size and its topic names wait for
    // the zoom, as everywhere else.
    // The lens grows with what the region holds: a handful of notes does not need half the bed.
    const lensTop = top.find((t) => t.input.id === options.focus);
    const content = lensTop ? Math.min(1, Math.max(0.5, Math.sqrt(count(lensTop) / LENS_FULL))) : 1;
    const shares = lensTop ? [1, 0.75, 0.5, -1].map((f) => f * p.focusShare * content) : [-1];
    // One set of regions is solved once per share: the search below can ask for the same one again.
    const solved = new Map<number, ReturnType<typeof buildRegions>>();
    const attempt = (share: number) => {
      if (solved.has(share)) return solved.get(share)!;
      solved.set(share, null);
      for (const fit of [1.9, 1.45]) {
        const result = solveTop(top, fit, Math.max(0, share), Boolean(plain));
        const b = result && buildRegions(top, result, false, share >= 0);
        if (b) {
          solved.set(share, b);
          return b;
        }
      }
      return null;
    };
    const areaOf = (b: NonNullable<ReturnType<typeof buildRegions>>) => Math.abs(polyArea(b.regions.find((r) => r.id === options.focus)!.cell));
    // The share of the bed an open lens asks for at least, once the size without the lens is known.
    const least = () => Math.min(LENS_GROWTH * from, Math.max(from, FOCUS_SHARE_MAX * bedArea)) / bedArea;
    const judged = Boolean(lensTop) && top.length > 1;
    // The shares as they are until something can be drawn; from then on only shares large enough to open the region.
    const ladder = [...(plain ? [] : shares.map((s) => [s, false] as const)), ...(judged ? shares.filter((s) => s > 0).map((s) => [s, true] as const) : [])];
    const tried = new Set<number>();
    for (const [share, raise] of ladder) {
      // A share that was drawn and did not open the region: the smaller ones below it will not either.
      if (raise ? !from : plain) continue;
      const ask = raise ? Math.max(share, least()) : share;
      if (tried.has(ask)) continue;
      tried.add(ask);
      built = attempt(ask);
      if (!built) continue;
      // The lens promises every topic name at once. Names still short: a larger share, up to 72 % of the bed.
      // Radii grow with the root of the share, so a region further off than that keeps its label zooms.
      let s = ask;
      for (;;) {
        const worst = Math.max(1, ...built.tufts.filter((tf) => tf.region === options.focus && tf.label).map((tf) => tf.labelZoom));
        if (s <= 0 || worst <= 1 + 1e-9 || s >= FOCUS_SHARE_MAX || worst * worst * s > FOCUS_SHARE_MAX) break;
        s = Math.min(FOCUS_SHARE_MAX, s * Math.max(1.1, worst * worst * 1.08));
        const wider = attempt(s);
        if (!wider) break;
        built = wider;
      }
      if (judged) {
        // A set of regions that can only be drawn with the lens has no size to grow from, and is taken as it is.
        const without = from ? null : ask < 0 ? built : attempt(-1);
        if (without) from = areaOf(without);
        if (from && areaOf(built) < Math.min(LENS_OPEN * from, 0.94 * least() * bedArea)) {
          plain ??= { built, top, nodeRegion: { ...nodeRegion } };
          built = null;
          continue;
        }
      }
      break;
    }
    if (!built && !lensTop && top.length > 1 && top.some((t) => previousSites[t.input.id])) {
      // An overview that does not fit from the places the regions had (those a lens left them in) is tried from
      // fresh places before anything folds: laid out cold, the same regions may all have their room.
      fresh = true;
      solved.clear();
      built = attempt(-1);
      fresh = false;
    }
    if (!built && plain && top.length <= 2) {
      // Nothing is left to fold but the region itself: the grove is drawn as it was first found.
      ({ built, top } = plain);
      Object.assign(nodeRegion, plain.nodeRegion);
    }
    if (built || top.length <= 1) break;
    top = group(top, nodesOf, nodeRegion, buildingsOf, count, more, options.focus ?? null);
  }
  /** Regions folded, or a heart without room for its title: the grove is crowded. */
  const crowded = !built || top.some((t) => t.members);
  if (!built) {
    // One region that cannot hold its title at the overview zoom: the viewport is smaller than one title.
    const sizes = top.map(titleSize);
    built = buildRegions(top, { solved: solveTreemap(bed, [{ target: 1, site: [0, 0], pin: true }]), sizes, discs: sizes.map(() => 0) }, true)!;
  }
  function buildRegions(top: Top[], { solved, sizes, discs }: { solved: Treemap; sizes: { width: number; height: number }[]; discs: number[] }, force = false, lens = true) {
    const regions: RegionLayout[] = [];
    const tufts: TuftLayout[] = [];
    const buildings: BuildingLayout[] = [];
    /** Nodes of buildings that could not be drawn, and the quarter that took them. */
    const moved: [string, string][] = [];
    // Building deals nodes into tufts; a rejected build must leave the shared map as it was.
    const local = new Map(nodesOf);
    let failed = false;
    top.forEach((t, i) => {
      if (failed && !force) return;
      const r = t.input;
      const cell = solved.cells[i]!;
      const poly = insetPoly(cell, p.gapRegion / 2);
      const focused = lens && r.id === options.focus;
      const promised = focused ? 1 : p.focusZoom;
      const circle = incircle(poly);
      let children = t.children.map((c) => ({ id: c.id, label: c.label }));
      const city = (id: string) => buildingsOf.get(id) ?? [];
      const hasCity = t.children.some((c) => city(c.id).length > 0);
      if ((t.members || hasCity) && children.length < 3) {
        // A group always names its members (3.8), and quarters with buildings stay themselves: with fewer than
        // three, unnamed tufts fill the ring. The region's own nodes get a quarter with a name of its own (the
        // last of these, or one the region already has under that name): a tuft full of leaves next to named
        // quarters, and no name on it, read as a quarter whose name was missing.
        for (let k = children.length; k < 3; k++) children.push({ id: `${r.id}/~${k}`, label: "" });
        const own = local.get(r.id);
        if (hasCity && own?.length) {
          const named = children.find((c) => c.label === rest);
          if (named) local.set(named.id, [...(local.get(named.id) ?? []), ...own]);
          else {
            children[children.length - 1] = { id: children.at(-1)!.id, label: rest };
            local.set(children.at(-1)!.id, own);
          }
        }
      } else if (children.length < 3) {
        // Too few topics to surround a heart: the nodes are dealt into three unnamed tufts by rank, so every region has the same build.
        const all = [...(local.get(r.id) ?? []), ...children.flatMap((c) => local.get(c.id) ?? [])].sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0) || byId(a, b));
        children = [0, 1, 2].map((k) => ({ id: `${r.id}/~${k}`, label: "" }));
        children.forEach((c, k) =>
          local.set(
            c.id,
            all.filter((_, j) => j % 3 === k),
          ),
        );
      } else if (local.get(r.id)?.length) {
        // Nodes on a region that has topics go to its smallest topic.
        const own = local.get(r.id)!;
        const size = (id: string) => (local.get(id)?.length ?? 0) + onBuildings(id, local);
        const smallest = [...children].sort((a, b) => size(a.id) - size(b.id) || byId(a, b))[0]!;
        local.set(smallest.id, [...(local.get(smallest.id) ?? []), ...own]);
      }
      const heartNeed = discs[i]!;
      let heartTarget = Math.PI * heartNeed ** 2 * 1.3;
      // In the lens the heart also holds a reading list of the region's notes under its title: room for the title
      // and the list it will show, at most a third of the region so the tufts keep theirs.
      if (focused) {
        const listed = [...(local.get(r.id) ?? []), ...children.flatMap((c) => [...(local.get(c.id) ?? []), ...city(c.id).flatMap((b) => local.get(b.id) ?? [])])]
          .filter((n) => n.state !== "fallen" && n.state !== "muted" && n.shape !== "seed")
          .sort((a, b) => (b.rank ?? 0.5) - (a.rank ?? 0.5) || byId(a, b))
          .slice(0, LENS_LIST.max);
        if (listed.length) {
          const w = Math.max(sizes[i]!.width, Math.min(LENS_LIST.width, Math.max(...listed.map((n) => measure(n.label ?? n.id, "node").width))));
          const h = sizes[i]!.height + 6 + listed.length * LENS_LIST.line;
          const disc = labelDisc(w, h, viewport, 1, p) * 1.06;
          heartTarget = Math.max(heartTarget, Math.min(Math.PI * disc * disc * 1.3, Math.abs(polyArea(poly)) / 3));
        }
      }
      // In the lens the camera moves in on the region (a little further when names need it), so a name on a plaza
      // has that much more room than at the overview zoom.
      const plazaZoom = focused ? Math.max(1, Math.min(LENS_ZOOM, lensFit(p, poly, circle.c) * LENS_REACH.city * 0.98)) : PLAZA_ZOOM;
      const childCounts = children.map((c) => (local.get(c.id)?.length ?? 0) + 2 + city(c.id).reduce((s, b) => s + CITY_NODE * (local.get(b.id)?.length ?? 0) + CITY_PLOT, 0));
      // Next to quarters with buildings every name may take two lines: a plain topic with a long name would
      // otherwise ask for a table as wide as its name, on ground the buildings need.
      const names = children.map((c) => (c.label && hasCity ? wrapName(c.label, "topic", measure, p.maxTilt) : null));
      const labelSizes = children.map((c, k) => (names[k] ? names[k]!.size : c.label ? measure(c.label, "topic") : null));
      const tableNeed = labelSizes.map((m) => (m ? labelDisc(m.width, m.height, viewport, promised, p) * 1.05 : 0));
      const boost = children.map(() => 1);
      const ringStart = children.map((_, k): Vec2 => {
        const a = 0.4 + (k / children.length) * Math.PI * 2;
        const dx = Math.cos(a);
        const dy = Math.sin(a);
        const rr = reach(poly, circle.c, dx, dy) * 0.62;
        return [circle.c[0] + dx * rr, circle.c[1] + dy * rr];
      });
      const area = Math.abs(polyArea(poly));
      let sub: Treemap | null = null;
      for (let round = 0; round < 24; round++) {
        // Every tuft gets room for its own table, the rest is shared by the number of leaves.
        const tables = tableNeed.map((tn, k) => Math.PI * tn * tn * 1.5 * boost[k]!);
        const rest = Math.max(0.3 * area, area - heartTarget - tables.reduce((s, x) => s + x, 0));
        const sumC = childCounts.reduce((s, c) => s + c, 0);
        sub = solveTreemap(poly, [
          { target: heartTarget, site: circle.c, pin: true },
          ...children.map((c, k) => ({ target: tables[k]! + (rest * childCounts[k]!) / sumC, site: sub ? sub.sites[k + 1]! : ringStart[k]! })),
        ]);
        const heartPoly = insetPoly(sub.cells[0]!, p.gapTuft / 2);
        const heartHave = heartPoly.length > 0 ? incircle(heartPoly).r : 0;
        let tight = heartHave < heartNeed;
        // A heart far short (its tufts are pushing for long topic names in the lens) grows with its deficit,
        // and the title comes first: tables only grow in rounds where the heart already holds its title.
        if (tight) heartTarget *= heartHave > 0 ? Math.min(2, Math.max(1.1, (heartNeed / heartHave) ** 2 * 1.06)) : 2;
        // In the lens every topic name is promised right away, so every table has to hold its disc. Tables with
        // buildings grow while the region has room to give. Past that their names wait for the zoom: tables that
        // kept pushing took the heart's room, the title no longer fit, and the region lost its lens altogether.
        const roomy = !hasCity || heartTarget + tables.reduce((s, x) => s + x, 0) < 0.7 * area;
        if (focused && !tight && roomy) {
          children.forEach((c, k) => {
            if (!c.label) return;
            const tp = insetPoly(sub!.cells[k + 1]!, p.gapTuft / 2);
            // A quarter with buildings holds its name on a plaza, which is only a part of its table.
            const have = tp.length >= 3 ? incircle(tp).r * (city(c.id).length ? 0.45 * plazaZoom : 0.75) : 0;
            if (have < tableNeed[k]!) {
              boost[k]! *= have > 0 ? Math.min(1.6, Math.max(1.08, (tableNeed[k]! / have) ** 2 * 1.06)) : 1.6;
              tight = true;
            }
          });
        }
        if (!tight) break;
      }
      const made = children.map((c, k) => {
        const cell = insetPoly(sub!.cells[k + 1]!, p.gapTuft / 2);
        const blocks = city(c.id);
        if (!blocks.length || cell.length < 3) {
          // A quarter squeezed to nothing has no table to build on: its buildings' nodes count as its own (and fail the build).
          const nodes = blocks.length ? [...(local.get(c.id) ?? []), ...blocks.flatMap((b) => local.get(b.id) ?? [])] : (local.get(c.id) ?? []);
          const tuft = makeTuft(c.id, r.id, c.label, labelSizes[k]!, cell, tableNeed[k]!, promised, nodes, p);
          if (names[k] && names[k]!.lines.length > 1) tuft.labelLines = names[k]!.lines;
          return tuft;
        }
        const q = makeQuarter(
          c.id,
          r.id,
          c.label,
          labelSizes[k]!,
          cell,
          tableNeed[k]!,
          promised,
          local.get(c.id) ?? [],
          blocks.map((b) => ({ input: b, nodes: local.get(b.id) ?? [] })),
          { p, viewport, measure, focused, plazaZoom, lines: names[k]?.lines ?? [c.label] },
        );
        buildings.push(...q.buildings);
        moved.push(...q.moved);
        return q.tuft;
      });
      const heartPoly = insetPoly(sub!.cells[0]!, p.gapTuft / 2);
      const hi = incircle(heartPoly);
      const kept = made.filter((tf) => tf.poly.length >= 3);
      // Every title in its heart, every node on a slot, or this set of regions is rejected.
      if (hi.r < heartNeed * (1 - 1e-9) || made.some((tf) => tf.slots.length < tf.nodes.length)) failed = true;
      tufts.push(...kept);
      regions.push({
        id: r.id,
        label: r.label,
        ...(titleOf(t) !== r.label ? { title: titleOf(t) } : {}),
        caption: r.caption,
        cell,
        poly,
        c: circle.c,
        r: circle.r,
        tone: 0,
        count: count(t),
        titleSize: sizes[i]!,
        titleDisc: heartNeed,
        heart: { c: hi.c, r: hi.r, poly: heartPoly },
        tufts: kept.map((tf) => tf.id),
        members: t.members ? [...t.members] : null,
        sub: { ids: [null, ...children.map((c) => c.id)], sites: sub!.sites, weights: sub!.weights, tableRadius: [0, ...tableNeed] },
      });
    });
    return failed && !force ? null : { regions, tufts, buildings, moved, solved };
  }

  const { regions, tufts, buildings, moved, solved } = built;
  for (const [node, tuft] of moved) nodeRegion[node] = tuft;
  placeLeaves(tufts, buildings, p);
  toneRegions(regions);
  const sites: Record<string, Vec2> = {};
  const weights: Record<string, number> = {};
  top.forEach((t, i) => {
    sites[t.input.id] = solved.sites[i]!;
    weights[t.input.id] = solved.weights[i]!;
  });
  return { layout: { params: p, viewport, bed, regions, tufts, buildings, sites, weights, nodeRegion, focus: options.focus ?? null, areaError: solved.err }, crowded };
}

export interface PendingTuft extends TuftLayout {
  nodes: NodeInput[];
  pitch: number;
  slots: ReturnType<typeof fitPitch>["slots"];
}

export function makeTuft(
  id: string,
  region: string,
  label: string,
  labelSize: { width: number; height: number } | null,
  poly: Polygon,
  tableRadius: number,
  promised: number,
  nodes: NodeInput[],
  p: Params,
): PendingTuft {
  const sorted = [...nodes].sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0) || byId(a, b));
  if (poly.length < 3) {
    return {
      id,
      region,
      label,
      poly,
      crown: crown(
        [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
        p.slope,
        0,
      ),
      labelZoom: Infinity,
      labelSize,
      tableRadius,
      leaves: [],
      nodes: sorted,
      pitch: 0,
      slots: [],
    };
  }
  const cr = crown(poly, p.slope, tableRadius, p);
  const { pitch, slots } = fitPitch(cr, sorted.length, { aspect: p.leafAspect, fill: p.leafFill });
  // The zoom (x overview) from which this topic's name fits on its table.
  const labelZoom = label ? (tableRadius * promised) / cr.tableRadius : Infinity;
  return { id, region, label, poly, crown: cr, labelZoom, labelSize, tableRadius, leaves: [], nodes: sorted, pitch, slots };
}

export interface PendingBuilding extends BuildingLayout {
  nodes: NodeInput[];
  pitch: number;
  slots: BlockSlot[];
}

/**
 * A quarter that carries buildings. Its crown gets a wide table (the ring keeps room for the quarter's own
 * nodes), the table is split into a plaza for the quarter's name and one plot per building, weighted by the
 * nodes each holds, and every plot gets a block. A building whose plot cannot hold its leaves is not drawn:
 * its nodes go to the quarter's ring.
 */
function makeQuarter(
  id: string,
  region: string,
  label: string,
  labelSize: { width: number; height: number } | null,
  poly: Polygon,
  tableRadius: number,
  promised: number,
  own: NodeInput[],
  blocks: { input: RegionInput; nodes: NodeInput[] }[],
  { p, viewport, measure, focused, plazaZoom, lines }: { p: Params; viewport: Viewport; measure: Measure; focused: boolean; plazaZoom: number; lines: string[] },
): { tuft: PendingTuft; buildings: PendingBuilding[]; moved: [string, string][] } {
  // What the plaza has to hold: the name's disc at the zoom the name is promised for (in the lens, the lens camera's).
  let plazaNeed = tableRadius / plazaZoom;
  const weights = blocks.map((b) => CITY_NODE * b.nodes.length + CITY_PLOT);
  const sumW = weights.reduce((s, w) => s + w, 0);
  const r = incircle(poly).r;
  // The table takes the share of the cell that the buildings' nodes have, and at least room for the plaza.
  const tableShare = Math.min(1, Math.max(Math.sqrt((sumW + CITY_PLOT) / (sumW + CITY_PLOT + own.length + 1)), r > 0 ? (plazaNeed * 1.6) / r : 0));
  const cr = crown(poly, p.slope, 0, { minRing: CITY_RING, maxRing: p.maxRing, tableShare });
  const table = cr.table;
  const tableArea = table.length >= 3 ? Math.abs(polyArea(table)) : 0;

  // Building names are sized for a closer zoom than topic names, in the lens as much closer as outside it.
  const roofZoom = focused ? Math.max(1, p.buildingZoom / p.focusZoom) : p.buildingZoom;
  const wrapped = blocks.map((b) => (b.input.label ? wrapName(b.input.label, "building", measure, p.maxTilt) : null));
  const sizes = wrapped.map((w) => (w ? w.size : null));
  const roofNeed = sizes.map((m) => (m ? labelDisc(m.width, m.height, viewport, roofZoom, p) * 1.05 : 0));
  let roofs = roofNeed.map((n) => Math.PI * n * n * 1.2);
  // The buildings are what the table is for: the plaza takes the room its name needs and no more, at most a
  // quarter of the table, or `plazaShare` in the lens, where the name is promised as soon as the lens has opened.
  // A name too long for that waits for the zoom, as names do everywhere else.
  // On a screen so small that the name would stay hidden even on the largest plaza the lens allows (a phone),
  // a large plaza is empty ground: it is sized as outside the lens, and the name waits for the zoom.
  const promisedHere = focused && Math.PI * plazaNeed * plazaNeed <= 2.2 * p.plazaShare * tableArea;
  if (focused && !promisedHere) plazaNeed = tableRadius / (PLAZA_ZOOM * p.focusZoom);
  const plazaMax = (promisedHere ? p.plazaShare : 0.25) * tableArea;
  let plazaTarget = Math.min(plazaMax, Math.PI * plazaNeed * plazaNeed * 1.15 + 1e-6);
  // With four buildings or more the plaza is the square in the middle. With fewer it takes a place in the ring
  // like a building: a cell pinned to the middle of two or three others cannot get smaller than its share.
  const central = blocks.length >= 4;
  const ringAt = (k: number, n: number): Vec2 => {
    const a = 0.9 + (k / n) * Math.PI * 2;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const rr = table.length >= 3 ? reach(table, cr.c, dx, dy) * 0.6 : 0;
    return [cr.c[0] + dx * rr, cr.c[1] + dy * rr];
  };
  const start = blocks.map((_, k) => (central ? ringAt(k, blocks.length) : ringAt(k + 1, blocks.length + 1)));
  const plazaStart = central ? cr.c : ringAt(0, blocks.length + 1);
  let sub: Treemap | null = null;
  let plaza: Polygon = [];
  let plazaCircle = { c: cr.c, r: 0 };
  for (let round = 0; round < 10 && tableArea > 0; round++) {
    const rest = Math.max(0.2 * tableArea, tableArea - plazaTarget);
    // Roofs first, as far as half the room goes; the rest is shared by the number of nodes.
    const sumRoofs = roofs.reduce((s, x) => s + x, 0);
    if (sumRoofs > rest * 0.5) roofs = roofs.map((x) => (x * rest * 0.5) / sumRoofs);
    const shared = rest - roofs.reduce((s, x) => s + x, 0);
    sub = solveTreemap(table, [{ target: plazaTarget, site: sub ? sub.sites[0]! : plazaStart, pin: central }, ...blocks.map((_, k) => ({ target: roofs[k]! + (shared * weights[k]!) / sumW, site: sub ? sub.sites[k + 1]! : start[k]! }))]);
    plaza = insetPoly(sub.cells[0]!, p.gapBlock / 2);
    plazaCircle = plaza.length >= 3 ? incircle(plaza) : { c: cr.c, r: 0 };
    if (plazaCircle.r >= plazaNeed || plazaTarget >= plazaMax) break;
    plazaTarget = Math.min(plazaMax, plazaTarget * (plazaCircle.r > 0 ? Math.min(2, Math.max(1.1, (plazaNeed / plazaCircle.r) ** 2 * 1.06)) : 2));
  }

  const buildings: PendingBuilding[] = [];
  const moved: [string, string][] = [];
  let mine = own;
  const kept: number[] = [];
  blocks.forEach((b, k) => {
    const nodes = [...b.nodes].sort((x, y) => (y.rank ?? 0) - (x.rank ?? 0) || byId(x, y));
    const plot = sub?.cells[k + 1] ?? [];
    // The form the region asks for, or the one that suits what it holds.
    const form = b.input.form && BUILDING_FORMS.includes(b.input.form) ? b.input.form : formFor(nodes.length);
    const made = blockOn(plot, roofNeed[k]!, form, p);
    const fit = made && fitBlock(made.block, nodes.length, { aspect: p.leafAspect, fill: p.leafFill });
    if (!made || !fit || fit.slots.length < nodes.length) {
      // No room for this building: its nodes are leaves of the quarter.
      mine = [...mine, ...nodes];
      for (const n of nodes) moved.push([n.id, id]);
      return;
    }
    kept.push(k);
    buildings.push({
      id: b.input.id,
      region,
      tuft: id,
      label: b.input.label,
      plot,
      lot: made.lot,
      poly: made.poly,
      base: cr.height,
      form: made.block.form,
      block: made.block,
      labelZoom: b.input.label && made.block.roofRadius > 0 ? (roofNeed[k]! * roofZoom) / made.block.roofRadius : Infinity,
      labelSize: sizes[k]!,
      roofRadius: roofNeed[k]!,
      ...(wrapped[k] && wrapped[k]!.lines.length > 1 ? { labelLines: wrapped[k]!.lines } : {}),
      leaves: [],
      nodes,
      pitch: fit.pitch,
      slots: fit.slots,
    });
  });

  const sorted = [...mine].sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0) || byId(a, b));
  const { pitch, slots } = fitPitch(cr, sorted.length, { aspect: p.leafAspect, fill: p.leafFill });
  const tuft: PendingTuft = {
    id,
    region,
    label,
    poly,
    crown: cr,
    // The quarter's name sits on the plaza.
    labelZoom: label && plazaCircle.r > 0 ? (tableRadius * promised) / plazaCircle.r : Infinity,
    labelSize,
    tableRadius,
    leaves: [],
    ...(lines.length > 1 ? { labelLines: lines } : {}),
    city: {
      plaza: { c: plazaCircle.c, r: plazaCircle.r, poly: plaza },
      buildings: buildings.map((b) => b.id),
      tableShare,
      minRing: CITY_RING,
      sub: {
        ids: [null, ...kept.map((k) => blocks[k]!.input.id)],
        sites: sub ? [sub.sites[0]!, ...kept.map((k) => sub!.sites[k + 1]!)] : [cr.c],
        weights: sub ? [sub.weights[0]!, ...kept.map((k) => sub!.weights[k + 1]!)] : [0],
        roofRadius: [0, ...kept.map((k) => roofNeed[k]!)],
        forms: [null, ...buildings.map((x) => x.form)],
      },
    },
    nodes: sorted,
    pitch,
    slots,
  };
  return { tuft, buildings, moved };
}

/** Leaves have one size across the canopy (the median pitch, or `most` when that is less); a crown tighter than that gets smaller ones. */
export function placeLeaves(tufts: TuftLayout[], buildings: BuildingLayout[], p: Params, most: number = Infinity): void {
  const pending = tufts as PendingTuft[];
  const blocks = buildings as PendingBuilding[];
  const pitches = (pending.some((t) => t.nodes.length) ? pending : blocks)
    .filter((t) => t.nodes.length)
    .map((t) => t.pitch)
    .sort((a, b) => a - b);
  const median = Math.min(most, pitches[Math.floor(pitches.length / 2)] ?? 1);
  for (const b of blocks) {
    const own = Math.min(b.pitch, median * 1.7);
    b.leaves = b.nodes
      .map((n, k): LeafLayout | null => {
        const s = b.slots[k];
        return s ? { node: n.id, tuft: b.tuft, p: s.p, y: b.base + facetHeight(b.block.facets[s.facet]!, s.p), facet: s.facet, a: own * p.leafAspect * p.leafFill, b: own * p.leafFill, building: b.id } : null;
      })
      .filter((l): l is LeafLayout => l !== null);
    delete (b as Partial<PendingBuilding>).nodes;
    delete (b as Partial<PendingBuilding>).pitch;
    delete (b as Partial<PendingBuilding>).slots;
  }
  for (const t of pending) {
    const own = Math.min(t.pitch, median * 1.7);
    t.leaves = t.nodes
      .map((n, k): LeafLayout | null => {
        const s = t.slots[k];
        return s ? { node: n.id, tuft: t.id, p: s.p, y: crownHeight(t.crown, s.p), facet: s.facet, a: own * p.leafAspect * p.leafFill, b: own * p.leafFill } : null;
      })
      .filter((l): l is LeafLayout => l !== null);
    delete (t as Partial<PendingTuft>).nodes;
    delete (t as Partial<PendingTuft>).pitch;
    delete (t as Partial<PendingTuft>).slots;
  }
}

/** Two top-level cells are neighbours when they share a stretch of boundary. */
export function regionNeighbours(regions: RegionLayout[]): Map<string, string[]> {
  const out = new Map<string, string[]>(regions.map((r) => [r.id, []]));
  const onEdge = (P: Polygon, q: Vec2) => {
    for (let i = 0; i < P.length; i++) {
      const a = P[i]!;
      const b = P[(i + 1) % P.length]!;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-9) continue;
      const cross = Math.abs((q[0] - a[0]) * dy - (q[1] - a[1]) * dx) / len;
      const t = ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (len * len);
      if (cross < 1e-6 && t > -1e-6 && t < 1 + 1e-6) return true;
    }
    return false;
  };
  for (let i = 0; i < regions.length; i++) {
    for (let j = i + 1; j < regions.length; j++) {
      const A = regions[i]!;
      const B = regions[j]!;
      const shared = A.cell.filter((q) => onEdge(B.cell, q)).length + B.cell.filter((q) => onEdge(A.cell, q)).length;
      if (shared >= 2) {
        out.get(A.id)!.push(B.id);
        out.get(B.id)!.push(A.id);
      }
    }
  }
  return out;
}

/** Neighbouring regions never share a tone: greedy colouring over the corridor graph, biggest first. */
function toneRegions(regions: RegionLayout[]) {
  const neighbours = regionNeighbours(regions);
  const tone = new Map<string, number>();
  const order = [...regions].sort((a, b) => neighbours.get(b.id)!.length - neighbours.get(a.id)!.length || byId(a, b));
  for (const r of order) {
    const used = new Set(
      neighbours
        .get(r.id)!
        .map((n) => tone.get(n))
        .filter((t) => t !== undefined),
    );
    let t = 0;
    while (used.has(t)) t++;
    tone.set(r.id, t);
  }
  for (const r of regions) r.tone = tone.get(r.id)! % 4;
}

/** Zoom (px per world unit) of the overview at a tilt, for this layout. */
export function overviewZoom(layout: CanopyLayout, tilt: number): number {
  return fitZoom(layout.viewport, tilt, layout.params);
}
