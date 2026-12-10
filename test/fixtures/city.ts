// SPDX-License-Identifier: MIT
//
// Groves with a city on them: the sample grove with buildings on some of its quarters, and a large one for
// scale. Seeded and made up, like the grove itself.

import type { HubInput, NodeInput, RegionInput } from "../../src/index.js";
import { BUILDING_FORMS, seeded } from "../../src/index.js";
import { HUB_NAMES, grove } from "./grove.js";

const BLOCK_NAMES = ["drafts", "notes", "plans", "lists", "letters", "sketches", "logs", "ideas", "fixes", "howto", "links", "specs", "tests", "audits", "trials", "minutes", "orders", "quotes", "terms", "sources"];

/** A seeded shuffle (Fisher-Yates) of a copy of the list. */
function shuffled<T>(list: readonly T[], rnd: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Districts whose quarters get buildings in the sample grove. The others stay as they are. */
const BUILT = new Set(["home", "studio", "library", "workshop", "garden"]);
/** In this district the buildings ask for their form, each form in turn; everywhere else the node count decides. */
export const HINTED = "studio";
/** One quarter with many small buildings, one with a single huge one. */
export const MANY_SMALL = "library/archive";
export const ONE_HUGE = "workshop/tools";

/**
 * The sample grove with a city: in five districts most notes of a quarter move onto two to six buildings, the
 * rest stay on the quarter. Node ids are those of `grove(seed, scale)`; only their `region` changes. Every
 * building form appears: by node count, and by hint in one district.
 */
export function cityGrove(seed = 7, scale = 1): { regions: RegionInput[]; nodes: NodeInput[]; hubs: HubInput[] } {
  const base = grove(seed, scale);
  const rnd = seeded(seed * 17 + 3);
  const regions = [...base.regions];
  const home = new Map<string, string>();
  const quarters = base.regions.filter((r) => r.parent && BUILT.has(r.parent));
  for (const q of quarters) {
    const mine = base.nodes.filter((n) => n.region === q.id);
    const count = q.id === ONE_HUGE ? 1 : q.id === MANY_SMALL ? Math.min(24, Math.max(3, Math.floor(mine.length / 3))) : 2 + Math.floor(rnd() * 5);
    const names = shuffled(BLOCK_NAMES, rnd);
    const ids = Array.from({ length: count }, (_, k) => {
      const name = k < names.length ? names[k]! : `${names[k % names.length]!} ${Math.floor(k / names.length) + 1}`;
      const id = `${q.id}/${name}`;
      regions.push({ id, parent: q.id, label: name, ...(q.parent === HINTED ? { form: BUILDING_FORMS[k % BUILDING_FORMS.length]! } : {}) });
      return id;
    });
    // Uneven sizes: a few large buildings and a tail of small ones.
    const pull = ids.map(() => 0.3 + rnd() ** 2 * 2);
    const sum = pull.reduce((s, x) => s + x, 0);
    for (const n of mine) {
      // On the quarter with one huge building everything moves; elsewhere about a fifth stays on the quarter.
      if (q.id !== ONE_HUGE && rnd() < 0.2) continue;
      let x = rnd() * sum;
      let k = 0;
      while (k < ids.length - 1 && x > pull[k]!) x -= pull[k++]!;
      home.set(n.id, ids[k]!);
    }
  }
  return { regions, nodes: base.nodes.map((n) => (home.has(n.id) ? { ...n, region: home.get(n.id)! } : n)), hubs: base.hubs };
}

const DISTRICTS = ["harbour", "old town", "market", "mill", "heights", "garden row", "station", "quarry", "riverside", "campus", "foundry", "meadow"];
const QUARTERS = ["letters", "accounts", "repairs", "recipes", "journeys", "people", "tools", "reading"];
const LEAF_COLORS = ["#C81040", "#FF2E52", "#FF8FAB", "#FF8FAB", "#FFC2D3"];

/** A large grove: 12 districts, 60 quarters, 300 buildings and about 5000 nodes, a tenth of them on the quarters themselves. */
export function bigCity(seed = 7, total = 5000): { regions: RegionInput[]; nodes: NodeInput[]; hubs: HubInput[] } {
  const rnd = seeded(seed * 13 + 5);
  const regions: RegionInput[] = [];
  const nodes: NodeInput[] = [];
  const slots: { id: string; label: string; pull: number }[] = [];
  for (const d of DISTRICTS) {
    regions.push({ id: d, parent: null, label: d });
    const names = shuffled(QUARTERS, rnd).slice(0, 5);
    for (const q of names) {
      const qid = `${d}/${q}`;
      regions.push({ id: qid, parent: d, label: q });
      slots.push({ id: qid, label: q, pull: 0.5 + rnd() * 2.2 });
      const blocks = shuffled(BLOCK_NAMES, rnd).slice(0, 5);
      for (const b of blocks) {
        regions.push({ id: `${qid}/${b}`, parent: qid, label: b });
        slots.push({ id: `${qid}/${b}`, label: b, pull: (0.2 + rnd() ** 2 * 3) * 4.2 });
      }
    }
  }
  const sum = slots.reduce((s, x) => s + x.pull, 0);
  for (const s of slots) {
    const m = Math.max(1, Math.round((total * s.pull) / sum));
    for (let i = 0; i < m; i++) {
      const x = rnd();
      const shape = x < 0.2 ? "diamond" : x < 0.28 ? "seed" : "leaf";
      const color = shape === "diamond" ? "#B9AEB2" : shape === "seed" ? "#1A1216" : LEAF_COLORS[Math.floor(rnd() * LEAF_COLORS.length)]!;
      nodes.push({ id: `${s.id}#${i}`, region: s.id, shape, color, rank: rnd() ** 1.6, t: rnd(), label: `${s.label} note ${i}` });
    }
  }
  const counts = new Map<string, number>();
  for (const n of nodes) counts.set(n.region.split("/")[0]!, (counts.get(n.region.split("/")[0]!) ?? 0) + 1);
  for (const r of regions) if (!r.parent) r.caption = `${counts.get(r.id) ?? 0} notes`;
  const hubs: HubInput[] = HUB_NAMES.map((nm) => {
    const touch = new Set<string>();
    const k = 2 + Math.floor(rnd() * 4);
    while (touch.size < k) touch.add(DISTRICTS[Math.floor(rnd() * DISTRICTS.length)]!);
    return { id: `hub:${nm}`, label: nm, regions: [...touch], weight: 3 + Math.floor(rnd() * 30) };
  });
  return { regions, nodes, hubs };
}
