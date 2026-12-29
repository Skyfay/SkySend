import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const mobile = join(import.meta.dirname, "..");
const workflow = readFileSync(join(mobile, "../../.github/workflows/e2e-app.yml"), "utf8");

/** The modules of the web app that the code of the app imports. */
function webModules() {
  const files = ["src", "e2e"].flatMap((folder) =>
    readdirSync(join(mobile, folder), { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name))
      .map((name) => readFileSync(join(mobile, folder, name), "utf8")),
  );
  const names = files.flatMap((code) =>
    [...code.matchAll(/["']@web\/([^"']+)["']/g)].map((match) => match[1]!),
  );
  return [...new Set(names)].sort();
}

// Without it a change to such a module would run no test, or test an old build out of the cache.
it("names every module of the web app in the paths and the cache key of the E2E App workflow", () => {
  const modules = webModules();
  expect(modules).not.toEqual([]);
  for (const name of modules) {
    expect(workflow, name).toContain(`- "apps/web/src/lib/${name}.ts"`);
    expect(workflow, name).toContain(`'apps/web/src/lib/${name}.ts'`);
  }
});
