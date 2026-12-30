import { describe, expect, it, vi } from "vitest";
import { contrast, parseHex } from "@skysend/transfer";

vi.mock("expo-localization", () => ({ getLocales: () => [{ languageCode: "en" }] }));

import type { NoteBlockType, ReadBlock } from "@skysend/note-format";
import { emptyBlock } from "@web/note-editor";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { FIELD_NAMES, newBlock, nextEntry, TEMPLATE_KEYS } from "@/lib/note-templates";
import {
  addDraft,
  isBlank,
  isFresh,
  markdownBlocks,
  measureNote,
  outgoing,
  type NoteDraft,
  reportPage,
  restoreDraft,
  safeUrl,
  startOfCode,
  tablesThatFit,
} from "@/lib/notes";
import { translations } from "@/i18n";
import { groundAt, instanceColor, palettesFor } from "@/lib/palette";

describe("drafts", () => {
  const drafts = ["text", "password", "code"].reduce<NoteDraft[]>(
    (list, type) => addDraft(list, emptyBlock(type as NoteBlockType)),
    [],
  );

  it("gives every block its own id", () => {
    expect(new Set(drafts.map(({ id }) => id)).size).toBe(3);
    expect(drafts.map(({ type }) => type)).toEqual(["text", "password", "code"]);
  });

  it("knows a text nobody has started", () => {
    expect(drafts.map(isBlank)).toEqual([true, false, false]);
    expect(isBlank({ ...drafts[0]!, label: "Title" } as NoteDraft)).toBe(false);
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

const english = (key: string): string => {
  const text = key
    .split(".")
    .reduce<unknown>((at, part) => (at as Record<string, unknown>)?.[part], translations.en);
  if (typeof text !== "string") throw new Error(`No text for ${key}`);
  return text;
};

describe("templates", () => {
  it("name every field, and hide only the secrets", () => {
    const fields = TEMPLATE_KEYS.map((key) => {
      const block = newBlock(key, english);
      if (block.type !== "password") throw new Error("Not a block of fields");
      return [
        block.label,
        ...block.entries.map((e) => `${e.secret === false ? "" : "*"}${e.label}`),
      ];
    });
    expect(fields).toEqual([
      ["Credentials", "Address", "Username", "*Password"],
      ["Wi-Fi", "Network name", "*Password"],
      ["API key", "Service", "*Key", "Expires on"],
      ["Bank account", "IBAN", "Account holder"],
      ["Door code", "Address", "*Code"],
    ]);
  });

  it("have a text for every name to choose", () => {
    for (const { name } of FIELD_NAMES) expect(english(`note.names.${name}`)).not.toBe("");
  });

  it("offer a user name, then a website, then a field without a name", () => {
    const entries = [1, 2, 3].reduce<ReturnType<typeof nextEntry>[]>(
      (list) => [...list, nextEntry(list, english)],
      [],
    );
    expect(entries.map(({ label }) => label)).toEqual(["Username", "Website", ""]);
  });
});

describe("outgoing", () => {
  it("sends nothing that only the editor knows", () => {
    const [wifi] = addDraft([], newBlock("wifi", english));
    if (wifi?.type !== "password") throw new Error("Not a block of fields");
    const entries = wifi.entries.map((entry) => ({ ...entry, value: "x", example: "y" }));
    expect(outgoing([{ ...wifi, entries }])).toEqual([
      {
        type: "password",
        label: "Wi-Fi",
        entries: [
          { label: "Network name", value: "x", secret: false },
          { label: "Password", value: "x" },
        ],
      },
    ]);
  });

  it("keeps back the parts of a key that someone left out", () => {
    const key: NoteDraft = {
      ...{ id: 1, type: "sshkey", made: true, leftOut: ["privateKey", "passphrase"] },
      ...{ publicKey: "ssh-ed25519 A", privateKey: "PRIVATE", passphrase: "secret" },
    };
    expect(outgoing([key])).toEqual([
      { type: "sshkey", publicKey: "ssh-ed25519 A", privateKey: "", passphrase: "" },
    ]);
    expect(outgoing([{ ...key, leftOut: ["publicKey", "privateKey", "passphrase"] }])).toEqual([]);
  });
});

describe("restoreDraft", () => {
  const text = (id: number, value = "a"): NoteDraft => ({
    ...{ id, type: "text", format: "plain", text: value },
  });
  const ids = (list: readonly NoteDraft[]) => list.map(({ id }) => id);

  it("puts a block back where it was", () => {
    expect(ids(restoreDraft([text(1), text(3)], { draft: text(2), index: 1 }))).toEqual([1, 2, 3]);
    expect(ids(restoreDraft([text(1)], { draft: text(4), index: 3 }))).toEqual([1, 4]);
  });

  it("replaces the empty text that came in its place", () => {
    expect(isFresh([text(2, "")])).toBe(true);
    expect(ids(restoreDraft([text(2, "")], { draft: text(1), index: 0 }))).toEqual([1]);
  });

  it("gives it another number when its own is taken", () => {
    expect(ids(restoreDraft([text(1), text(2)], { draft: text(2), index: 1 }))).toEqual([1, 3, 2]);
  });
});

describe("startOfCode", () => {
  it("folds what is long, in lines or in one", () => {
    expect(startOfCode(Array(9).fill("a").join("\n"))).toBeNull();
    expect(startOfCode(Array(12).fill("a").join("\n"))).toEqual({
      start: Array(9).fill("a").join("\n"),
      lines: 12,
    });
    expect(startOfCode("a".repeat(2000))?.start).toHaveLength(1000);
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

  it("stays readable on the ground with any color of an instance", () => {
    for (const color of [null, "#7c3aed", "#facc15", "#ef4444", "#2563eb", "#ffffff", "#000000"]) {
      for (const colors of Object.values(palettesFor(color))) {
        for (const text of [colors.text, colors.muted, colors.danger, colors.accentText]) {
          for (const ground of [colors.groundTop, colors.groundBottom, colors.solid]) {
            const ratio = contrast(parseHex(text), parseHex(ground));
            expect(ratio, `${text} on ${ground} for ${color}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });

  it("runs from the top of the ground to its bottom", () => {
    const colors = palettesFor(null).dark;
    expect(groundAt(colors, 0)).toBe(colors.groundTop);
    expect(groundAt(colors, 2)).toBe(colors.groundBottom);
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
