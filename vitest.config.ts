import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Unit tests run against the source directly (no SolidStart / vinxi involved),
// so they only need the "~/" alias the app code imports with.
export default defineConfig({
  resolve: {
    alias: {
      "~": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "evals/**/*.test.ts"],
  },
});
