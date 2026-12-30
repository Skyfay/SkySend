import { describe, expect, it, vi } from "vitest";

vi.mock("expo-file-system", () => ({}));
vi.mock("@/i18n", () => ({ default: { language: "en", t: (key: string) => key } }));

import type { ServerConfig } from "@skysend/transfer";
import { misfitInList, misfitOf, type Waiting } from "@/lib/fitting";
import type { PublicInstance } from "@/lib/instances";

const GB = 1024 ** 3;
const files: Waiting = {
  ...{ kind: "file", count: 200, size: 8 * GB, stored: 8 * GB + 100 },
  ...{ expireSec: 3600, limit: 10 },
};
const note: Waiting = { ...files, kind: "note", count: 1, size: 1000, stored: 1016, limit: 0 };
const config = {
  enabledServices: ["file", "note"],
  fileMaxFilesPerUpload: 200,
  fileMaxSize: 8 * GB,
  fileExpireOptions: [60, 3600],
  fileDownloadOptions: [1, 10],
  noteMaxSize: 1000,
  noteExpireOptions: [60, 3600],
  noteViewOptions: [0, 1],
} as unknown as ServerConfig;

describe("what the public list tells", () => {
  const server = (change: Partial<PublicInstance>): PublicInstance => ({
    ...{ name: "a", url: "https://a.example", online: true },
    ...change,
  });

  it("rules out a server that is too small, at once or for a day", () => {
    const tooLarge = (size: string) => ({ key: "problem.tooLarge", size });
    expect(misfitInList(files, server({ fileMaxSize: 5 * GB }))).toEqual(tooLarge("5 GB"));
    expect(misfitInList(files, server({ fileMaxSize: 8 * GB }))).toBeNull();
    expect(
      misfitInList(files, server({ fileMaxSize: 8 * GB, fileUploadQuotaBytes: 8 * GB })),
    ).toEqual(tooLarge("8 GB"));
    expect(misfitInList(note, server({ noteMaxSize: 999 }))?.key).toBe("problem.tooLarge");
  });

  it("rules out one that takes fewer files or keeps links shorter", () => {
    expect(misfitInList(files, server({ fileMaxFilesPerUpload: 100 }))).toEqual({
      key: "problem.tooMany",
      count: 100,
    });
    expect(misfitInList(files, server({ fileMaxFilesPerUpload: 200 }))).toBeNull();
    expect(misfitInList(files, server({ fileMaxExpiry: 3599 }))?.key).toBe("send.expires");
    expect(misfitInList(files, server({ fileMaxDownloads: 9 }))?.key).toBe("send.downloads");
    expect(misfitInList(files, server({ enabledServices: ["note"] }))?.key).toBe("send.offFiles");
    expect(misfitInList({ ...note, limit: 5 }, server({ noteMaxViews: 1 }))?.key).toBe(
      "send.views",
    );
  });

  it("rules out nothing it does not know", () => {
    expect(misfitInList(files, server({}))).toBeNull();
    expect(misfitInList(files, server({ fileUploadQuotaBytes: 0 }))).toBeNull();
    expect(misfitInList(files, undefined)).toBeNull();
    expect(misfitInList(null, server({ fileMaxSize: 1 }))).toBeNull();
    // The limits of files say nothing on notes, and the list not whether views can be unlimited.
    expect(misfitInList(note, server({ fileMaxSize: 1, fileMaxFilesPerUpload: 0 }))).toBeNull();
    expect(misfitInList(note, server({ noteMaxViews: 100 }))).toBeNull();
  });
});

describe("what the server itself tells", () => {
  const key = (what: Waiting, change: Partial<ServerConfig>, remaining: number | null = null) =>
    misfitOf(what, { ...config, ...change }, remaining)?.key;

  it("takes what fits exactly", () => {
    expect(misfitOf(files, config, files.stored)).toBeNull();
    expect(misfitOf(note, config, note.stored)).toBeNull();
  });

  it("names what does not fit", () => {
    expect(misfitOf(files, { ...config, fileMaxFilesPerUpload: 100 }, null)).toEqual({
      key: "problem.tooMany",
      count: 100,
    });
    expect(misfitOf(files, { ...config, fileMaxSize: 5 * GB }, null)).toEqual({
      key: "problem.tooLarge",
      size: "5 GB",
    });
    expect(key(files, {}, files.stored - 1)).toBe("quota.doesNotFit");
    expect(key(files, { enabledServices: ["note"] })).toBe("send.offFiles");
    expect(key(note, { enabledServices: ["file"] })).toBe("send.offNote");
    expect(key(note, { noteMaxSize: 999 })).toBe("problem.tooLarge");
    expect(key(note, { fileMaxFilesPerUpload: 0, fileMaxSize: 0 })).toBeUndefined();
  });

  it("never changes a setting, but says which one is missing", () => {
    expect(key(files, { fileExpireOptions: [60] })).toBe("send.expires");
    expect(misfitOf(files, { ...config, fileDownloadOptions: [1] }, null)).toEqual({
      key: "send.downloads",
      value: "10",
    });
    expect(misfitOf(note, { ...config, noteViewOptions: [1] }, null)).toEqual({
      key: "send.views",
      value: null,
    });
  });
});
