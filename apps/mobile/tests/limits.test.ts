import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerConfig } from "@skysend/transfer";
import { fetchPublicInstances, type PublicInstance } from "@/lib/instances";
import { limitsOf, neededFor } from "@/lib/limits";

const config = {
  enabledServices: ["file", "note"],
  fileMaxSize: 100,
  fileMaxFilesPerUpload: 50,
  fileExpireOptions: [60, 3600],
  fileDownloadOptions: [1, 10],
  fileUploadQuotaBytes: 500,
  fileUploadQuotaWindow: 86400,
  noteMaxSize: 10,
  noteExpireOptions: [60],
  noteViewOptions: [0, 1, 100],
  noteUploadQuotaBytes: 0,
  noteUploadQuotaWindow: 86400,
  forceFilePassword: false,
  forceNotePassword: false,
  oidcProtectFiles: false,
  oidcProtectNotes: false,
} as unknown as ServerConfig;

/** An entry as the list has it, with more than the app reads. */
const entry = {
  name: "a.example",
  url: "https://a.example/",
  online: true,
  version: "3.7.0",
  contact: { label: "Contact", url: "https://a.example/contact", abuse: "abuse@a.example" },
  enabledServices: ["file", "note"],
  fileMaxSize: 80,
  fileMaxFilesPerUpload: 40,
  fileMaxExpiry: 3600,
  fileMaxDownloads: 10,
  fileUploadQuotaBytes: 0,
  fileUploadQuotaWindow: 86400,
  noteMaxSize: 10,
  noteMaxExpiry: 60,
  noteMaxViews: 100,
};

afterEach(() => vi.unstubAllGlobals());
async function read(change: object): Promise<PublicInstance> {
  const body = { instances: [{ ...entry, ...change }] };
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify(body))));
  return (await fetchPublicInstances())[0]!;
}

describe("limitsOf", () => {
  it("takes the word of the server before the one of the list", async () => {
    const limits = limitsOf(config, await read({}))!;
    expect(limits.file).toEqual({
      ...{ size: 100, count: 50, expiry: 3600, uses: 10, perDay: 500, window: 86400 },
    });
    expect(limits.note?.uses).toBe(0);
  });

  it("goes by the list until then, but leaves open what the list cannot know", async () => {
    const limits = limitsOf(null, await read({}))!;
    expect(limits.file).toEqual({
      ...{ size: 80, count: 40, expiry: 3600, uses: 10, perDay: 0, window: 86400 },
    });
    expect(limits.note).toEqual({ size: 10, expiry: 60 });
  });

  it("knows nothing of a server the list did not reach", async () => {
    const down = { online: false, enabledServices: [], fileMaxSize: null, noteMaxSize: null };
    expect(limitsOf(null, await read(down))).toBeNull();
    expect(limitsOf(null, undefined)).toBeNull();
  });

  it("has no limits for what is off", async () => {
    expect(limitsOf({ ...config, enabledServices: ["note"] }, undefined)?.file).toBeNull();
    expect(limitsOf(null, await read({ enabledServices: ["file"] }))?.note).toBeNull();
  });
});

describe("the public list", () => {
  it("opens no address but one with TLS", async () => {
    expect((await read({})).contact?.url).toBe(entry.contact.url);
    for (const url of ["http://a.example", "javascript:alert(1)", "tel:123"]) {
      expect((await read({ contact: { url } })).contact).toBeUndefined();
    }
  });
});

describe("neededFor", () => {
  const needed = (change: Partial<ServerConfig>) => neededFor({ ...config, ...change }, "password");

  it("names what needs a password or a sign-in", () => {
    expect(needed({})).toBe("nothing");
    expect(needed({ forceFilePassword: true })).toBe("files");
    expect(needed({ forceNotePassword: true })).toBe("notes");
    expect(needed({ forceFilePassword: true, forceNotePassword: true })).toBe("everything");
    expect(neededFor({ ...config, oidcProtectNotes: true }, "signIn")).toBe("notes");
  });

  it("does not count what is off", () => {
    expect(needed({ enabledServices: ["file"], forceFilePassword: true })).toBe("everything");
    expect(needed({ enabledServices: ["file"], forceNotePassword: true })).toBe("nothing");
  });
});
