import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.mjs"],
    environment: "node",
    testTimeout: 60000,
    hookTimeout: 120000,
    // PGlite instances are memory-heavy; run files one at a time.
    fileParallelism: false,
  },
});
