import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const routes = new URL("../src/routes/", import.meta.url);

describe("routes that read a JSON body", () => {
  it("bound its size", () => {
    let checked = 0;
    for (const file of readdirSync(routes)) {
      const source = readFileSync(new URL(file, routes), "utf-8");
      // From the name of a method to its handler, so the middleware of one route.
      for (const [registration] of source.matchAll(
        /\.(?:post|put|patch|delete)\([\s\S]*?async \(c\) =>/g,
      )) {
        if (!registration.includes("requireJson")) continue;
        checked++;
        expect(registration, file).toMatch(/bodyLimit/i);
      }
      // A route group that asks for JSON as a whole bounds the body as a whole.
      if (source.includes('.use("*", requireJson)')) {
        checked++;
        expect(source, file).toMatch(/\.use\(\s*"\*",\s*bodyLimit\(/);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(8);
  });
});
