// SPDX-License-Identifier: MIT
//
// Rims: a marked leaf gets a rim instance of its own, and nodes that only change colour or rim keep their places.

import { describe, expect, it } from "vitest";
import { checkGuarantees, layoutCanopy } from "../src/index.js";
import { leafBuffers, samePlaces } from "../src/three/mesh.js";
import { DEFAULT_THEME } from "../src/three/theme.js";
import { grove, measure } from "./fixtures/grove.js";

describe("rims", () => {
  const data = grove(7);
  const marked = data.nodes.map((n, i) => (i % 5 === 0 ? { ...n, rim: "#FF2E52", color: "#1A1216" } : n));

  it("a rim changes nothing in the layout, and every marked leaf that is drawn gets one rim instance", () => {
    const plain = layoutCanopy(data, { width: 1112, height: 792 }, measure);
    const layout = layoutCanopy({ ...data, nodes: marked }, { width: 1112, height: 792 }, measure);
    expect(layout.tufts.map((t) => t.leaves)).toEqual(plain.tufts.map((t) => t.leaves));
    expect(checkGuarantees(layout)).toEqual([]);
    const set = leafBuffers(layout, new Map(marked.map((n) => [n.id, n])), DEFAULT_THEME);
    const rims = [...set.refs.values()].filter((r) => r.rim);
    expect(rims.length).toBe([...set.refs.values()].filter((r) => r.node.rim).length);
    expect(rims.length).toBeGreaterThan(0);
    const count = Object.entries(set.meshes).filter(([key]) => key.startsWith("rim:")).reduce((sum, [, m]) => sum + m.count, 0);
    expect(count).toBe(rims.length);
  });

  it("only colour and rim may differ between node lists that keep their places", () => {
    expect(samePlaces(data.nodes, marked)).toBe(true);
    expect(samePlaces(data.nodes, data.nodes.slice(1))).toBe(false);
    expect(samePlaces(data.nodes, data.nodes.map((n, i) => (i === 0 ? { ...n, state: "fallen" as const } : n)))).toBe(false);
  });
});
