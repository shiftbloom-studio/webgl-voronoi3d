// SPDX-License-Identifier: MIT
import { defineConfig } from "@playwright/test";

// PW_PORT moves the playground to another port, for machines where the default one is taken.
const port = Number(process.env.PW_PORT ?? 5178);

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1280, height: 800 },
    trace: "off",
    launchOptions: {
      // Software WebGL, so the test runs on machines without a GPU.
      // No hinting, so text is equally wide on every machine.
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--font-render-hinting=none"],
      ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
    },
  },
  webServer: { command: `npm run playground -- --port ${port} --strictPort`, url: `http://localhost:${port}`, reuseExistingServer: !process.env.CI },
});
