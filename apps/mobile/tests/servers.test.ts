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
  nearestFirst,
  officialOf,
  noteSilence,
  silent,
  SUGGESTED,
  suggestedOf,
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
  it("are split by who runs them, the ones that are down last", () => {
    expect(officialOf([down, ch, de])).toEqual([ch, de, down]);
    expect(communityOf(list)).toEqual([other, otherDown]);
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
    expect(nearest([ch, down], "US")).toBe(ch);
    expect(nearest([down], "CH")).toBe(down);
  });
});

describe("the community servers on a page", () => {
  const swiss = instance("ch.example", { flag: "🇨🇭" });
  const german = instance("de.example", { flag: "🇩🇪" });
  const dutch = instance("nl.example", { flag: "🇳🇱" });
  const american = instance("us.example", { flag: "🇺🇸" });
  const japanese = instance("jp.example", { flag: "🇯🇵" });
  const nowhere = instance("no-flag.example");
  const all = [nowhere, japanese, american, dutch, german, swiss];

  it("start with the same country, then the same part of the world", () => {
    const from = (region: string) => nearestFirst(all, region);
    expect(from("CH")[0]).toBe(swiss);
    expect(new Set(from("ch").slice(1, 3))).toEqual(new Set([german, dutch]));
    expect(new Set(from("FR").slice(0, 3))).toEqual(new Set([swiss, german, dutch]));
    expect(from("US")[0]).toBe(american);
    expect(from("CA")[0]).toBe(american);
    expect(from("BR")[0]).toBe(american);
    expect(from("AU")[0]).toBe(japanese);
  });

  it("end with the ones that are down, also close by", () => {
    const near = instance("down.example", { flag: "🇨🇭", online: false });
    const order = nearestFirst([near, ...all], "CH");
    expect(order.at(-1)).toBe(near);
    expect(order[0]).toBe(swiss);
    expect(suggestedOf(nearestFirst([near, american, dutch], "CH"), null)).toEqual([
      dutch,
      american,
      near,
    ]);
  });

  it("are all there without a region, in an order that stays", () => {
    for (const region of ["419", "", null, undefined]) {
      const order = nearestFirst(all, region);
      expect(new Set(order)).toEqual(new Set(all));
      expect(nearestFirst([...all].reverse(), region)).toEqual(order);
    }
  });

  it("are a few, with the selected one among them", () => {
    const some = [swiss, german, dutch, american];
    expect(suggestedOf(some, null)).toEqual([swiss, german, dutch]);
    expect(suggestedOf(some, dutch.url)).toEqual([swiss, german, dutch]);
    expect(suggestedOf(some, american.url)).toEqual([american, swiss, german]);
    expect(suggestedOf(some, "https://mine.example")).toHaveLength(SUGGESTED);
    expect(suggestedOf([swiss], null)).toEqual([swiss]);
    expect(suggestedOf([], null)).toEqual([]);
  });

  it("are marked while they do not answer", () => {
    noteSilence(swiss.url, true);
    noteSilence(german.url, true);
    noteSilence(swiss.url, false);
    expect([...silent.get()]).toEqual([german.url]);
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
