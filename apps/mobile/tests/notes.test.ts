import { describe, expect, it } from "vitest";
import type { ReadBlock } from "@skysend/note-format";
import type { DraftBlock } from "@web/note-editor";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import {
  addDraft,
  isBlank,
  markdownBlocks,
  measureNote,
  reportPage,
  safeUrl,
  tablesThatFit,
} from "@/lib/notes";
import { instanceColor, palettesFor } from "@/lib/palette";

describe("drafts", () => {
  const drafts = addDraft(addDraft(addDraft([], "text"), "password"), "code");

  it("gives every block its own id", () => {
    expect(new Set(drafts.map(({ id }) => id)).size).toBe(3);
    expect(drafts.map(({ type }) => type)).toEqual(["text", "password", "code"]);
  });

  it("knows a text nobody has started", () => {
    expect(drafts.map(isBlank)).toEqual([true, false, false]);
    expect(isBlank({ ...drafts[0]!, label: "Title" } as DraftBlock)).toBe(false);
  });

  it("counts empty blocks as nothing to send", () => {
    expect(measureNote(drafts, 1000)).toEqual({
      blocks: [],
      bytes: 0,
      padded: 0,
      tooLarge: false,
      stored: 0,
    });
  });

  it("knows what a note takes on the server, padded and encrypted", () => {
    const written = drafts.map((draft) =>
      draft.type === "text" ? { ...draft, text: "Hello" } : draft,
    );
    const { bytes, stored, tooLarge } = measureNote(written, 1024);
    expect(bytes).toBeLessThan(1024);
    expect(stored).toBe(1024 + 16);
    expect(tooLarge).toBe(false);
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

describe("reportPage", () => {
  it("opens only what the operator may ask for", () => {
    expect(reportPage("https://example.com/report")).toBe("https://example.com/report");
    expect(reportPage("mailto:abuse@example.com")).toBe("mailto:abuse@example.com");
    for (const address of [null, undefined, "", "javascript:alert(1)", "app-settings:"]) {
      expect(reportPage(address)).toBeNull();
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

describe("tablesThatFit", () => {
  const cellsOf = (text: string) => {
    const tree = fromMarkdown(text, {
      extensions: [gfm()],
      mdastExtensions: [gfmFromMarkdown()],
    });
    return [...tablesThatFit(tree)].map((node) =>
      node.type === "table" ? node.children.length * node.children[0]!.children.length : 0,
    );
  };
  const table = (columns: number, rows: number) =>
    `|${"a|".repeat(columns)}\n|${"-|".repeat(columns)}\n${"b\n".repeat(rows)}`;

  it("draws the tables people write, also inside a quote", () => {
    expect(cellsOf(`${table(3, 4)}\n> |a|b|\n> |-|-|\n> |1|2|`)).toEqual([15, 4]);
  });

  it("does not draw a small text that asks for millions of cells", () => {
    const text = table(1000, 2094);
    expect(text.length).toBeLessThanOrEqual(8 * 1024);
    expect(cellsOf(text)).toEqual([]);
  });

  it("counts all tables of a text together", () => {
    const cells = cellsOf(`${table(30, 30)}\n`.repeat(30));
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.reduce((sum, count) => sum + count, 0)).toBeLessThanOrEqual(2000);
  });
});
