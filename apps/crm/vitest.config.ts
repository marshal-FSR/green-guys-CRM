import { defineConfig } from "vitest/config";
import { readFileSync } from "node:fs";

// Wrangler bundles .txt files as plain strings; do the same in tests.
export default defineConfig({
  plugins: [{
    name: "text-files",
    enforce: "pre",
    load(id: string) {
      if (id.endsWith(".txt")) return `export default ${JSON.stringify(readFileSync(id, "utf8"))};`;
      return null;
    },
  }],
  test: { include: ["test/**/*.test.ts"] },
});
