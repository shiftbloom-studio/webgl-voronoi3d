// SPDX-License-Identifier: MIT
import { defineConfig } from "vitest/config";

// The layout tests solve whole groves; on a busy machine one of them can take longer than the default five seconds.
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 30_000 } });
