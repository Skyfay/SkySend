import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** The tests run in Node, so they cover what needs nothing of the phone. */
export default defineConfig({
  resolve: {
    alias: {
      "@web": fileURLToPath(new URL("../web/src/lib", import.meta.url)),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: { include: ["tests/**/*.test.ts"] },
});
