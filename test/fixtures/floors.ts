// SPDX-License-Identifier: MIT
//
// The sample city on three floors: its notes, summaries of them above, key statements on top, all linked to what
// they were made from, and many shared things below. Seeded and made up.

import type { FloorInput, HubInput, LinkInput, NodeInput, RegionInput } from "../../src/index.js";
import { seeded } from "../../src/index.js";
import { bigCity, cityGrove } from "./city.js";
import { HUB_NAMES } from "./grove.js";

const MORE = ["Ada", "Jonas", "Mira", "Tomek", "Lena", "Priya", "Oskar", "Nils", "postgres", "figma", "docker", "terraform", "invoices", "hiring", "roadmap", "onboarding", "security", "design review", "search index", "newsletter", "support", "backups weekly", "the move", "budget 2027"];

export interface Floored {
  regions: RegionInput[];
  nodes: NodeInput[];
  hubs: HubInput[];
  links: LinkInput[];
  floors: FloorInput[];
}

export function flooredCity(seed = 7, { big = false, hubs: hubCount = 36, links: linkCount = 6000 } = {}): Floored {
  const base = big ? bigCity(seed) : cityGrove(seed);
  const rnd = seeded(seed * 101 + 5);
  const parent = new Map(base.regions.map((r) => [r.id, r.parent ?? null]));
  const level = (id: string): number => (parent.get(id) ? 1 + level(parent.get(id)!) : 0);
  const topic = (id: string): string => (level(id) > 1 ? topic(parent.get(id)!) : id);
  const top = (id: string): string => (parent.get(id) ? top(parent.get(id)!) : id);
  const nodes: NodeInput[] = base.nodes.map((n) => ({ ...n, floor: "notes" }));
  const links: LinkInput[] = [];
  const byTopic = new Map<string, NodeInput[]>();
  for (const n of nodes) (byTopic.get(topic(n.region)) ?? byTopic.set(topic(n.region), []).get(topic(n.region))!).push(n);
  const topics = [...byTopic.keys()];
  const summaries: NodeInput[] = [];
  for (const [t, list] of byTopic) {
    const count = Math.max(1, Math.round(list.length / 11));
    for (let i = 0; i < count; i++) {
      const s: NodeInput = { id: `${t}~s${i}`, region: t, floor: "summaries", label: `summary ${i + 1} of ${t}`, rank: 0.4 + rnd() * 0.6, color: rnd() < 0.3 ? "#C81040" : "#FF8FAB", t: rnd() };
      summaries.push(s);
      for (let k = i; k < list.length; k += count) links.push({ source: s.id, target: list[k]!.id, kind: "from" });
    }
  }
  const statements: NodeInput[] = [];
  summaries.forEach((s, i) => {
    if (i % 5 !== 0) return;
    const k: NodeInput = { id: `${s.region}~k${i}`, region: s.region, floor: "statements", label: `what holds in ${s.region}`, rank: 1, color: "#FF2E52", t: rnd() };
    statements.push(k);
    for (const q of summaries.slice(i, i + 5)) if (top(q.region) === top(k.region)) links.push({ source: k.id, target: q.id, kind: "from" });
  });
  const names = [...HUB_NAMES, ...MORE];
  const hubs: HubInput[] = [];
  for (let i = 0; i < hubCount; i++) {
    const pull = 1 / (1 + i * 0.35);
    const reach = Math.min(topics.length, 3 + Math.floor(rnd() * 7 * (0.5 + pull)));
    const at = Array.from({ length: reach }, () => topics[Math.floor(rnd() * topics.length)]!);
    const id = `hub:${i}`;
    hubs.push({ id, label: names[i] ?? `thing ${i + 1}`, regions: [...new Set(at)] });
    const own = Math.max(reach, Math.round((linkCount * 0.7 * pull) / (Math.log(1 + hubCount * 0.35) / 0.35 + 1)));
    for (let k = 0; k < own; k++) {
      const pool = byTopic.get(at[k % at.length]!)!;
      links.push({ source: id, target: pool[Math.floor(rnd() * pool.length)]!.id, kind: "mentions" });
    }
  }
  for (let i = 0; i < linkCount * 0.3; i++) links.push({ source: nodes[Math.floor(rnd() * nodes.length)]!.id, target: nodes[Math.floor(rnd() * nodes.length)]!.id, kind: "related" });
  const captions = (list: NodeInput[], one: string, many: string) => {
    const n = new Map<string, number>();
    for (const x of list) n.set(top(x.region), (n.get(top(x.region)) ?? 0) + 1);
    return Object.fromEntries(base.regions.filter((r) => !r.parent).map((r) => [r.id, `${n.get(r.id) ?? 0} ${n.get(r.id) === 1 ? one : many}`]));
  };
  return {
    regions: base.regions,
    nodes: [...nodes, ...summaries, ...statements],
    hubs,
    links,
    floors: [
      { id: "notes", label: "Notes", caption: `${nodes.length} notes`, captions: captions(nodes, "note", "notes") },
      { id: "summaries", label: "Summaries", caption: `${summaries.length} summaries`, captions: captions(summaries, "summary", "summaries") },
      { id: "statements", label: "Key statements", caption: `${statements.length} statements`, captions: captions(statements, "statement", "statements") },
    ],
  };
}
