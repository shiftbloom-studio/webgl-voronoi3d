// SPDX-License-Identifier: MIT
//
// Every label is sized by its text, so with the fonts of the machine the same grove cuts other names and gives the
// lines other widths. The tests bring their own fonts. General Sans may not be in this repository, Inter stands in.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test as base } from "@playwright/test";

const read = (file: string) => readFileSync(fileURLToPath(import.meta.resolve(file)), "base64");
const FONTS = [
  { family: "General Sans", weight: "200 700", data: read("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2") },
  { family: "JetBrains Mono", weight: "100 800", data: read("@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2") },
];

export const test = base.extend({
  page: async ({ page }, use) => {
    // Given as bytes before the page starts, they are there for the first layout: a lens starts from the layout
    // before it, so fonts that come later leave a trace.
    await page.addInitScript((fonts) => {
      for (const { family, weight, data } of fonts) document.fonts.add(new FontFace(family, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), { weight }));
    }, FONTS);
    await use(page);
  },
});

export { type Page, expect } from "@playwright/test";
