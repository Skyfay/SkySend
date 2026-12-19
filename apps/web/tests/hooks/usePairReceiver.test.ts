import { describe, expect, it } from "vitest";
import { formatPairCode, parsePairCode } from "@skysend/crypto";
import { formatCodeInput } from "@/hooks/usePairReceiver";

// The code field sets the hyphens itself. A code is always 11 digits with a channel of three,
// so a missing digit leaves it incomplete and never moves it into another channel.

/** Types a value one character at a time, the way the field sees it. */
function type(value: string): string {
  let shown = "";
  for (const char of value) shown = formatCodeInput(shown + char);
  return shown;
}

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

  it("drops what is no digit and stops at eleven digits", () => {
    expect(formatCodeInput(" x0a07")).toBe("007");
    expect(formatCodeInput("abc")).toBe("");
    expect(type("0078173509112345")).toBe("007-8173-5091");
  });

  it("never lets a missing digit land in another channel", () => {
    for (let i = 0; i < 2000; i++) {
      const channel = 1 + (i % 999);
      const secret = String((i * 7_919_993) % 10_000_000).padStart(7, "0");
      const digits = formatPairCode(channel, secret).replace(/-/g, "");
      const at = i % digits.length;
      const typo = digits.slice(0, at) + digits.slice(at + 1);
      expect(parsePairCode(type(typo))).toEqual({ ok: false, error: "incomplete" });
    }
  });
});
