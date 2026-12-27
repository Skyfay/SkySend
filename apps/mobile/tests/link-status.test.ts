import { ApiError } from "@skysend/transfer";
import { beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({ fetchInfo: vi.fn(), fetchNoteInfo: vi.fn() }));
const written = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFor: () => server }));
vi.mock("@/lib/links", async () => {
  const { createStore } = await import("@/lib/store");
  return { links: createStore([]), loadLinks: async () => {}, updateLinks: written };
});

import { refreshLinks } from "@/lib/link-status";
import { links, type SavedLink } from "@/lib/links";
import { folderName, isMedia, numberedName } from "@/lib/names";

const link = (id: string, more: Partial<SavedLink> = {}): SavedLink => ({
  id,
  type: "file",
  server: "https://send.example",
  url: `https://send.example/file/${id}#key`,
  ownerToken: "token",
  names: ["a.txt"],
  size: 1,
  limit: 3,
  hasPassword: false,
  expiresAt: Date.now() + 60_000,
  ...more,
});

describe("refreshLinks", () => {
  beforeEach(() => vi.clearAllMocks());
  const found = () => written.mock.calls[0]![0] as Map<string, unknown>;

  it("notes the count of files and notes", async () => {
    links.set([link("f"), link("n", { type: "note" })]);
    server.fetchInfo.mockResolvedValue({ downloadCount: 2 });
    server.fetchNoteInfo.mockResolvedValue({ viewCount: 1 });
    expect(await refreshLinks()).toBe(true);
    expect(found().get("f")).toEqual({ used: 2, gone: false });
    expect(found().get("n")).toEqual({ used: 1, gone: false });
  });

  it("takes what the server no longer has as gone and any other problem as no answer", async () => {
    links.set([link("a"), link("b"), link("c"), link("d"), link("e")]);
    server.fetchInfo.mockImplementation((id: string) => {
      if (id === "a") throw new ApiError(404, "Upload not found");
      if (id === "b") throw new ApiError(410, "Download limit reached");
      if (id === "c") throw new ApiError(429, "Too many");
      // A proxy in front of a server that is down.
      if (id === "e") throw new ApiError(404, "Request failed (404)");
      throw new TypeError("Network request failed");
    });
    expect(await refreshLinks()).toBe(false);
    expect([...found().keys()].sort()).toEqual(["a", "b"]);
    expect(found().get("a")).toEqual({ used: 0, gone: true });
  });

  it("leaves out what is over already", async () => {
    links.set([link("old", { expiresAt: 1 }), link("gone", { gone: true })]);
    expect(await refreshLinks()).toBe(true);
    expect(server.fetchInfo).not.toHaveBeenCalled();
  });
});

describe("names", () => {
  it("numbers a name before its extension", () => {
    expect(numberedName("clip.mov", 1)).toBe("clip.mov");
    expect(numberedName("clip.mov", 2)).toBe("clip (2).mov");
    expect(numberedName("archive.tar.gz", 3)).toBe("archive.tar (3).gz");
    expect(numberedName(".env", 2)).toBe(".env (2)");
    expect(numberedName("README", 2)).toBe("README (2)");
  });

  it("names the folder of an address", () => {
    expect(folderName("file:///a/Mobile%20Documents/com~apple~CloudDocs/")).toBe("iCloud Drive");
    expect(folderName("file:///a/com~apple~CloudDocs/My%20files/")).toBe("My files");
    expect(folderName("file:///a/File%20Provider%20Storage")).toBeNull();
    expect(
      folderName("content://com.android.externalstorage.documents/tree/primary%3ADownload"),
    ).toBe("Download");
  });

  it("knows what the photo library takes", () => {
    expect(isMedia("IMG_1.HEIC")).toBe(true);
    expect(isMedia("movie.mp4")).toBe(true);
    expect(isMedia("report.pdf")).toBe(false);
  });
});
