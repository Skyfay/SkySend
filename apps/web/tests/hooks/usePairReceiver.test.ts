import { describe, expect, it } from "vitest";
import { formatPairCode, parsePairCode } from "@skysend/crypto";
import { formatCodeInput, nextCodeInput } from "@/hooks/usePairReceiver";

// The code field sets the hyphens itself. Every code of an instance has the same length, so a
// missing or an extra digit never moves it into another channel.

/** Types a value one character at a time, the way the field sees it. */
function type(value: string, channelDigits?: number): string {
  let shown = "";
  for (const char of value) shown = formatCodeInput(shown + char, channelDigits);
  return shown;
}

/** Some codes, made the way a sender makes them. */
function codes(channelDigits = 3): string[] {
  const out: string[] = [];
  const max = 10 ** channelDigits - 1;
  for (let i = 0; i < 2000; i++) {
    const channel = 1 + ((i * 7) % max);
    const secret = String((i * 7_919_993) % 10_000_000).padStart(7, "0");
    out.push(formatPairCode(channel, secret, channelDigits).replace(/-/g, ""));
  }
  return out;
}

describe("nextCodeInput", () => {
  it("takes no digit typed into a full field, for every channel length", () => {
    for (const digits of [2, 3, 4, 5]) {
      const full = formatPairCode(7, "8173509", digits);
      expect(nextCodeInput(full, full + "4", digits)).toBe(full);
      expect(nextCodeInput(full, "4" + full, digits)).toBe(full);
      // Deleting still works, and so does typing up to the full length.
      expect(nextCodeInput(full, full.slice(0, -1), digits)).toBe(full.slice(0, -1));
      expect(nextCodeInput(full.slice(0, -1), full, digits)).toBe(full);
    }
  });

  it("keeps the extra digits of a paste, so the field says it is too long", () => {
    expect(nextCodeInput("", "007817350914", 3)).toBe("007-8173-50914");
    expect(nextCodeInput("007-8173-50914", "007-8173-509145", 3)).toBe("007-8173-50914");
    // A longer code pasted over a full one is a paste too, not one more digit.
    expect(nextCodeInput("002-4766-9880", "002447669889", 3)).toBe("002-4476-69889");
  });
});

describe("formatCodeInput", () => {
  it("sets the hyphens after the third and the seventh digit while digits are typed", () => {
    expect(type("0")).toBe("0");
    expect(type("007")).toBe("007");
    expect(type("0078")).toBe("007-8");
    expect(type("00781735091")).toBe("007-8173-5091");
  });

  it("takes a code typed or pasted with any separators", () => {
    expect(type("007-8173-5091")).toBe("007-8173-5091");
    expect(formatCodeInput("007 8173 5091")).toBe("007-8173-5091");
    expect(formatCodeInput("００７–８１７３–５０９１")).toBe("007-8173-5091");
  });

  it("drops what is no digit and keeps a few digits past a code", () => {
    expect(formatCodeInput(" x0a07")).toBe("007");
    expect(formatCodeInput("abc")).toBe("");
    expect(type("00781735091")).toBe("007-8173-5091");
    expect(type("007817350911")).toBe("007-8173-50911");
    expect(type("00781735091123456789")).toBe("007-8173-50911234");
  });

  it("sets the hyphens after the channel of the instance", () => {
    expect(type("0781735091", 2)).toBe("07-8173-5091");
    expect(type("0000781735091", 5)).toBe("00007-8173-5091");
  });

  it("never lets a missing digit land in another channel", () => {
    for (const channelDigits of [2, 3, 5]) {
      codes(channelDigits).forEach((digits, i) => {
        const at = i % digits.length;
        const typo = digits.slice(0, at) + digits.slice(at + 1);
        expect(parsePairCode(type(typo, channelDigits), channelDigits)).toEqual({
          ok: false,
          error: "incomplete",
        });
      });
    }
  });

  it("never lets a digit typed twice pass as a code", () => {
    for (const channelDigits of [2, 3, 5]) {
      codes(channelDigits).forEach((digits, i) => {
        const at = i % (digits.length + 1);
        const typo = digits.slice(0, at) + String(i % 10) + digits.slice(at);
        expect(parsePairCode(type(typo, channelDigits), channelDigits)).toEqual({
          ok: false,
          error: "too_long",
        });
      });
    }
  });
});
