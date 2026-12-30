import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { deriveAccent } from "@skysend/transfer";

// index.css carries the default accent so the first paint is right before any script runs.
// It has to match what deriveAccent() makes of the defaults.
describe("index.css defaults", () => {
  const css = readFileSync(resolve(__dirname, "../../src/index.css"), "utf8");

  it.each(["light", "dark"] as const)("match the derived %s accent", (mode) => {
    const shades = deriveAccent()[mode];
    const block =
      mode === "light"
        ? css.slice(css.indexOf("@theme"), css.indexOf("\n}\n", css.indexOf("@theme")))
        : css.slice(css.indexOf("\n.dark {"), css.indexOf("\n}\n", css.indexOf("\n.dark {")));
    const read = (token: string) =>
      new RegExp(`--color-${token}:\\s*([^;]+);`).exec(block)?.[1]?.trim();
    expect(read("primary")).toBe(shades.base);
    expect(read("primary-foreground")).toBe(shades.foreground);
    expect(read("primary-text")).toBe(shades.text);
    expect(read("primary-soft")).toBe(shades.soft);
    expect(read("primary-line")).toBe(shades.line);
    expect(read("primary-glow")).toBe(shades.glow);
  });
});
