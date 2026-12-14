// SPDX-License-Identifier: MIT
//
// A crowded memory for the layout tests: many regions, several of them with a long name and next to nothing
// inside. Made up, like the grove.

import type { NodeInput, RegionInput, Viewport } from "../../src/index.js";

/** Name and number of notes: six regions that hold the memory, and sixteen that are little more than a name. */
export const SCOPES: [string, number][] = [
  ["profile", 145],
  ["shiftbloom", 209],
  ["cobalt", 159],
  ["rhizome", 139],
  ["harbor", 100],
  ["stem", 98],
  ["trelliswork", 10],
  ["va-dispatcher", 7],
  ["drop", 6],
  ["convert", 5],
  ["int-websiteapplication", 5],
  ["leaf", 4],
  ["int-website-application", 4],
  ["petal", 3],
  ["grow", 3],
  ["cobalt-desktop-theme", 1],
  ["int-geoengine", 1],
  ["trelliswork-it", 1],
  ["local-dev-environment", 0],
  ["int-recruiting-notes", 0],
  ["e2e-probe", 2],
  ["upstart", 3],
];

export function memory(scopes: [string, number][]): { regions: RegionInput[]; nodes: NodeInput[] } {
  const regions: RegionInput[] = [];
  const nodes: NodeInput[] = [];
  for (const [name, count] of scopes) {
    regions.push({ id: name, parent: null, label: name, caption: `${count} ${count === 1 ? "note" : "notes"}`, pin: name === "profile" });
    const topics = count >= 40 ? 5 : count >= 12 ? 2 : 0;
    for (let t = 0; t < topics; t++) regions.push({ id: `${name}/${t}`, parent: name, label: `topic ${t + 1}` });
    // Every region holds at least one node, also the ones without a note.
    const total = Math.max(1, count) + Math.ceil(count / 6);
    for (let i = 0; i < total; i++) nodes.push({ id: `${name}#${i}`, region: topics && i % 3 ? `${name}/${i % topics}` : name, label: `${name} note ${i}`, rank: 0.5 });
  }
  return { regions, nodes };
}

/** A wide desktop window with a side panel and a header. */
export const DESKTOP: Viewport = { width: 2228, height: 1180, inset: { top: 92, right: 16, bottom: 16, left: 312 } };

/** A laptop window with the same panels: here the overview already folds half of the regions. */
export const LAPTOP: Viewport = { width: 1440, height: 900, inset: { top: 92, right: 16, bottom: 16, left: 312 } };
