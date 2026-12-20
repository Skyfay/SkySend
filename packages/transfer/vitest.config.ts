import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The pairing flows of src/pair.ts are tested end to end against the real relay and routes in
// apps/server/tests. A coverage run runs those files here too, against this package's source,
// so src/pair.ts is measured where it lives. A plain test run leaves them to the server.
const coverage = process.argv.some((arg) => arg === "--coverage" || arg.startsWith("--coverage."));
const serverPairTests = "../../apps/server/tests/pair-{routes,sender}.test.ts";

export default defineConfig({
  resolve: coverage
    ? { alias: { "@skysend/transfer": fileURLToPath(new URL("src/index.ts", import.meta.url)) } }
    : undefined,
  test: {
    include: ["tests/**/*.test.ts", ...(coverage ? [serverPairTests] : [])],
    coverage: {
      include: ["src/**/*.ts"],
      exclude: [
        // Pure re-export barrel - no executable logic to test
        "src/index.ts",
      ],
    },
  },
});
