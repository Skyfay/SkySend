import { describe, expect, it, vi } from "vitest";

vi.mock("expo-file-system", () => ({}));

import type { ServerConfig } from "@skysend/transfer";
import type { DraftBlock } from "@web/note-editor";
import { defaultsThatFit, startingOptions } from "@/lib/defaults";
import { isAlbum, isForeign, kindOf, photoName } from "@/lib/names";
import { placeDraft } from "@/lib/notes";
import { passwordLines, strengthOf } from "@/lib/password-parts";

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

describe("isForeign", () => {
  const own = "app.skysend.prototype";

  it("takes files of other apps", () => {
    expect(isForeign("content://media/external/images/media/12", own)).toBe(true);
    expect(isForeign("content://com.example.files/doc?id=1", own)).toBe(true);
  });

  it("refuses files of this app, however they are written", () => {
    for (const uri of [
      "file:///data/data/app.skysend.prototype/files/links.enc",
      "content://app.skysend.prototype.FileSystemFileProvider/files/links.enc",
      "content://app%2Eskysend.prototype.SharingFileProvider/x",
      "content://0@app.skysend.prototype.SharingFileProvider/x",
      "content://%/x",
      "content:///x",
      "",
    ]) {
      expect(isForeign(uri, own), uri).toBe(false);
    }
    expect(isForeign("content://media/1", null)).toBe(false);
  });
});

describe("startingOptions", () => {
  const offered = {
    expireOptions: [60, 3600],
    limitOptions: [0, 1, 10],
    expireSec: 3600,
    limit: 10,
    forcePassword: false,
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

  it("has no way around a password the server requires", () => {
    const wish = { expireSec: null, limit: null, password: false };
    expect(startingOptions(wish, { ...offered, forcePassword: true }).usePassword).toBe(true);
  });
});

describe("defaultsThatFit", () => {
  const config = {
    fileExpireOptions: [60, 3600],
    fileDownloadOptions: [1, 10],
    noteExpireOptions: [60],
    noteViewOptions: [0, 1],
  } as unknown as ServerConfig;

  it("goes back to the suggestion where the server took a value away", () => {
    const wish = { expireSec: 3600, limit: 0, password: true };
    expect(defaultsThatFit({ file: wish, note: wish }, config)).toEqual({
      file: { expireSec: 3600, limit: null, password: true },
      note: { expireSec: null, limit: 0, password: true },
    });
  });

  it("leaves alone what still fits", () => {
    const wish = { expireSec: 60, limit: 1, password: false };
    const defaults = { file: wish, note: wish };
    expect(defaultsThatFit(defaults, config)).toBe(defaults);
  });
});

describe("names", () => {
  it("tells the kind of a file by its ending", () => {
    expect(["a.pdf", "b.tar.gz", ".env", "README", "x.verylong"].map(kindOf)).toEqual([
      "PDF",
      "GZ",
      "",
      "",
      "",
    ]);
  });

  it("names a photo by when it was taken", () => {
    const at = new Date(2026, 11, 7, 9, 5, 3);
    expect(photoName("file:///cache/1f-2b.JPEG", at)).toBe("Photo 2026-12-07 09.05.03.jpg");
    expect(photoName("content://media/7", at)).toBe("Photo 2026-12-07 09.05.03.jpg");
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

describe("isAlbum", () => {
  it("lets a picture stand only for photos and videos", () => {
    expect(isAlbum(["a.jpg", "b.MP4"])).toBe(true);
    expect(isAlbum(["a.jpg", "b.pdf"])).toBe(false);
  });
});
