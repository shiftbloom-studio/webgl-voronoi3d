// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, resolveTheme } from "../src/three/theme.js";

describe("theme", () => {
  it("building names follow the topic font the caller set, unless they get a font of their own", () => {
    expect(resolveTheme().fonts.building).toBe(DEFAULT_THEME.fonts.building);
    expect(resolveTheme({ fonts: { ...DEFAULT_THEME.fonts, building: undefined, topic: "500 12px Inter" } }).fonts.building).toBe("500 12px Inter");
    expect(resolveTheme({ fonts: { ...DEFAULT_THEME.fonts, topic: "500 12px Inter", building: "400 9px Inter" } }).fonts.building).toBe("400 9px Inter");
  });
});
