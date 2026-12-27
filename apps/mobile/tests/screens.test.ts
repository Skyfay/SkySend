import { describe, expect, it, vi } from "vitest";

vi.mock("expo-file-system", () => ({}));

import type { DraftBlock } from "@web/note-editor";
import { startingOptions } from "@/lib/defaults";
import { downloadRows } from "@/lib/download-rows";
import { placeDraft } from "@/lib/notes";
import { passwordLines, strengthOf } from "@/lib/password-parts";
import type { Received } from "@/lib/received";

describe("placeDraft", () => {
  const drafts = [1, 2, 3].map((id): DraftBlock => ({
    id,
    type: "text",
    format: "plain",
    text: "",
  }));
  const ids = (list: readonly DraftBlock[]) => list.map(({ id }) => id);

  it("moves a block to where it was dropped", () => {
    expect(ids(placeDraft(drafts, 1, 2))).toEqual([2, 3, 1]);
    expect(ids(placeDraft(drafts, 3, 0))).toEqual([3, 1, 2]);
    expect(ids(placeDraft(drafts, 2, 1))).toEqual([1, 2, 3]);
  });

  it("leaves the list alone when the block is gone", () => {
    expect(ids(placeDraft(drafts, 9, 0))).toEqual([1, 2, 3]);
  });
});

describe("startingOptions", () => {
  const offered = {
    expireOptions: [60, 3600],
    limitOptions: [0, 1, 10],
    expireSec: 3600,
    limit: 10,
  };

  it("takes the wish only where the server offers it", () => {
    expect(startingOptions({ expireSec: 60, limit: 0, password: true }, offered)).toEqual({
      expireSec: 60,
      limit: 0,
      usePassword: true,
    });
    expect(startingOptions({ expireSec: 61, limit: null, password: false }, offered)).toEqual({
      expireSec: 3600,
      limit: 10,
      usePassword: false,
    });
  });
});

describe("downloadRows", () => {
  it("puts photos in rows of three and lists the rest below", () => {
    const names = ["a.jpg", "b.pdf", "c.png", "d.mov", "e.heic"];
    const item = {
      id: "7",
      size: 5,
      files: names.map((name) => ({ id: name, name, size: 1 })),
    } as unknown as Received;
    const rows = downloadRows([item]);
    expect(rows.map(({ kind }) => kind)).toEqual(["group", "media", "media", "file"]);
    expect(rows.flatMap((row) => (row.kind === "media" ? [row.files.length] : []))).toEqual([3, 1]);
    expect(new Set(rows.map(({ key }) => key)).size).toBe(rows.length);
  });
});

describe("passwordLines", () => {
  const text = (password: string) =>
    passwordLines(password).map((line) => line.map((part) => part.text).join(""));

  it("splits into even lines and loses nothing", () => {
    expect(text("abcdefghijkl")).toEqual(["abcdefghijkl"]);
    expect(text("kV7m-Qx2pR!9tLw#4fHz")).toEqual(["kV7m-Qx2pR", "!9tLw#4fHz"]);
    for (const length of [8, 13, 33, 64]) {
      const password = "aB3$".repeat(16).slice(0, length);
      const lines = text(password);
      expect(lines.join("")).toBe(password);
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(16);
    }
  });

  it("marks digits and symbols", () => {
    expect(passwordLines("ab12-")).toEqual([
      [
        { kind: "letter", text: "ab" },
        { kind: "digit", text: "12" },
        { kind: "symbol", text: "-" },
      ],
    ]);
  });
});

describe("strengthOf", () => {
  it("rises with the bits", () => {
    expect([40, 60, 80, 130].map(strengthOf)).toEqual(["weak", "fair", "strong", "veryStrong"]);
  });
});
