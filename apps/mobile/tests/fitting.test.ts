import { describe, expect, it, vi } from "vitest";

vi.mock("expo-file-system", () => ({}));
vi.mock("@/i18n", () => ({ default: { language: "en", t: (key: string) => key } }));

import type { ServerConfig } from "@skysend/transfer";
import { misfitOf, tooSmallFor, type Waiting } from "@/lib/fitting";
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
    expect(tooSmallFor(files, server({ fileMaxSize: 5 * GB }))).toBe(5 * GB);
    expect(tooSmallFor(files, server({ fileMaxSize: 8 * GB }))).toBeNull();
    expect(tooSmallFor(files, server({ fileMaxSize: 8 * GB, fileUploadQuotaBytes: 8 * GB }))).toBe(
      8 * GB,
    );
  });

  it("rules out nothing it does not know", () => {
    expect(tooSmallFor(files, server({}))).toBeNull();
    expect(tooSmallFor(files, server({ fileUploadQuotaBytes: 0 }))).toBeNull();
    expect(tooSmallFor(files, undefined)).toBeNull();
    expect(tooSmallFor(note, server({ fileMaxSize: 1 }))).toBeNull();
    expect(tooSmallFor(null, server({ fileMaxSize: 1 }))).toBeNull();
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
