import { describe, expect, it } from "vitest";
import {
  dammCheckDigit,
  dammValid,
  formatPairCode,
  generatePairSecret,
  parsePairCode,
} from "../src/index.js";

describe("Damm check digit", () => {
  it("should match the reference example 572 -> 4", () => {
    expect(dammCheckDigit("572")).toBe("4");
    expect(dammValid("5724")).toBe(true);
    expect(dammValid("5723")).toBe(false);
  });

  it("should reject the empty string", () => {
    expect(dammValid("")).toBe(false);
  });

  it("should catch every single digit error and every adjacent swap of a code", () => {
    const code = "781735091";
    expect(dammValid(code)).toBe(true);
    for (let i = 0; i < code.length; i++) {
      for (let d = 0; d <= 9; d++) {
        if (String(d) === code[i]) continue;
        expect(dammValid(code.slice(0, i) + d + code.slice(i + 1))).toBe(false);
      }
      if (i + 1 < code.length && code[i] !== code[i + 1]) {
        expect(dammValid(code.slice(0, i) + code[i + 1] + code[i] + code.slice(i + 2))).toBe(false);
      }
    }
  });
});

describe("formatPairCode", () => {
  it("should format channel, secret and check digit", () => {
    expect(formatPairCode(7, "8173509")).toBe("7-8173-5091");
    expect(formatPairCode(12, "0000001")).toMatch(/^12-0000-001\d$/);
  });

  it("should refuse an invalid channel or secret", () => {
    expect(() => formatPairCode(0, "8173509")).toThrow();
    expect(() => formatPairCode(1_000_000, "8173509")).toThrow();
    expect(() => formatPairCode(1.5, "8173509")).toThrow();
    expect(() => formatPairCode(7, "817350")).toThrow();
    expect(() => formatPairCode(7, "81735090")).toThrow();
    expect(() => formatPairCode(7, "81735a9")).toThrow();
  });
});

describe("parsePairCode", () => {
  const ok = { ok: true, channel: 7, secret: "8173509" };

  it("should accept the code with hyphens, spaces, mixed or no separators", () => {
    for (const input of [
      "7-8173-5091",
      "7 8173 5091",
      "781735091",
      "7-81735091",
      "  7 - 8173 - 5091  ",
      "7–8173–5091",
      "7−8173−5091",
      "7‑8173‑5091",
      "７-８１７３-５０９１",
    ]) {
      expect(parsePairCode(input)).toEqual(ok);
    }
  });

  it("should keep the first group as the channel", () => {
    expect(parsePairCode("78173509 6")).toEqual({ ok: false, error: "incomplete" });
    const code = formatPairCode(123456, "0012345");
    expect(parsePairCode(code)).toEqual({ ok: true, channel: 123456, secret: "0012345" });
    expect(parsePairCode(code.replace(/-/g, ""))).toEqual({
      ok: true,
      channel: 123456,
      secret: "0012345",
    });
  });

  it("should report a missing or extra digit in each group locally", () => {
    expect(parsePairCode("7-8173-596")).toEqual({ ok: false, error: "incomplete" });
    expect(parsePairCode("7-817-5091")).toEqual({ ok: false, error: "incomplete" });
    expect(parsePairCode("7-81731-5091")).toEqual({ ok: false, error: "too_long" });
    expect(parsePairCode("7-8173-50911")).toEqual({ ok: false, error: "too_long" });
    expect(parsePairCode("-8173-5091")).toEqual({ ok: false, error: "invalid" });
    expect(parsePairCode("71-8173-5091").ok).toBe(false);
    expect(parsePairCode("78173591")).toEqual({ ok: false, error: "incomplete" });
    expect(parsePairCode("1234567817350911")).toEqual({ ok: false, error: "too_long" });
  });

  it("should refuse a typo by the check digit", () => {
    expect(parsePairCode("7-8173-5097")).toEqual({ ok: false, error: "checksum" });
    expect(parsePairCode("7-8137-5091")).toEqual({ ok: false, error: "checksum" });
    expect(parsePairCode("1-8173-5091")).toEqual({ ok: false, error: "checksum" });
  });

  it("should refuse letters, a leading zero, a long channel and empty input", () => {
    expect(parsePairCode("7-8173-509a")).toEqual({ ok: false, error: "invalid" });
    expect(parsePairCode("07-8173-5091")).toEqual({ ok: false, error: "invalid" });
    expect(parsePairCode("1234567-8173-5091")).toEqual({ ok: false, error: "invalid" });
    expect(parsePairCode("7_8173_5091")).toEqual({ ok: false, error: "invalid" });
    expect(parsePairCode("")).toEqual({ ok: false, error: "incomplete" });
    expect(parsePairCode("   ")).toEqual({ ok: false, error: "incomplete" });
  });

  it("should round-trip random codes", () => {
    for (let i = 0; i < 200; i++) {
      const channel = 1 + Math.floor(Math.random() * 999_999);
      const secret = generatePairSecret();
      expect(parsePairCode(formatPairCode(channel, secret))).toEqual({ ok: true, channel, secret });
    }
  });
});

describe("generatePairSecret", () => {
  it("should reject draws at or above 4 290 000 000 and keep leading zeros", () => {
    const draws = [
      [0xff, 0xff, 0xff, 0xff],
      [0xff, 0xb4, 0x7e, 0x80], // 4 290 018 944, rejected
      [0xff, 0xb4, 0x34, 0x80], // 4 290 000 000, rejected
      [0xff, 0xb4, 0x34, 0x7f], // 4 289 999 999, kept: 9 999 999
    ];
    expect(generatePairSecret(() => Uint8Array.from(draws.shift()!))).toBe("9999999");
    expect(generatePairSecret(() => Uint8Array.from([0, 0, 0, 42]))).toBe("0000042");
    expect(draws).toHaveLength(0);
  });

  it("should spread the first digit roughly evenly", () => {
    const counts = new Array<number>(10).fill(0);
    for (let i = 0; i < 5000; i++) counts[Number(generatePairSecret()[0])]!++;
    for (const c of counts) expect(c).toBeGreaterThan(350);
  });
});
