// SPDX-License-Identifier: MIT
//
// Buffers for one canopy: crowns, hearts, plates and skirts as one flat-shaded mesh, facet lines,
// instanced leaves, the ground and the trunks. Plan (x, y) is world (x, z); height is world y.

import * as THREE from "three";
import { facetHeight } from "../core/block.js";
import type { Facet } from "../core/crown.js";
import { type Vec2, clipHalf, incircle } from "../core/geometry.js";
import type { CanopyFrame } from "../core/morph.js";
import type { RhizomeLayout } from "../core/rhizome.js";
import type { CanopyLayout, LeafLayout, NodeInput, Params } from "../core/types.js";
import type { Theme } from "./theme.js";

const V = (q: Vec2, h: number): [number, number, number] => [q[0], h, q[1]];

export interface CrownBuffers {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  lines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  /** Depth-only twin of `mesh` (one of its children), drawn just before it while it is translucent: see `fadeCrown`. */
  depth: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
}

/** Crowns, hearts, plates and skirts of a frame (a layout at rest, or one step of a morph). */
export function crownBuffers(frame: CanopyFrame, p: Params, theme: Theme, reuse?: CrownBuffers): CrownBuffers {
  const pos: number[] = [];
  const col: number[] = [];
  const line: number[] = [];
  const c3 = new THREE.Color();
  const tri = (a: number[], b: number[], c: number[], color: THREE.Color) => {
    pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) col.push(color.r, color.g, color.b);
  };
  const quad = (a: number[], b: number[], c: number[], d: number[], color: THREE.Color) => {
    tri(a, b, c, color);
    tri(a, c, d, color);
  };
  const tone = new Map(frame.regions.map((r) => [r.id, new THREE.Color(theme.tones[r.tone % 4])]));
  const skirt = new THREE.Color(theme.skirt);
  const plate = new THREE.Color(theme.plate);
  const heart = new THREE.Color(theme.heart);
  const ink = new THREE.Color(theme.ink);
  const lift = (v: number[]) => [v[0]!, v[1]! + 0.02, v[2]!];

  for (const t of frame.tufts) {
    const cr = t.crown;
    const color = tone.get(t.region) ?? c3.set(theme.tones[0]);
    for (const f of cr.facets) {
      const up = (q: Vec2) => V(q, cr.tan * Math.max(0, Math.min(cr.d0, f.nx * (q[0] - f.a[0]) + f.ny * (q[1] - f.a[1]))));
      const m = f.poly.length;
      for (let j = 1; j < m - 1; j++) tri(up(f.poly[0]!), up(f.poly[j + 1]!), up(f.poly[j]!), color);
      for (let j = 0; j < m; j++) line.push(...lift(up(f.poly[j]!)), ...lift(up(f.poly[(j + 1) % m]!)));
    }
    for (let j = 1; j < cr.table.length - 1; j++) tri(V(cr.table[0]!, cr.height), V(cr.table[j + 1]!, cr.height), V(cr.table[j]!, cr.height), color);
    const n = t.poly.length;
    for (let j = 0; j < n; j++) {
      const a = t.poly[j]!;
      const b = t.poly[(j + 1) % n]!;
      quad(V(a, -p.skirt), V(a, 0), V(b, 0), V(b, -p.skirt), skirt);
    }
  }
  // The city. Streets are the table itself; every lot is a shade darker, the plaza is bright like a heart.
  // Walls are darkest and get lighter tier by tier, ridge roofs are a muted rose, flat roofs (where the names
  // sit) are the lightest, so the forms read from above as well as from the side.
  const dark = skirt.clone().lerp(new THREE.Color(theme.trunk), 0.5);
  const flatAt = (poly: Vec2[], h: number, color: THREE.Color) => {
    for (let j = 1; j < poly.length - 1; j++) tri(V(poly[0]!, h), V(poly[j + 1]!, h), V(poly[j]!, h), color);
  };
  for (const t of frame.tufts) {
    const plaza = t.city?.plaza.poly;
    if (plaza && plaza.length >= 3) flatAt(plaza, t.crown.height + 0.02, heart);
  }
  for (const b of frame.buildings) {
    const base = tone.get(b.region) ?? c3.set(theme.tones[0]);
    const lot = base.clone().lerp(skirt, 0.55);
    const wall = theme.wall ? new THREE.Color(theme.wall) : skirt.clone().lerp(new THREE.Color(theme.trunk), 0.2);
    const roof = theme.roof ? new THREE.Color(theme.roof) : null;
    const roofs = roof
      ? [roof, roof.clone().lerp(skirt, 0.35)]
      : [skirt.clone().lerp(new THREE.Color(theme.runner), 0.34), skirt.clone().lerp(new THREE.Color(theme.runner), 0.22)];
    flatAt(b.lot, b.base + 0.02, lot);
    const colorOf = (f: Facet): THREE.Color => {
      const tier = f.tier ?? 0;
      // A ridge roof: the two pitched faces in rose, the steeper gable ends in the tone of the walls.
      if (f.look === "roof") return Math.abs(f.slope) > b.block.tan * 0.9 ? wall.clone().lerp(heart, 0.35) : roofs[tier % 2]!;
      if (f.look === "crown") return dark;
      // A skylight: the steep face is glass, the gentle one is roof.
      if (f.look === "glass") return Math.abs(f.slope) > b.block.tan * 0.9 ? heart : roofs[1]!;
      if (f.look === "terrace") return base.clone().lerp(skirt, Math.max(0.1, 0.5 - tier * 0.14));
      return wall.clone().lerp(heart, Math.min(0.6, tier * 0.17));
    };
    for (const f of b.block.facets) {
      const color = colorOf(f);
      const up = (q: Vec2, lifted = 0) => V(q, b.base + facetHeight(f, q) + lifted);
      const m = f.poly.length;
      for (let j = 1; j < m - 1; j++) tri(up(f.poly[0]!), up(f.poly[j + 1]!), up(f.poly[j]!), color);
      for (let j = 0; j < m; j++) line.push(...lift(up(f.poly[j]!)), ...lift(up(f.poly[(j + 1) % m]!)));
      const off = f.nx * f.a[0] + f.ny * f.a[1];
      const depth = f.width ?? 0;
      /** The part of the face between two distances from its outer side, drawn a hair above it. */
      const band = (from: number, to: number, c: THREE.Color) => {
        const strip = clipHalf(clipHalf(f.poly, f.nx, f.ny, off + to), -f.nx, -f.ny, -(off + from));
        for (let j = 1; j < strip.length - 1; j++) tri(up(strip[0]!, 0.025), up(strip[j + 1]!, 0.025), up(strip[j]!, 0.025), c);
      };
      // A thin dark line where a tier steps back, and under the eaves of a ridge roof.
      if (f.look === "terrace" && !f.bare) band(depth * 0.84, depth, dark);
      if (f.look === "roof" && f.ring === 1) band(0, Math.min(depth * 0.14, 0.2), dark);
      // Window bands on walls that are large enough: light panes in a row, halfway up.
      if (f.look === "wall" && depth > 0.3) {
        const span = f.len - depth * 1.5;
        const pane = Math.max(depth * 0.55, 0.3);
        const count = Math.min(9, Math.floor(span / (pane * 1.7)));
        for (let k = 0; k < count; k++) {
          const s = f.len / 2 + (k - (count - 1) / 2) * pane * 1.7;
          const q = (ds: number, dn: number): Vec2 => [f.a[0] + f.tx * (s + ds) + f.nx * (depth * 0.5 + dn), f.a[1] + f.ty * (s + ds) + f.ny * (depth * 0.5 + dn)];
          quad(up(q(-pane / 2, -depth * 0.2), 0.03), up(q(pane / 2, -depth * 0.2), 0.03), up(q(pane / 2, depth * 0.2), 0.03), up(q(-pane / 2, depth * 0.2), 0.03), heart);
        }
      }
    }
    for (const cap of b.block.caps) flatAt(cap.poly, b.base + cap.h, cap.look === "glass" ? roofs[1]! : heart);
  }
  for (const r of frame.regions) {
    // A plate under each region closes the gaps between its own tufts; only the gaps between regions stay open.
    const m = r.poly.length;
    const c = r.heart.c;
    for (let j = 0; j < m; j++) tri(V(c, -p.skirt * 0.55), V(r.poly[(j + 1) % m]!, -p.skirt * 0.55), V(r.poly[j]!, -p.skirt * 0.55), plate);
    const h = r.heart.poly;
    for (let j = 0; j < h.length; j++) {
      const a = h[j]!;
      const b = h[(j + 1) % h.length]!;
      tri(V(r.heart.c, 0), V(b, 0), V(a, 0), heart);
      quad(V(a, -p.skirt), V(a, 0), V(b, 0), V(b, -p.skirt), skirt);
      line.push(...V(a, 0.02), ...V(b, 0.02));
    }
  }

  const out = reuse ?? {
    mesh: new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
    ),
    lines: new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: theme.ink, transparent: true, opacity: 0.16 })),
    depth: new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
    ),
  };
  if (!reuse) {
    out.depth.visible = false;
    out.mesh.add(out.depth);
  }
  if (reuse) {
    // New geometry per frame: dispose frees the old GPU buffers, which replacing attributes alone would leak.
    out.mesh.geometry.dispose();
    out.mesh.geometry = new THREE.BufferGeometry();
    out.lines.geometry.dispose();
    out.lines.geometry = new THREE.BufferGeometry();
  }
  out.mesh.geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.mesh.geometry.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  out.mesh.geometry.computeVertexNormals();
  out.mesh.geometry.computeBoundingSphere();
  out.depth.geometry = out.mesh.geometry;
  out.lines.geometry.setAttribute("position", new THREE.Float32BufferAttribute(line, 3));
  out.lines.geometry.computeBoundingSphere();
  return out;
}

/**
 * Fades a crown mesh to opacity `o` without a jump. Drawn translucent with no depth of its own, a crown showed its
 * undersides and back walls through its tops and covered its own leaves, so the first step off solid changed its
 * colour at once. Instead its depth-only twin is drawn first, and the colour pass blends only the nearest surface:
 * at `o` = 1 that is exactly the solid crown, and it fades from there. `order` sets where the pair is drawn among the
 * translucent objects (the twin at `order`, the crown at `order + 1`); everything that should show through has to
 * come before it.
 */
export function fadeCrown(c: CrownBuffers, o: number, order: number, shadow = 1): void {
  // A shadow cannot be translucent, so a fading one is dithered (alpha hash) in the shadow map; PCF smooths it.
  c.mesh.castShadow = shadow > 0.001;
  if (shadow < 0.999) {
    const s = (c.mesh.customDepthMaterial ??= new THREE.MeshDepthMaterial({ alphaHash: true }));
    s.opacity = shadow;
  } else if (c.mesh.customDepthMaterial) {
    c.mesh.customDepthMaterial.dispose();
    c.mesh.customDepthMaterial = undefined;
  }
  const m = c.mesh.material;
  const clear = o < 0.999;
  if (m.transparent !== clear) m.needsUpdate = true;
  m.transparent = clear;
  m.opacity = o;
  m.depthWrite = !clear;
  m.visible = o > 0.004;
  c.depth.visible = clear && m.visible;
  c.depth.renderOrder = order;
  c.mesh.renderOrder = order + 1;
}

/** A pointed leaf inside the unit ellipse: two parabola arcs that meet in a tip at both ends. */
function almond(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const N = 12;
  for (let i = 0; i <= N; i++) {
    const x = -1 + (2 * i) / N;
    if (i) shape.lineTo(x, 1 - x * x);
    else shape.moveTo(x, 1 - x * x);
  }
  for (let i = N - 1; i >= 0; i--) {
    const x = -1 + (2 * i) / N;
    shape.lineTo(x, -(1 - x * x));
  }
  return new THREE.ShapeGeometry(shape);
}

export type LeafShape = "leaf" | "diamond" | "seed";

export interface LeafRef {
  leaf: LeafLayout;
  node: NodeInput;
  shape: LeafShape;
  /** Key of the instanced mesh it is drawn in: the shape, or `fallen:<shape>` for leaves on the ground. */
  mesh: string;
  index: number;
  base: THREE.Matrix4;
  color: THREE.Color;
  tone: THREE.Color;
  /** Set when the node has a rim: the instance that draws it, in the mesh `rim:<mesh>`. */
  rim?: { mesh: string; index: number; color: THREE.Color };
}

/** A leaf inside its rim is drawn at this share of its size, lifted this far off the rim along the face normal. */
export const RIM_INNER = 0.6;
export const RIM_LIFT = 0.03;

/** True when two node lists differ at most in colour and rim: same nodes, in the same order, each where it was. */
export function samePlaces(a: NodeInput[], b: NodeInput[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.id !== y.id || x.region !== y.region || x.label !== y.label || x.rank !== y.rank || x.shape !== y.shape || x.t !== y.t || (x.state ?? "normal") !== (y.state ?? "normal")) return false;
  }
  return true;
}

export interface LeafBuffers {
  meshes: Record<string, THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>>;
  refs: Map<string, LeafRef>;
  /** Leaves on the crowns (fades with the depth dial). */
  material: THREE.MeshBasicMaterial;
  /** Fallen leaves on the ground (stays solid below ground). */
  litter: THREE.MeshBasicMaterial;
}

/** One instanced mesh per leaf shape (and per shape on the ground). Each leaf lies flat on its face, lifted a little along the normal. */
export function leafBuffers(layout: CanopyLayout, nodes: Map<string, NodeInput>, theme: Theme): LeafBuffers {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const litter = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const geometry: Record<LeafShape, THREE.BufferGeometry> = { leaf: almond(), diamond: new THREE.CircleGeometry(1, 4), seed: new THREE.CircleGeometry(1, 14) };
  const groups = new Map<string, LeafRef[]>();
  const refs = new Map<string, LeafRef>();
  const regionTone = new Map(layout.regions.map((r) => [r.id, new THREE.Color(theme.tones[r.tone % 4])]));
  const ex = new THREE.Vector3();
  const ey = new THREE.Vector3();
  const ez = new THREE.Vector3();
  // Leaves on the crowns, then leaves on the buildings: each lies on one face of what carries it.
  const carriers: { region: string; facets: Facet[]; leaves: LeafLayout[] }[] = [
    ...layout.tufts.map((t) => ({ region: t.region, facets: t.crown.facets, leaves: t.leaves })),
    ...layout.buildings.map((b) => ({ region: b.region, facets: b.block.facets, leaves: b.leaves })),
  ];
  for (const t of carriers) {
    for (const lf of t.leaves) {
      const node = nodes.get(lf.node);
      if (!node) continue;
      const shape: LeafShape = node.shape ?? "leaf";
      const f = t.facets[lf.facet]!;
      // A leaf grows with its importance: the least important at about two thirds, the top third at full size.
      // Without a rank a leaf keeps its full size, as before.
      const k = shape === "seed" ? 0.62 : shape === "leaf" && node.rank != null ? Math.min(1, 0.64 + 0.5 * node.rank * node.rank) : 1;
      const a = shape === "seed" ? lf.b : lf.a;
      let m: THREE.Matrix4;
      if (node.state === "fallen") {
        // Fallen (replaced) leaves lie flat on the ground under their own tuft: leaf litter inside the footprint.
        ex.set(f.nx, 0, f.ny).multiplyScalar((a / 2) * k);
        ey.set(f.tx, 0, f.ty).multiplyScalar((lf.b / 2) * k);
        ez.crossVectors(ex, ey).normalize();
        if (ez.y < 0) ez.negate();
        m = new THREE.Matrix4().makeBasis(ex, ey, ez);
        m.setPosition(lf.p[0], -layout.params.trunk + 0.08, lf.p[1]);
      } else {
        ex.set(f.nx, f.slope, f.ny).multiplyScalar((a / 2) * k);
        ey.set(f.tx, 0, f.ty).multiplyScalar((lf.b / 2) * k);
        ez.crossVectors(ex, ey).normalize();
        if (ez.y < 0) ez.negate();
        m = new THREE.Matrix4().makeBasis(ex, ey, ez);
        m.setPosition(lf.p[0] + ez.x * 0.06, lf.y + ez.y * 0.06, lf.p[1] + ez.z * 0.06);
      }
      const key = node.state === "fallen" ? `fallen:${shape}` : shape;
      const list = groups.get(key) ?? groups.set(key, []).get(key)!;
      const ref: LeafRef = {
        leaf: lf,
        node,
        shape,
        mesh: key,
        index: list.length,
        base: m,
        color: new THREE.Color(node.color ?? theme.leaf),
        tone: regionTone.get(t.region) ?? new THREE.Color(theme.tones[0]),
      };
      if (node.rim) {
        const rims = groups.get(`rim:${key}`) ?? groups.set(`rim:${key}`, []).get(`rim:${key}`)!;
        ref.rim = { mesh: `rim:${key}`, index: rims.length, color: new THREE.Color(node.rim) };
        rims.push(ref);
      }
      list.push(ref);
      refs.set(lf.node, ref);
    }
  }
  const meshes: LeafBuffers["meshes"] = {};
  const keys = ["leaf", "diamond", "seed", "fallen:leaf", "fallen:diamond", "fallen:seed"];
  // Rims first: a leaf is drawn after its rim and a little above it.
  for (const key of [...keys.map((k) => `rim:${k}`), ...keys]) {
    const list = groups.get(key) ?? [];
    const rim = key.startsWith("rim:");
    if (rim && list.length === 0) continue;
    const of = key.replace("rim:", "");
    const shape = of.replace("fallen:", "") as LeafShape;
    // Every geometry is used by a canopy mesh; ground meshes share it, so disposing twice is harmless.
    const mesh = new THREE.InstancedMesh(geometry[shape], of === shape ? material : litter, Math.max(1, list.length));
    mesh.count = list.length;
    for (const r of list) {
      mesh.setMatrixAt(rim ? r.rim!.index : r.index, r.base);
      mesh.setColorAt(rim ? r.rim!.index : r.index, rim ? r.rim!.color : r.color);
    }
    mesh.frustumCulled = false;
    meshes[key] = mesh;
  }
  return { meshes, refs, material, litter };
}

export interface GroundBuffers {
  group: THREE.Group;
  trunks: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
}

type Stick = [from: THREE.Vector3, to: THREE.Vector3, radius: number, region: string];

/** Trunk sticks of a frame: one from the ground to a fork per region, one from the fork to each tuft and the heart. */
function sticksOf(frame: CanopyFrame, p: Params, pillars = false): Stick[] {
  const stand = p.stand ?? p.trunk;
  const groundY = -stand;
  const sticks: Stick[] = [];
  const tuftById = new Map(frame.tufts.map((t) => [t.id, t]));
  for (const r of frame.regions) {
    const c = incircle(r.poly).c;
    if (pillars) {
      sticks.push([new THREE.Vector3(c[0], groundY, c[1]), new THREE.Vector3(c[0], -p.skirt, c[1]), 0.7, r.id]);
      continue;
    }
    const base = new THREE.Vector3(c[0], groundY, c[1]);
    const fork = new THREE.Vector3(c[0], groundY + stand * 0.5, c[1]);
    sticks.push([base, fork, 0.95, r.id]);
    for (const id of r.tufts) {
      const t = tuftById.get(id);
      if (t) sticks.push([fork, new THREE.Vector3(t.crown.c[0], -p.skirt, t.crown.c[1]), 0.4, r.id]);
    }
    sticks.push([fork, new THREE.Vector3(r.heart.c[0], -p.skirt, r.heart.c[1]), 0.4, r.id]);
  }
  return sticks;
}

/** The ground disc and the trunks. `capacity` reserves trunk instances for frames with more sticks (a morph). */
export function groundBuffers(frame: CanopyFrame, p: Params, theme: Theme, capacity = 0): GroundBuffers {
  const group = new THREE.Group();
  const ground = new THREE.Mesh(new THREE.CircleGeometry(p.bedRadius, 96), new THREE.MeshBasicMaterial({ color: theme.ground }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -p.trunk;
  group.add(ground);
  const shade = new THREE.Mesh(new THREE.CircleGeometry(p.bedRadius, 96), new THREE.ShadowMaterial({ color: theme.trunk, opacity: theme.light.shadow }));
  shade.rotation.x = -Math.PI / 2;
  shade.position.y = -p.trunk + 0.05;
  shade.receiveShadow = true;
  group.add(shade);
  const trunks = trunksOf(frame, p, theme, capacity);
  group.add(trunks);
  return { group, trunks };
}

/** The trunks a canopy stands on; as plain pillars without branches for a floor seen through its veil. */
export function trunksOf(frame: CanopyFrame, p: Params, theme: Theme, capacity = 0, pillars = false): GroundBuffers["trunks"] {
  const sticks = sticksOf(frame, p, pillars);
  // The material is white and every stick carries its own colour, so the trunks of single regions can step back.
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.75, 1, 1, 7, 1, true), new THREE.MeshBasicMaterial({ color: "#ffffff" }), Math.max(1, sticks.length, capacity));
  trunks.userData.color = new THREE.Color(theme.trunk);
  trunks.frustumCulled = false;
  placeSticks(trunks, sticks);
  return trunks;
}

/** Moves the trunks to a frame (one step of a morph). Sticks beyond the reserved capacity are left out. */
export function placeTrunks(trunks: GroundBuffers["trunks"], frame: CanopyFrame, p: Params): void {
  placeSticks(trunks, sticksOf(frame, p));
}

/** Scratch values for the trunk paths, which run on every frame of a morph and while the veil settles. */
const scratch = { m: new THREE.Matrix4(), q: new THREE.Quaternion(), y: new THREE.Vector3(0, 1, 0), dir: new THREE.Vector3(), mid: new THREE.Vector3(), size: new THREE.Vector3(), away: new THREE.Color(), quiet: new THREE.Color(), quietOf: "" };

/**
 * In the lens the trunks and branches of the other regions step back: `amount` (0..1) of the way to `quiet`.
 * With no region, or an amount of 0, every stick has the trunk colour.
 */
export function tintTrunks(trunks: GroundBuffers["trunks"], region: string | null, amount: number, quiet: string): void {
  const base = trunks.userData.color as THREE.Color;
  if (scratch.quietOf !== quiet) {
    scratch.quiet.set(quiet);
    scratch.quietOf = quiet;
  }
  const away = scratch.away.copy(base).lerp(scratch.quiet, region ? Math.min(1, Math.max(0, amount)) : 0);
  const regions = (trunks.userData.regions ?? []) as string[];
  for (let i = 0; i < trunks.count; i++) trunks.setColorAt(i, region && regions[i] !== region ? away : base);
  if (trunks.instanceColor) trunks.instanceColor.needsUpdate = true;
  // placeSticks gives every stick the trunk colour again only after a tint.
  trunks.userData.tinted = Boolean(region) && amount > 0;
  trunks.userData.colored = trunks.count;
}

function placeSticks(trunks: GroundBuffers["trunks"], sticks: Stick[]) {
  const { m, q, y, dir, mid, size } = scratch;
  const n = Math.min(sticks.length, trunks.instanceMatrix.count);
  const regions = (trunks.userData.regions ??= []) as string[];
  regions.length = n;
  // Colours are written where they are not the trunk colour yet: all of them after a tint, else only new instances.
  const from = trunks.userData.tinted ? 0 : ((trunks.userData.colored as number | undefined) ?? 0);
  for (let i = 0; i < n; i++) {
    const [a, b, r] = sticks[i]!;
    dir.subVectors(b, a);
    const len = dir.length();
    q.setFromUnitVectors(y, dir.normalize());
    m.compose(mid.addVectors(a, b).multiplyScalar(0.5), q, size.set(r, len, r));
    trunks.setMatrixAt(i, m);
    if (i >= from) trunks.setColorAt(i, trunks.userData.color as THREE.Color);
    regions[i] = sticks[i]![3];
  }
  trunks.count = n;
  trunks.userData.tinted = false;
  trunks.userData.colored = Math.max(from, n);
  trunks.instanceMatrix.needsUpdate = true;
  if (trunks.instanceColor && from < n) trunks.instanceColor.needsUpdate = true;
}

export function disposeObject(o: THREE.Object3D): void {
  o.traverse((x) => {
    const any = x as THREE.Object3D & { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
    any.geometry?.dispose();
    if (Array.isArray(any.material)) any.material.forEach((m) => m.dispose());
    else any.material?.dispose();
    x.customDepthMaterial?.dispose();
    // The places and colours of the instances are buffers of their own, freed only by the mesh itself.
    if (x instanceof THREE.InstancedMesh) x.dispose();
  });
}

/** Instanced tubes between pairs of points: one cylinder per segment, with a ball at each joint so bends stay round. */
function tubes(segments: [THREE.Vector3, THREE.Vector3, number][], material: THREE.MeshBasicMaterial): THREE.Group {
  const group = new THREE.Group();
  const sticks = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true), material, Math.max(1, segments.length));
  const balls = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), material, Math.max(1, segments.length * 2));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);
  let n = 0;
  let k = 0;
  for (const [a, b, r] of segments) {
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 1e-6) continue;
    q.setFromUnitVectors(yAxis, dir.normalize());
    m.compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(r, len, r));
    sticks.setMatrixAt(n++, m);
    for (const v of [a, b]) balls.setMatrixAt(k++, m.compose(v, new THREE.Quaternion(), new THREE.Vector3(r, r, r)));
  }
  sticks.count = n;
  balls.count = k;
  sticks.frustumCulled = false;
  balls.frustumCulled = false;
  group.add(sticks, balls);
  return group;
}

export interface UnderBuffers {
  group: THREE.Group;
  footLines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  runner: THREE.MeshBasicMaterial;
  hub: THREE.MeshBasicMaterial;
  /** World position and radius of each placed hub, in the order of `net.hubs`. */
  hubs: { id: string; at: [number, number, number]; r: number }[];
}

/** Below ground (spec 6.2): region footprints, the runners in the corridors, and the hubs on their junctions. */
export function underBuffers(layout: CanopyLayout, net: RhizomeLayout, theme: Theme): UnderBuffers {
  const p = layout.params;
  const groundY = -p.trunk;
  const group = new THREE.Group();
  const fill: number[] = [];
  const outline: number[] = [];
  for (const r of layout.regions) {
    const n = r.poly.length;
    for (let j = 0; j < n; j++) {
      const a = r.poly[j]!;
      const b = r.poly[(j + 1) % n]!;
      fill.push(r.c[0], groundY + 0.03, r.c[1], b[0], groundY + 0.03, b[1], a[0], groundY + 0.03, a[1]);
      outline.push(a[0], groundY + 0.05, a[1], b[0], groundY + 0.05, b[1]);
    }
  }
  const fg = new THREE.BufferGeometry();
  fg.setAttribute("position", new THREE.Float32BufferAttribute(fill, 3));
  group.add(new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: theme.footprint, side: THREE.DoubleSide })));
  const lg = new THREE.BufferGeometry();
  lg.setAttribute("position", new THREE.Float32BufferAttribute(outline, 3));
  const footLines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: theme.ink, transparent: true, opacity: 0 }));
  group.add(footLines);

  const runner = new THREE.MeshBasicMaterial({ color: theme.runner });
  const G = (q: Vec2) => new THREE.Vector3(q[0], groundY + 0.35, q[1]);
  // Thickness grows with the square root of the load, relative to the heaviest strand, so a few busy hubs cannot fill the corridors.
  const maxLoad = Math.max(1e-9, ...net.strands.map((s) => s.load), ...net.roots.map((s) => s.load));
  const segments: [THREE.Vector3, THREE.Vector3, number][] = [
    ...net.strands.map((s): [THREE.Vector3, THREE.Vector3, number] => [G(s.a), G(s.b), 0.2 + 0.8 * Math.sqrt(s.load / maxLoad)]),
    ...net.roots.map((s): [THREE.Vector3, THREE.Vector3, number] => [G(s.a), G(s.b), 0.15 + 0.35 * Math.sqrt(s.load / maxLoad)]),
  ];
  group.add(tubes(segments, runner));

  const hub = new THREE.MeshBasicMaterial({ color: theme.ink });
  const maxWeight = Math.max(1e-9, ...net.hubs.map((h) => h.weight));
  const hubs = net.hubs.map((h) => {
    const r = 0.9 + 1.6 * Math.sqrt(h.weight / maxWeight);
    return { id: h.id, at: [h.at[0], groundY + r * 0.7, h.at[1]] as [number, number, number], r };
  });
  const tubers = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 18, 12), hub, Math.max(1, hubs.length));
  const m = new THREE.Matrix4();
  hubs.forEach((h, i) => tubers.setMatrixAt(i, m.compose(new THREE.Vector3(...h.at), new THREE.Quaternion(), new THREE.Vector3(h.r, h.r, h.r))));
  tubers.count = hubs.length;
  tubers.frustumCulled = false;
  group.add(tubers);
  return { group, footLines, runner, hub, hubs };
}

/** The routes of the selected node's links: polylines in world space drawn as thin tubes. */
export function routeBuffers(routes: [number, number, number][][], color: string, radius = 0.42): THREE.Group {
  const segments: [THREE.Vector3, THREE.Vector3, number][] = [];
  for (const pts of routes) for (let i = 0; i + 1 < pts.length; i++) segments.push([new THREE.Vector3(...pts[i]!), new THREE.Vector3(...pts[i + 1]!), radius]);
  return tubes(segments, new THREE.MeshBasicMaterial({ color }));
}
