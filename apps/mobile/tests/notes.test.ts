import { describe, expect, it } from "vitest";
import type { ReadBlock } from "@skysend/note-format";
import { addDraft, markdownBlocks, measureNote, moveDraft, safeUrl } from "@/lib/notes";
import { instanceColor, palettesFor } from "@/lib/palette";

describe("drafts", () => {
  const drafts = addDraft(addDraft(addDraft([], "text"), "password"), "code");

  it("gives every block its own id", () => {
    expect(new Set(drafts.map(({ id }) => id)).size).toBe(3);
    expect(drafts.map(({ type }) => type)).toEqual(["text", "password", "code"]);
  });

  it("moves a block by one and stops at the ends", () => {
    const [first, , last] = drafts;
    expect(moveDraft(drafts, last!.id, -1).map(({ type }) => type)).toEqual([
      "text",
      "code",
      "password",
    ]);
    expect(moveDraft(drafts, first!.id, -1)).toEqual(drafts);
    expect(moveDraft(drafts, last!.id, 1)).toEqual(drafts);
  });

  it("counts empty blocks as nothing to send", () => {
    expect(measureNote(drafts, 1000)).toEqual({ blocks: [], bytes: 0, tooLarge: false });
  });
});

describe("markdownBlocks", () => {
  const text = (length: number, format: "markdown" | "plain" = "markdown") =>
    ({ type: "text", format, text: "a".repeat(length) }) as ReadBlock;

  it("shows only so much Markdown, the rest as it was written", () => {
    expect(markdownBlocks([text(10), text(10, "plain")])).toEqual([true, false]);
    expect(markdownBlocks([text(8193)])).toEqual([false]);
    expect(markdownBlocks([text(8000), text(8000), text(8000)])).toEqual([true, true, false]);
  });
});

describe("safeUrl", () => {
  it("opens web and mail addresses only", () => {
    expect(safeUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(safeUrl("mailto:a@example.com")).toBe("mailto:a@example.com");
    for (const address of ["javascript:alert(1)", "file:///etc/passwd", "tel:117", "/a", ""]) {
      expect(safeUrl(address)).toBeNull();
    }
  });
});

describe("palette", () => {
  it("takes only a full hex color from a server", () => {
    expect(instanceColor("#7C3AED")).toBe("#7c3aed");
    for (const color of [null, undefined, "", "red", "#fff", "#7c3aed;"]) {
      expect(instanceColor(color)).toBeNull();
    }
  });

  it("uses the color of the instance, and another one without it", () => {
    expect(palettesFor("#7c3aed").light.accent).toBe("#7c3aed");
    expect(palettesFor(null).light.accent).not.toBe("#7c3aed");
    expect(palettesFor("#7c3aed")).toBe(palettesFor("#7c3aed"));
  });
});
