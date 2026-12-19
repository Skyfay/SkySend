import { describe, expect, it } from "vitest";
import {
  dammCheckDigit,
  dammValid,
  formatPairCode,
  generatePairSecret,
  pairChannelMax,
  pairCodeDigits,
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
  it("should format a three digit channel, the secret and the check digit", () => {
    expect(formatPairCode(7, "8173509")).toBe("007-8173-5091");
    expect(formatPairCode(42, "0000001")).toMatch(/^042-0000-001\d$/);
    expect(formatPairCode(999, "8173509")).toMatch(/^999-8173-509\d$/);
  });

  it("should refuse an invalid channel or secret", () => {
    expect(() => formatPairCode(0, "8173509")).toThrow();
    expect(() => formatPairCode(1000, "8173509")).toThrow();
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
      "007-8173-5091",
      "007 8173 5091",
      "00781735091",
      "007-81735091",
      "007-817-35091",
      "  007 - 8173 - 5091  ",
      "007–8173–5091",
      "007−8173−5091",
      "007‑8173‑5091",
      "００７-８１７３-５０９１",
    ]) {
      expect(parsePairCode(input)).toEqual(ok);
    }
  });

  it("should report a missing or extra digit anywhere as incomplete or too long", () => {
    expect(parsePairCode("007-8173-509")).toEqual({ ok: false, error: "incomplete" });
    expect(parsePairCode("007-817-5091")).toEqual({ ok: false, error: "incomplete" });
    expect(parsePairCode("07-8173-5091")).toEqual({ ok: false, error: "incomplete" });
    expect(parsePairCode("0078173509")).toEqual({ ok: false, error: "incomplete" });
    expect(parsePairCode("007-81731-5091")).toEqual({ ok: false, error: "too_long" });
    expect(parsePairCode("0071-8173-5091")).toEqual({ ok: false, error: "too_long" });
    expect(parsePairCode("007817350911")).toEqual({ ok: false, error: "too_long" });
  });

  it("should never read a missing digit as another channel", () => {
    for (let i = 0; i < 500; i++) {
      const code = formatPairCode(1 + (i % 999), generatePairSecret()).replace(/-/g, "");
      const at = i % code.length;
      const typo = code.slice(0, at) + code.slice(at + 1);
      expect(parsePairCode(typo)).toEqual({ ok: false, error: "incomplete" });
    }
  });

  it("should want three digits before the first separator", () => {
    expect(parsePairCode("7-8173-509100")).toEqual({ ok: false, error: "invalid" });
    expect(parsePairCode("0078-173-5091")).toEqual({ ok: false, error: "invalid" });
    expect(parsePairCode("-0078173-5091")).toEqual({ ok: false, error: "invalid" });
  });

  it("should refuse a typo by the check digit", () => {
    expect(parsePairCode("007-8173-5097")).toEqual({ ok: false, error: "checksum" });
    expect(parsePairCode("007-8137-5091")).toEqual({ ok: false, error: "checksum" });
    expect(parsePairCode("001-8173-5091")).toEqual({ ok: false, error: "checksum" });
  });

  it("should refuse letters, channel 000 and empty input", () => {
    expect(parsePairCode("007-8173-509a")).toEqual({ ok: false, error: "invalid" });
    expect(parsePairCode("000-8173-5091")).toEqual({ ok: false, error: "invalid" });
    expect(parsePairCode("007_8173_5091")).toEqual({ ok: false, error: "invalid" });
    expect(parsePairCode("")).toEqual({ ok: false, error: "incomplete" });
    expect(parsePairCode("   ")).toEqual({ ok: false, error: "incomplete" });
  });

  it("should round-trip random codes", () => {
    for (let i = 0; i < 200; i++) {
      const channel = 1 + Math.floor(Math.random() * 999);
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

describe("channel length of an instance", () => {
  it("should give the highest channel and the code length per length", () => {
    expect([2, 3, 4, 5].map((d) => pairChannelMax(d))).toEqual([99, 999, 9999, 99999]);
    expect([2, 3, 4, 5].map((d) => pairCodeDigits(d))).toEqual([10, 11, 12, 13]);
    expect(pairChannelMax()).toBe(999);
    expect(pairCodeDigits()).toBe(11);
    for (const bad of [1, 6, 2.5, 0, -3]) {
      expect(() => pairChannelMax(bad)).toThrow();
      expect(() => pairCodeDigits(bad)).toThrow();
      expect(() => parsePairCode("07-8173-5091", bad)).toThrow();
    }
  });

  it("should format and parse codes of two to five digit channels", () => {
    expect(formatPairCode(7, "8173509", 2)).toMatch(/^07-8173-509\d$/);
    expect(formatPairCode(7, "8173509", 5)).toMatch(/^00007-8173-509\d$/);
    expect(() => formatPairCode(100, "8173509", 2)).toThrow();
    expect(() => formatPairCode(100_000, "8173509", 5)).toThrow();
    for (const digits of [2, 3, 4, 5]) {
      for (let i = 0; i < 100; i++) {
        const channel = 1 + Math.floor(Math.random() * pairChannelMax(digits));
        const secret = generatePairSecret();
        const code = formatPairCode(channel, secret, digits);
        expect(code.split("-")[0]).toHaveLength(digits);
        expect(parsePairCode(code, digits)).toEqual({ ok: true, channel, secret });
      }
    }
  });

  it("should never read a code as one of another length", () => {
    const two = formatPairCode(7, "8173509", 2);
    expect(parsePairCode(two, 3)).toEqual({ ok: false, error: "incomplete" });
    const three = formatPairCode(7, "8173509", 3);
    expect(parsePairCode(three, 2)).toEqual({ ok: false, error: "too_long" });
    expect(parsePairCode("007-8173-5091".replace(/-/g, ""), 2)).toEqual({
      ok: false,
      error: "too_long",
    });
  });

  it("should want the channel of the instance before the first separator", () => {
    const code = formatPairCode(7, "8173509", 2);
    const digits = code.replace(/-/g, "");
    expect(parsePairCode(`${digits.slice(0, 3)}-${digits.slice(3)}`, 2)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(parsePairCode(`00-${digits.slice(2)}`, 2).ok).toBe(false);
  });
});
