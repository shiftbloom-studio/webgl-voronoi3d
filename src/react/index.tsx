"use client";

// SPDX-License-Identifier: MIT
//
// <Voronoi3D>: a thin React wrapper over createCanopy. Every stateful prop works controlled
// (pass the value and its onChange) or uncontrolled (pass a default, or nothing).

import { type JSX, type ReactNode, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Violation } from "../core/check.js";
import type { Vec2 } from "../core/geometry.js";
import type { CanopyFrame } from "../core/morph.js";
import type { FloorsLayout } from "../core/floors.js";
import type { MetroLayout } from "../core/metro.js";
import type { RhizomeLayout } from "../core/rhizome.js";
import type { CanopyLayout, FloorInput, HubInput, Inset, LinkInput, Measure, NodeInput, Params, RegionInput } from "../core/types.js";
import { type Canopy, type CanopyHit, type Highlight, createCanopy } from "../three/canopy.js";
import type { Strings, Theme, ThemeInput } from "../three/theme.js";
import type { View } from "../three/view.js";
import { TIP_GAP, tipPlace } from "./tip.js";

export type { CanopyHit, Highlight, Strings, Theme, ThemeInput, View };

export interface Voronoi3DHandle {
  flyTo(id: string): void;
  resetView(): void;
  checkGuarantees(): Violation[];
  setView(view: Partial<View>, animate?: boolean): void;
  /** Screen position (px, relative to the component) of a node, region, topic or hub. */
  screenOf(id: string): { x: number; y: number } | null;
  readonly view: View | null;
  readonly layout: CanopyLayout | null;
  /** What is drawn right now: mid-morph the frame on its way, else the layout as a frame. */
  readonly frame: CanopyFrame | null;
  readonly rhizome: RhizomeLayout | null;
  /** The metro below ground; null when `underground` is "runners". */
  readonly metro: MetroLayout | null;
  /** The floor being read, and every floor's layout; null without floors. */
  readonly floor: string | null;
  readonly floors: FloorsLayout | null;
}

export interface Voronoi3DProps {
  regions: RegionInput[];
  nodes: NodeInput[];
  hubs?: HubInput[];
  links?: LinkInput[];
  /** Floors, from the lowest to the highest; nodes name theirs with `floor`. */
  floors?: FloorInput[];
  /** The floor being read, by id. */
  floor?: string | null;
  defaultFloor?: string | null;
  onFloorChange?: (id: string) => void;
  /** Below ground: "metro" (default with `hubs` or `floors`) or "runners". */
  underground?: "metro" | "runners";
  /** Metro: how many hubs get a line of their own. Default 14. */
  metroLines?: number;
  selected?: string | null;
  defaultSelected?: string | null;
  onSelect?: (hit: CanopyHit | null) => void;
  focus?: string | null;
  defaultFocus?: string | null;
  onFocusChange?: (id: string | null) => void;
  highlight?: Highlight;
  /** Depth dial, 0 (canopy) to 1 (below ground). Bind your own range input to it; `d` toggles it on the canvas. */
  depth?: number;
  defaultDepth?: number;
  onDepthChange?: (depth: number) => void;
  /** Time dial: nodes with `t` above it are not grown yet; null shows all. Bind your own range input to it. */
  time?: number | null;
  view?: Partial<View>;
  defaultView?: Partial<View>;
  onViewChange?: (view: View) => void;
  inset?: Inset;
  theme?: ThemeInput;
  strings?: Partial<Strings>;
  reducedMotion?: boolean | "auto";
  showOutline?: boolean;
  measure?: Measure;
  params?: Partial<Params>;
  /** Where the regions stood on an earlier visit, as `onSitesChange` gave them. Read once, on mount. */
  sites?: Record<string, Vec2>;
  /** The overview was laid out: the places of its regions, to keep for the next visit. */
  onSitesChange?: (sites: Record<string, Vec2>) => void;
  renderTooltip?: (hit: CanopyHit) => ReactNode;
  className?: string;
  ref?: Ref<Voronoi3DHandle>;
}

export function Voronoi3D(props: Voronoi3DProps): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const canopy = useRef<Canopy | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [tip, setTip] = useState<{ hit: CanopyHit; x: number; y: number } | null>(null);
  const tipBox = useRef<HTMLDivElement>(null);

  // The tooltip opens below and to the right of the pointer. Where it would be cut by the right or bottom edge
  // it flips to the other side, and it never leaves the view.
  useLayoutEffect(() => {
    const box = tipBox.current;
    const el = host.current;
    if (!box || !el || !tip) return;
    const at = tipPlace(tip.x, tip.y, box.offsetWidth, box.offsetHeight, el.clientWidth, el.clientHeight);
    box.style.left = `${at.left}px`;
    box.style.top = `${at.top}px`;
  });

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const p = latest.current;
    const c = createCanopy(el, {
      regions: p.regions,
      nodes: p.nodes,
      hubs: p.hubs,
      links: p.links,
      floors: p.floors,
      floor: p.floor !== undefined ? p.floor : (p.defaultFloor ?? null),
      underground: p.underground,
      metroLines: p.metroLines,
      onFloorChange: (id) => latest.current.onFloorChange?.(id),
      selected: p.selected !== undefined ? p.selected : (p.defaultSelected ?? null),
      focus: p.focus !== undefined ? p.focus : (p.defaultFocus ?? null),
      highlight: p.highlight ?? null,
      depth: p.depth ?? p.defaultDepth ?? 0,
      time: p.time ?? null,
      view: p.view ?? p.defaultView,
      inset: p.inset,
      theme: p.theme,
      strings: p.strings,
      reducedMotion: p.reducedMotion ?? "auto",
      showOutline: p.showOutline,
      measure: p.measure,
      params: p.params,
      sites: p.sites,
      onSitesChange: (sites) => latest.current.onSitesChange?.(sites),
      onSelect: (hit) => latest.current.onSelect?.(hit),
      onFocusChange: (id) => latest.current.onFocusChange?.(id),
      onDepthChange: (d) => latest.current.onDepthChange?.(d),
      onViewChange: (v) => latest.current.onViewChange?.(v),
      onHover: (hit, at) => setTip(hit && at && latest.current.renderTooltip ? { hit, ...at } : null),
    });
    canopy.current = c;
    return () => {
      c.dispose();
      canopy.current = null;
    };
  }, []);

  // Controlled props win: after every render the canopy is told the current values.
  useEffect(() => {
    canopy.current?.update({
      regions: props.regions,
      nodes: props.nodes,
      hubs: props.hubs,
      links: props.links,
      floors: props.floors,
      underground: props.underground,
      metroLines: props.metroLines,
      highlight: props.highlight ?? null,
      time: props.time ?? null,
      inset: props.inset,
      theme: props.theme,
      strings: props.strings,
      reducedMotion: props.reducedMotion ?? "auto",
      showOutline: props.showOutline,
      measure: props.measure,
      params: props.params,
      ...(props.selected !== undefined ? { selected: props.selected } : {}),
      ...(props.floor !== undefined ? { floor: props.floor } : {}),
      ...(props.focus !== undefined ? { focus: props.focus } : {}),
      ...(props.depth !== undefined ? { depth: props.depth } : {}),
      ...(props.view ? { view: props.view } : {}),
    });
  });

  useImperativeHandle(
    props.ref,
    () => ({
      flyTo: (id) => canopy.current?.flyTo(id),
      resetView: () => canopy.current?.resetView(),
      checkGuarantees: () => canopy.current?.checkGuarantees() ?? [],
      setView: (v, animate) => canopy.current?.setView(v, animate),
      screenOf: (id) => canopy.current?.screenOf(id) ?? null,
      get view() {
        return canopy.current?.view ?? null;
      },
      get frame() {
        return canopy.current?.frame ?? null;
      },
      get layout() {
        return canopy.current?.layout ?? null;
      },
      get metro() {
        return canopy.current?.metro ?? null;
      },
      get floor() {
        return canopy.current?.floor ?? null;
      },
      get floors() {
        return canopy.current?.floors ?? null;
      },
      get rhizome() {
        return canopy.current?.rhizome ?? null;
      },
    }),
    [],
  );

  return (
    <div ref={host} className={props.className} style={{ position: "relative", width: "100%", height: "100%" }}>
      {tip && props.renderTooltip ? (
        <div ref={tipBox} style={{ position: "absolute", left: tip.x + TIP_GAP, top: tip.y + TIP_GAP, pointerEvents: "none", zIndex: 1 }}>
          {props.renderTooltip(tip.hit)}
        </div>
      ) : null}
    </div>
  );
}

/** The imperative handle as a hook: `const [ref, api] = useVoronoi3D()`, then `<Voronoi3D ref={ref} />`. */
export function useVoronoi3D(): [Ref<Voronoi3DHandle>, () => Voronoi3DHandle | null] {
  const ref = useRef<Voronoi3DHandle>(null);
  return [ref, () => ref.current];
}
