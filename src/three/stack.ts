// SPDX-License-Identifier: MIT
//
// The other floors. The floor being read is the solid canopy at height 0; every other floor is a veil at its own
// height. Floors above are painted behind the solid one: they show where they reach past it, and never lie over
// anything on it.

import * as THREE from "three";
import type { FloorsLayout } from "../core/floors.js";
import { frameOf } from "../core/morph.js";
import type { NodeInput } from "../core/types.js";
import { type CrownBuffers, type GroundBuffers, type LeafBuffers, crownBuffers, fadeCrown, leafBuffers, trunksOf } from "./mesh.js";
import type { Theme } from "./theme.js";

export interface Veil {
  group: THREE.Group;
  crown: CrownBuffers;
  leaves: LeafBuffers;
  trunks: GroundBuffers["trunks"];
}

/** Paint order of the veils: before everything the solid floor draws translucent. */
const FIRST = -100;

export function veilBuffers(floors: FloorsLayout, nodes: Map<string, NodeInput>, theme: Theme): Veil[] {
  return floors.floors.map((layout, i) => {
    const frame = frameOf(layout);
    const crown = crownBuffers(frame, layout.params, theme);
    crown.mesh.receiveShadow = true;
    // Fallen leaves lie on the ground, which belongs to no floor: only the floor being read draws them.
    const leaves = leafBuffers({ ...layout, tufts: layout.tufts.map(standing(nodes)), buildings: layout.buildings.map(standing(nodes)) }, nodes, theme);
    const trunks = trunksOf(frame, layout.params, theme, 0, true);
    const group = new THREE.Group();
    group.add(crown.mesh, crown.lines, trunks, ...Object.values(leaves.meshes));
    crown.lines.renderOrder = FIRST + i * 6 + 3;
    for (const m of Object.values(leaves.meshes)) m.renderOrder = FIRST + i * 6 + 4;
    trunks.renderOrder = FIRST + i * 6 - 1;
    return { group, crown, leaves, trunks };
  });
}

const standing =
  (nodes: Map<string, NodeInput>) =>
  <T extends { leaves: { node: string }[] }>(on: T): T => ({ ...on, leaves: on.leaves.filter((l) => nodes.get(l.node)?.state !== "fallen") });

/**
 * Puts a veil at its height over (or under) the solid floor and gives it its opacity. `steps` is how many floors
 * it is above the solid one.
 */
export function placeVeil(v: Veil, index: number, steps: number, floorHeight: number, opacity: number, quiet: string): void {
  v.group.visible = steps !== 0 && opacity > 0.004;
  if (!v.group.visible) return;
  v.group.position.y = steps * floorHeight;
  fadeCrown(v.crown, Math.min(opacity, 0.998), FIRST + index * 6, 0);
  v.crown.lines.material.opacity = 0.2 * opacity;
  v.leaves.material.transparent = true;
  v.leaves.material.depthWrite = false;
  v.leaves.material.opacity = opacity;
  const t = v.trunks.material;
  t.transparent = true;
  t.opacity = opacity * 0.6;
  t.color.set("#ffffff").lerp(new THREE.Color(quiet), 0.2);
  // Floors above are pushed to the far end of the depth range, the lower one in front of the higher.
  const near = steps > 0 ? Math.min(0.98, 0.9 + 0.01 * steps) : 0;
  const far = steps > 0 ? near + 0.01 : 1;
  v.group.traverse((o) => {
    o.onBeforeRender = (r) => r.getContext().depthRange(near, far);
    o.onAfterRender = (r) => r.getContext().depthRange(0, 1);
  });
}
