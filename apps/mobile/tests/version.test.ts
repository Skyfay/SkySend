import { expect, test } from "vitest";
import { androidVersionCode } from "../app.config";

test("every later version has a higher version code", () => {
  const versions = [
    "3.6.0-beta.1",
    "3.6.0-beta.10",
    "3.6.0",
    "3.6.1-beta.1",
    "3.6.1",
    "3.7.0",
    "4.0.0",
  ];
  const codes = versions.map(androidVersionCode);
  expect(codes).toEqual([...codes].sort((a, b) => a - b));
  expect(new Set(codes).size).toBe(codes.length);
  expect(androidVersionCode("3.6.0")).toBe(3060099);
});

test("a version that would collide with another one is refused", () => {
  for (const version of [
    "3.100.0",
    "3.6.100",
    "3.6.0-beta.99",
    "3.6.0-beta.0",
    "3.6.0-rc.1",
    "3.6",
  ])
    expect(() => androidVersionCode(version)).toThrow();
});
