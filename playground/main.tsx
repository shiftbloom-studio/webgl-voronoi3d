// SPDX-License-Identifier: MIT
//
// Playground with the seeded sample grove and its city. ?vanilla=1 mounts createCanopy directly instead of the React
// component, ?city=0 shows the grove without buildings, ?big=1 the large grove (about 5000 notes on 300 buildings),
// ?forms=1 one building of each form, ?dense=1 a large district with long names (the hard case for the lens),
// ?crowded=1 many regions, most of them little more than a long name,
// ?mixed=1 districts with a few topics each, some with buildings, and notes on the districts themselves,
// ?floors=1 the city on three floors with many links below it, ?floors=big the large grove on floors with 100,000 links,
// ?under=runners the hubs as runners instead of the metro,
// ?notes=long the same notes with labels as long as a sentence.

import { useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Canopy } from "../src/three/index.js";
import { createCanopy } from "../src/three/index.js";
import { Voronoi3D, type Voronoi3DHandle } from "../src/react/index.js";
import { bigCity, cityGrove, denseCity, formsSheet, mixedCity } from "../test/fixtures/city.js";
import { flooredCity } from "../test/fixtures/floors.js";
import { SCOPES, memory } from "../test/fixtures/crowded.js";
import { grove, groveLinks } from "../test/fixtures/grove.js";

const qs = new URLSearchParams(location.search);
const seed = Number(qs.get("seed") ?? 7);
const scale = Number(qs.get("scale") ?? 1);
const floored = qs.get("floors") === "1" ? flooredCity(seed) : qs.get("floors") === "big" ? flooredCity(seed, { big: true, hubs: 400, links: 100_000 }) : null;
const sample = floored ?? (qs.get("forms") === "1" ? formsSheet(seed) : qs.get("crowded") === "1" ? { ...memory(SCOPES), hubs: [] } : qs.get("mixed") === "1" ? mixedCity() : qs.get("dense") === "1" ? denseCity(seed) : qs.get("big") === "1" ? bigCity(seed) : qs.get("city") === "0" ? grove(seed, scale) : cityGrove(seed, scale));
// ?notes=long gives every note a label as long as a sentence, as notes in a real memory have.
const long = qs.get("notes") === "long";
// Every 14th note was replaced: it lies on the ground as leaf litter.
const data = {
  ...sample,
  nodes: sample.nodes.map((n, i) => ({ ...n, ...(long ? { label: `${n.label ?? n.id}: what was agreed on it, and what is still open` } : {}), ...(i % 14 === 5 ? { state: "fallen" as const } : {}) })),
};
const links = floored?.links ?? groveLinks(data, seed);
const underground = qs.get("under") === "runners" ? "runners" : "metro";
const view = { azimuth: Number(qs.get("az") ?? -35) * (Math.PI / 180), tilt: Number(qs.get("tilt") ?? 46) * (Math.PI / 180) };
const reducedMotion = qs.get("motion") === "0";

declare global {
  interface Window {
    __data?: typeof data;
    __canopy?: Pick<Canopy, "checkGuarantees" | "flyTo" | "resetView" | "setView" | "screenOf" | "layout" | "frame" | "view" | "rhizome" | "metro" | "floor" | "floors"> | Voronoi3DHandle;
  }
}

window.__data = data;

function App() {
  const ref = useRef<Voronoi3DHandle>(null);
  const [focus, setFocus] = useState<string | null>(qs.get("focus"));
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [outline, setOutline] = useState(false);
  const [floor, setFloor] = useState(qs.get("floor"));
  const [depth, setDepth] = useState(Number(qs.get("depth") ?? 0));
  const [time, setTime] = useState(qs.has("time") ? Number(qs.get("time")) : 1);
  // Weighted hits (a Map) let the canopy open where the answers are; ?weights=0 passes plain ids (a Set), which only dims.
  const highlight = useMemo(() => {
    const q = query.trim();
    if (!q) return null;
    const ids = data.nodes.filter((n) => n.label?.includes(q)).map((n) => n.id);
    return qs.get("weights") === "0" ? new Set(ids) : new Map(ids.map((id) => [id, 1]));
  }, [query]);
  return (
    <>
      <Voronoi3D
        ref={(h) => {
          ref.current = h;
          if (h) window.__canopy = h;
        }}
        regions={data.regions}
        nodes={data.nodes}
        hubs={data.hubs}
        links={links}
        floors={floored?.floors}
        floor={floor}
        onFloorChange={setFloor}
        underground={underground}
        depth={depth}
        onDepthChange={setDepth}
        time={time >= 1 ? null : time}
        focus={focus}
        onFocusChange={setFocus}
        selected={selected}
        onSelect={(hit) => setSelected(hit?.id ?? null)}
        highlight={highlight}
        defaultView={view}
        params={qs.get("forms") === "1" ? { blockHeight: 40 } : undefined}
        reducedMotion={reducedMotion}
        showOutline={outline}
        inset={outline ? { top: 0, right: 0, bottom: 0, left: 284 } : undefined}
        renderTooltip={(hit) => (
          <div className="tip">
            {hit.type === "node"
              ? (data.nodes.find((n) => n.id === hit.id)?.label ?? hit.id)
              : hit.type === "hub"
                ? (data.hubs.find((h) => h.id === hit.id)?.label ?? hit.id)
                : (data.regions.find((r) => r.id === hit.id)?.label ?? hit.id)}
          </div>
        )}
      />
      <div className="bar">
        <input type="search" placeholder="search notes" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search notes" />
        <button type="button" onClick={() => setFocus(null)} disabled={!focus}>
          overview
        </button>
        <label>
          depth <input type="range" min={0} max={1} step={0.01} value={depth} onChange={(e) => setDepth(Number(e.target.value))} aria-label="Depth" />
        </label>
        <label>
          time <input type="range" min={0} max={1} step={0.01} value={time} onChange={(e) => setTime(Number(e.target.value))} aria-label="Time" />
        </label>
        <label>
          <input type="checkbox" checked={outline} onChange={(e) => setOutline(e.target.checked)} /> outline
        </label>
      </div>
    </>
  );
}

const app = document.getElementById("app")!;
if (qs.get("vanilla") === "1") {
  const c = createCanopy(app, { regions: data.regions, nodes: data.nodes, hubs: data.hubs, links, floors: floored?.floors, floor: qs.get("floor"), underground, view, reducedMotion, focus: qs.get("focus"), depth: Number(qs.get("depth") ?? 0) });
  window.__canopy = c;
} else {
  createRoot(app).render(<App />);
}
