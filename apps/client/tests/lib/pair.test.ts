import { describe, expect, it } from "vitest";
import {
  cliDevice,
  codeProblemText,
  describeDevice,
  isYes,
  pairFailureText,
  senderEndText,
} from "../../src/lib/pair.js";

describe("cliDevice", () => {
  it("claims the CLI on the system it runs on", () => {
    expect(cliDevice("win32")).toEqual({ browser: "cli", system: "windows" });
    expect(cliDevice("darwin")).toEqual({ browser: "cli", system: "macos" });
    expect(cliDevice("linux")).toEqual({ browser: "cli", system: "linux" });
    expect(cliDevice("android")).toEqual({ browser: "cli", system: "android" });
  });

  it("says other for a system that is not on the list", () => {
    expect(cliDevice("freebsd")).toEqual({ browser: "cli", system: "other" });
  });
});

describe("describeDevice", () => {
  it("names browser and system the way the web app does", () => {
    expect(describeDevice({ browser: "chrome", system: "windows" })).toBe("Chrome on Windows");
    expect(describeDevice({ browser: "cli", system: "linux" })).toBe("the SkySend CLI on Linux");
  });

  it("reads an index from a newer client as unknown, never as a name", () => {
    expect(describeDevice({ browser: "unknown", system: "unknown" })).toBe(
      "a browser on an unknown system",
    );
  });
});

describe("isYes", () => {
  it("takes y and yes in any case", () => {
    for (const answer of ["y", "Y", "yes", "YES", " y "]) expect(isYes(answer)).toBe(true);
  });

  it("reads everything else as a no, an empty line too", () => {
    for (const answer of ["", "n", "no", "yess", "y y", "ja"]) expect(isYes(answer)).toBe(false);
  });
});

describe("messages", () => {
  it("names the address the sending device uses", () => {
    expect(pairFailureText("origin_mismatch", "https://send.example")).toContain(
      "(https://send.example)",
    );
    expect(pairFailureText("origin_mismatch")).not.toContain("(");
  });

  it("has a sentence for every failure and end", () => {
    const failures = [
      "code_invalid",
      "busy",
      "new_code",
      "wrong_code",
      "rejected",
      "expired",
      "timeout",
      "suite_mismatch",
      "rate_limited",
      "invalid_link",
      "unavailable",
    ] as const;
    expect(new Set(failures.map((f) => pairFailureText(f))).size).toBe(failures.length);
    const ends = ["sent", "rejected", "expired", "too_many_failures", "cancelled", "unavailable"];
    expect(
      new Set(ends.map((e) => senderEndText(e as Parameters<typeof senderEndText>[0]))).size,
    ).toBe(ends.length);
    expect(codeProblemText("checksum")).toContain("typo");
    expect(codeProblemText("incomplete")).toContain("incomplete");
    expect(codeProblemText("too_long")).toContain("incomplete");
    expect(codeProblemText("invalid")).toContain("only digits");
  });

  it("disarms an origin the server named", () => {
    const text = pairFailureText(
      "origin_mismatch",
      "https://a.example\u001b]8;;https://evil\u0007",
    );
    expect(text).not.toContain("\u001b");
    expect(text).not.toContain("\u0007");
  });
});
