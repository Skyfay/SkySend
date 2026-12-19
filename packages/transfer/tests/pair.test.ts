import { describe, expect, it } from "vitest";
import { deviceFromUserAgent, isPairableLink } from "../src/pair.js";

const ORIGIN = "https://send.example";

describe("isPairableLink", () => {
  it("takes file and note links of the same instance with a key", () => {
    expect(isPairableLink(`${ORIGIN}/file/0f8c3a9e-1d2b-4c5d#abc`, ORIGIN)).toBe(true);
    expect(isPairableLink(`${ORIGIN}/note/abc123#key`, ORIGIN)).toBe(true);
  });

  it.each([
    ["another origin", "https://evil.example/file/abc#k"],
    ["another port", "https://send.example:8443/file/abc#k"],
    ["http instead of https", "http://send.example/file/abc#k"],
    ["no key", `${ORIGIN}/file/abc`],
    ["an empty key", `${ORIGIN}/file/abc#`],
    ["a query", `${ORIGIN}/file/abc?x=1#k`],
    ["another path", `${ORIGIN}/request/abc#k`],
    ["a deeper path", `${ORIGIN}/file/abc/x#k`],
    ["a path trick", `${ORIGIN}/file/..%2Fx#k`],
    ["credentials", "https://u:p@send.example/file/abc#k"],
    ["javascript", "javascript:alert(1)//send.example/file/abc#k"],
    ["no URL at all", "not a link"],
  ])("refuses %s", (_, link) => {
    expect(isPairableLink(link, ORIGIN)).toBe(false);
  });
});

describe("deviceFromUserAgent", () => {
  it.each([
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      { browser: "chrome", system: "windows" },
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      { browser: "edge", system: "windows" },
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
      { browser: "safari", system: "macos" },
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      { browser: "safari", system: "ios" },
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15",
      { browser: "firefox", system: "ios" },
    ],
    [
      "Mozilla/5.0 (Android 15; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0",
      { browser: "firefox", system: "android" },
    ],
    [
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      { browser: "chrome", system: "android" },
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
      { browser: "firefox", system: "linux" },
    ],
    ["curl/8.11.0", { browser: "other", system: "other" }],
  ])("reads %s", (ua, device) => {
    expect(deviceFromUserAgent(ua)).toEqual(device);
  });
});
