import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": here,
      // `server-only` throws outside the React Server bundle; tests run in plain Node.
      "server-only": path.join(here, "tests/stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 20_000,
    // Integration tests share one Postgres database; run files one at a time.
    fileParallelism: false,
  },
});
