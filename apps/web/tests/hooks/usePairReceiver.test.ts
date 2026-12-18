import { describe, expect, it } from "vitest";
import { formatPairCode, parsePairCode } from "@skysend/crypto";
import { formatCodeInput } from "@/hooks/usePairReceiver";

// The code field tidies what is typed. It must never move the channel boundary the person
// typed, or a missing digit sends them into someone else's channel (audit run-6).

/** Types a value one character at a time, the way the field sees it. */
function type(value: string): string {
  let shown = "";
  for (const char of value) shown = formatCodeInput(shown + char);
  return shown;
}

describe("formatCodeInput", () => {
  it("groups a code typed with separators", () => {
    expect(type("7-81735096")).toBe("7-8173-5096");
    expect(type("123 8173 5096")).toBe("123-8173-5096");
    expect(formatCodeInput("42–8173–5096")).toBe("42-8173-5096");
  });

  it("keeps the channel the person typed when a digit is missing", () => {
    const shown = type("42-8173-509");
    expect(shown).toBe("42-8173-509");
    expect(parsePairCode(shown)).toEqual({ ok: false, error: "incomplete" });
  });

  it("leaves digits without a separator as typed", () => {
    expect(type("4281735096")).toBe("4281735096");
    expect(type("12345678901234567")).toBe("12345678901234");
  });

  it("drops what is no digit or separator", () => {
    expect(formatCodeInput(" x7-8a1")).toBe("7-81");
    expect(formatCodeInput("abc")).toBe("");
    expect(formatCodeInput("7-")).toBe("7-");
  });

  it("never lets a missing digit land in another channel", () => {
    let accepted = 0;
    for (let i = 0; i < 2000; i++) {
      const channel = 10 + (i % 990);
      const secret = String((i * 7_919_993) % 10_000_000).padStart(7, "0");
      const code = formatPairCode(channel, secret);
      const at = code.indexOf("-") + 1 + (i % 9);
      if (code[at] === "-") continue;
      const typo = code.slice(0, at) + code.slice(at + 1);
      const parsed = parsePairCode(type(typo));
      if (parsed.ok) {
        accepted++;
        expect(parsed.channel).toBe(channel);
      }
    }
    expect(accepted).toBe(0);
  });
});
