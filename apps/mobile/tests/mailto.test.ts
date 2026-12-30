import { describe, expect, it } from "vitest";
import { mailto } from "@/lib/mailto";

const parse = (address: string) => {
  const url = new URL(address);
  return { to: url.pathname, subject: url.searchParams.get("subject"), body: bodyOf(url) };
};
const bodyOf = (url: URL) => url.searchParams.get("body") ?? "";

describe("mailto", () => {
  it("names the recipient, the subject and the whole text", () => {
    expect(parse(mailto("support@example.com", "SkySend App", "a=1 & b=2\nü?#+"))).toEqual({
      to: "support@example.com",
      subject: "SkySend App",
      body: "\n\n\na=1 & b=2\nü?#+",
    });
  });

  it("keeps the first whole lines of a long text and says that some are missing", () => {
    const lines = Array.from({ length: 400 }, (_, n) => `2026-12-30 12:00:00  app  number=${n}`);
    const address = mailto("support@example.com", "SkySend App", lines.join("\n"));
    expect(address.length).toBeLessThanOrEqual(8000);
    const kept = parse(address).body.trimStart().split("\n");
    expect(kept.pop()).toBe("(older entries left out)");
    expect(kept.length).toBeGreaterThan(80);
    expect(kept).toEqual(lines.slice(0, kept.length));
  });
});
