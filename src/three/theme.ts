// SPDX-License-Identifier: MIT

import type { LabelRole, Measure } from "../core/types.js";

export interface Theme {
  paper: string;
  /** Four crown tones; neighbouring regions never share one. */
  tones: [string, string, string, string];
  skirt: string;
  plate: string;
  heart: string;
  ink: string;
  accent: string;
  runner: string;
  trunk: string;
  ground: string;
  /** Region footprints on the ground. */
  footprint: string;
  /** Hubs seen from above, through the gaps (they turn to ink below ground). */
  hubFaint: string;
  /** Colours of the metro lines below ground, heaviest line first; they repeat when there are more lines. A hub's own `color` wins. */
  lines: string[];
  /** Default leaf colour for nodes without `color`. */
  leaf: string;
  /** Ridge roofs of buildings. Default: the skirt tinted with the runner colour. */
  roof?: string;
  /** Walls of buildings. Default: the skirt shaded towards the trunk colour. */
  wall?: string;
  /** The sky light, the sun and the shadows it casts. */
  light: Light;
  /** CSS font shorthand per label role, e.g. "600 14px 'General Sans', sans-serif". */
  fonts: Record<Exclude<LabelRole, "building">, string> & {
    /** Names of buildings (regions on the third level). Default: the topic font you set; without one, the default topic font one step smaller. */
    building?: string;
  };
}

export interface Light {
  /** Hemisphere light: colour from above, colour from below, and its strength. */
  sky: string;
  ground: string;
  skyIntensity: number;
  /** The directional sun that casts the shadows. */
  sun: string;
  sunIntensity: number;
  /** Darkness of the shadow on the ground, 0..1; 0 turns cast shadows off. */
  shadow: number;
}

/** A theme as callers pass it: every key optional, fonts and light merged key by key over the defaults. */
export type ThemeInput = Omit<Partial<Theme>, "fonts" | "light"> & { fonts?: Partial<Theme["fonts"]>; light?: Partial<Light> };

export interface Strings {
  /** Accessible name of the whole view. */
  label: string;
  /** Spoken when a region is focused or stepped to. */
  regionSummary: (label: string, count: number, topics: number) => string;
  /** Spoken when a node is selected. */
  nodeSummary: (label: string, region: string) => string;
  /** Caption suffix on a title with search hits. */
  hits: (n: number) => string;
  /** Label of the group region that collects small regions on narrow viewports. */
  more: (n: number) => string;
  /** Name of the quarter that takes a region's own nodes next to quarters with buildings. Default: "other". */
  rest?: string;
  overview: string;
  /** Spoken when a hub is selected. */
  hubSummary: (label: string, regions: number) => string;
  /** The outline tree's group of hubs below ground. */
  belowGround: string;
  /** Below the name of the underground in the floor switch. */
  linkCount: (n: number) => string;
  /** Accessible name of the floor switch. */
  floors: string;
  /** Spoken when another floor is opened. */
  floorSummary: (label: string, count: number) => string;
}

export const DEFAULT_THEME: Theme = {
  paper: "#F6F1EE",
  tones: ["#FFFBF9", "#FFF3F3", "#FBEBEA", "#FFF7F5"],
  skirt: "#EBD9D6",
  plate: "#F3E6E3",
  heart: "#FFFDFB",
  ink: "#1A1216",
  accent: "#FF2E52",
  runner: "#C81040",
  trunk: "#3A2D32",
  ground: "#EFE7E2",
  footprint: "#E7DDD7",
  hubFaint: "#C9B7B3",
  lines: ["#C81040", "#1F7A78", "#D08A1E", "#2F5FA8", "#6B7F2A", "#7C5CC4", "#FF7A59", "#4FA3C7", "#8A5A3C", "#5B2A45", "#E05A9B", "#3E8E5A", "#A8962F", "#4A4347"],
  leaf: "#FF8FAB",
  light: { sky: "#ffffff", ground: "#dfeae5", skyIntensity: 1.5, sun: "#fffaf4", sunIntensity: 2.1, shadow: 0.15 },
  fonts: {
    title: "600 16px 'General Sans', system-ui, sans-serif",
    caption: "500 11px 'JetBrains Mono', ui-monospace, monospace",
    topic: "500 11px 'JetBrains Mono', ui-monospace, monospace",
    node: "500 11px 'JetBrains Mono', ui-monospace, monospace",
    hub: "500 11px 'JetBrains Mono', ui-monospace, monospace",
    building: "500 10px 'JetBrains Mono', ui-monospace, monospace",
  },
};

export const DEFAULT_STRINGS: Strings = {
  label: "Memory map",
  regionSummary: (label, count, topics) => `${label}: ${count} ${count === 1 ? "item" : "items"} in ${topics} ${topics === 1 ? "topic" : "topics"}`,
  nodeSummary: (label, region) => `${label}, in ${region}`,
  hits: (n) => `${n} ${n === 1 ? "hit" : "hits"}`,
  more: (n) => `${n} more`,
  rest: "other",
  overview: "Overview",
  hubSummary: (label, regions) => `${label}, shared by ${regions} ${regions === 1 ? "region" : "regions"}`,
  belowGround: "Below ground",
  linkCount: (n) => `${n.toLocaleString("en")} ${n === 1 ? "link" : "links"}`,
  floors: "Floors",
  floorSummary: (label, count) => `${label}: ${count} ${count === 1 ? "item" : "items"}`,
};

/** A long title breaks once, at the hyphen or space nearest its middle: a narrower title asks for a much smaller table. */
export function titleLines(text: string): string[] {
  if (text.length < 12) return [text];
  let best = -1;
  for (let i = 4; i < text.length - 4; i++) {
    if ((text[i] === "-" || text[i] === " ") && (best < 0 || Math.abs(i - text.length / 2) < Math.abs(best - text.length / 2))) best = i;
  }
  if (best < 0) return [text];
  return text[best] === " " ? [text.slice(0, best), text.slice(best + 1)] : [text.slice(0, best + 1), text.slice(best + 1)];
}

export function resolveTheme(t?: ThemeInput): Theme {
  const fonts = { ...DEFAULT_THEME.fonts, ...t?.fonts };
  // Building names follow a topic font the caller set, so the two never come from different families.
  if (!t?.fonts?.building && t?.fonts?.topic) fonts.building = t.fonts.topic;
  return { ...DEFAULT_THEME, ...t, fonts, light: { ...DEFAULT_THEME.light, ...t?.light } };
}

/** Text sizes from canvas measureText with the theme fonts, cached per role and string. Letter spacing is approximated. */
export function canvasMeasure(theme: Theme): Measure {
  const cache = new Map<string, { width: number; height: number }>();
  let ctx: CanvasRenderingContext2D | null = null;
  const spacing: Record<LabelRole, number> = { title: 0, caption: 0.4, topic: 0.9, node: 0.9, hub: 0.9, building: 0.8 };
  const pad: Record<LabelRole, [number, number]> = { title: [14, 22], caption: [14, 14], topic: [12, 18], node: [12, 18], hub: [20, 20], building: [10, 16] };
  return (text: string, role: LabelRole) => {
    const key = `${role}\u0000${text}`;
    let m = cache.get(key);
    if (!m) {
      ctx ??= document.createElement("canvas").getContext("2d");
      const lines = role === "title" ? titleLines(text) : text.split("\n");
      const longest = Math.max(...lines.map((l) => l.length));
      let w = longest * 7.5;
      if (ctx) {
        ctx.font = theme.fonts[role] ?? theme.fonts.topic;
        const c = ctx;
        w = Math.max(...lines.map((l) => c.measureText(l).width));
      }
      m = { width: Math.ceil(w + longest * spacing[role]) + pad[role][0], height: pad[role][1] * lines.length };
      cache.set(key, m);
    }
    return m;
  };
}
