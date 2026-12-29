import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const names = (dir: string, extension: string) =>
  readdirSync(join(import.meta.dirname, "../../src", dir))
    .filter((file) => file.endsWith(extension))
    .map((file) => file.slice(0, -extension.length))
    .sort();

it("has an App Store badge for every language", () => {
  expect(names("assets/app-store", ".svg")).toEqual(names("i18n", ".json"));
});
