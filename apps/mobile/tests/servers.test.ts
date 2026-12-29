import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchConfig = vi.hoisted(() => vi.fn());

vi.mock("expo-file-system", () => ({
  Paths: {},
  File: class {
    textSync(): string {
      throw new Error("no settings yet");
    }
    writeSync() {}
  },
}));
vi.mock("@/i18n", () => ({ default: { language: "en" } }));
vi.mock("@/lib/api", () => ({
  apiFor: () => ({ fetchConfig, fetchVersion: () => Promise.resolve("1.0.0") }),
}));
vi.mock("@/lib/defaults", () => ({ defaultsThatFit: (defaults: unknown) => defaults }));
vi.mock("@/lib/diagnostics", () => ({ record: () => {} }));
vi.mock("@/lib/problems", () => ({ failureOf: () => ({}) }));

import { CONNECT_MS } from "@/lib/bytes";
import { refreshConfig, serverFailed } from "@/lib/config";
import type { PublicInstance } from "@/lib/instances";
import {
  communityOf,
  instanceOf,
  kindOfServer,
  limitsOf,
  nearest,
  officialOf,
} from "@/lib/servers";
import { chooseServer, setStartWith, settings } from "@/lib/settings";

const instance = (host: string, change: Partial<PublicInstance> = {}): PublicInstance => ({
  name: host,
  url: `https://${host}`,
  online: true,
  ...change,
});
const ch = instance("ch.skysend.app", { flag: "🇨🇭" });
const de = instance("de.skysend.app", { flag: "🇩🇪" });
const down = instance("us.skysend.app", { flag: "🇺🇸", online: false });
const other = instance("send.example.org", { flag: "🇩🇪" });
const otherDown = instance("down.example.org", { online: false });
const list = [ch, other, de, down, otherDown];

describe("the servers on offer", () => {
  it("are the ones that answer, by who runs them", () => {
    expect(officialOf(list)).toEqual([ch, de]);
    expect(communityOf(list)).toEqual([other]);
  });

  it("hold the official one without the list", () => {
    for (const none of [null, "failed"] as const) {
      expect(officialOf(none).map(({ url }) => url)).toEqual([ch.url]);
      expect(communityOf(none)).toEqual([]);
    }
  });

  it("start with the one of the region", () => {
    expect(nearest([ch, de], "DE")).toBe(de);
    expect(nearest([ch, de], "de")).toBe(de);
    for (const region of ["FR", "419", "", null, undefined]) {
      expect(nearest([ch, de], region)).toBe(ch);
    }
    expect(nearest([], "CH")).toBeUndefined();
  });
});

describe("kindOfServer", () => {
  it("tells who runs a server, also while it is down", () => {
    expect(kindOfServer(down.url, list)).toBe("official");
    expect(kindOfServer(otherDown.url, list)).toBe("community");
    expect(kindOfServer("https://mine.example", list)).toBe("own");
  });

  it("does not guess without the list", () => {
    expect(kindOfServer(ch.url, null)).toBe("official");
    expect(kindOfServer(other.url, null)).toBeNull();
    expect(kindOfServer(other.url, "failed")).toBeNull();
    expect(instanceOf(other.url, "failed")).toBeUndefined();
  });
});

describe("limitsOf", () => {
  const t = (key: string, { size }: { size: string }) => `${key} ${size}`;

  it("leaves out what a server does not limit", () => {
    const gb = 1024 ** 3;
    expect(limitsOf(instance("a", { fileMaxSize: 8 * gb, fileUploadQuotaBytes: 0 }), t)).toEqual({
      size: "server.upTo 8 GB",
      perDay: null,
    });
    expect(limitsOf(undefined, t)).toEqual({ size: null, perDay: null });
  });
});

describe("another server for now", () => {
  it("leaves the one the app starts with", () => {
    chooseServer(ch.url, null);
    setStartWith(ch.url);
    chooseServer(other.url, null);
    expect(settings.get()).toMatchObject({ server: other.url, startWith: ch.url });
    expect(settings.get().servers.map(({ url }) => url)).toEqual([other.url, ch.url]);
  });
});

describe("a server that does not answer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchConfig.mockReset();
    // A server nothing is known of yet.
    chooseServer(`https://${Math.random()}.example`, null);
  });
  afterEach(() => vi.useRealTimers());

  it("counts as silent soon, and comes back by itself when it answers late", async () => {
    let answer = (_config: object) => {};
    fetchConfig.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const asked = refreshConfig();
    await vi.advanceTimersByTimeAsync(CONNECT_MS - 1);
    expect(serverFailed()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(serverFailed()).toBe(true);
    answer({});
    await asked;
    expect(serverFailed()).toBe(false);
  });

  it("counts at once when it refuses", async () => {
    fetchConfig.mockRejectedValue(new Error("refused"));
    await refreshConfig();
    expect(serverFailed()).toBe(true);
  });

  it("is not given up again by an older request", async () => {
    let refuse = (_err: Error) => {};
    fetchConfig.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
    const first = refreshConfig();
    let answer = (_config: object) => {};
    fetchConfig.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const second = refreshConfig();
    refuse(new Error("refused"));
    await first;
    expect(serverFailed()).toBe(false);
    answer({});
    await second;
    expect(serverFailed()).toBe(false);
  });

  it("changes nothing once a server answered", async () => {
    fetchConfig.mockResolvedValueOnce({});
    await refreshConfig();
    fetchConfig.mockRejectedValueOnce(new Error("refused"));
    await refreshConfig();
    expect(serverFailed()).toBe(false);
  });
});
