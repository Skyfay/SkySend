import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-localization", () => ({ getLocales: () => [{ languageCode: "de" }] }));
vi.mock("expo-file-system", () => ({
  File: class {
    textSync(): string {
      throw new Error("no settings yet");
    }
  },
  Paths: { document: "" },
}));

import i18n from "@/i18n";
import { abortable, CancelledError, createSpeedMeter, joinParts, zipName } from "@/lib/bytes";
import { formatBytes, formatSpan, formatSpanAfter, timeLeft } from "@/lib/format";
import { colorOf, defaultsOf, serverFrom, settings, settingsFrom } from "@/lib/settings";

describe("format", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("de");
  });

  it("writes sizes with the decimal sign of the language", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1,5 KB");
    expect(formatBytes(1536, "en")).toBe("1.5 KB");
    expect(formatBytes(250 * 1024 ** 2)).toBe("250 MB");
  });

  it("names a span by the largest unit that divides it", () => {
    expect(formatSpan(604_800)).toBe("7 Tage");
    expect(formatSpan(5400)).toBe("90 Minuten");
    expect(formatSpan(3600)).toBe("1 Stunde");
  });

  it("uses the dative for days behind a preposition", () => {
    expect(formatSpanAfter(604_800)).toBe("7 Tagen");
    expect(formatSpanAfter(86_400)).toBe("1 Tag");
    expect(formatSpanAfter(7200)).toBe("2 Stunden");
  });

  it("says what is left in one unit, and nothing once it passed", () => {
    expect(timeLeft(90_000_000, 0)).toBe("1 Tag");
    expect(timeLeft(86_398_000, 0)).toBe("1 Tag");
    expect(timeLeft((7 * 86_400 - 240) * 1000, 0)).toBe("7 Tagen");
    expect(timeLeft(59_000, 0)).toBe("59 Sekunden");
    expect(timeLeft(0, 1000)).toBeNull();
  });
});

describe("serverFrom", () => {
  it("takes what people type and keeps only the origin", () => {
    expect(serverFrom(" send.example.com/ ")).toBe("https://send.example.com");
    expect(serverFrom("https://send.example.com/file/1#key")).toBe("https://send.example.com");
    expect(serverFrom("http://10.0.2.2:3100")).toBe("http://10.0.2.2:3100");
  });

  it("refuses what is no server", () => {
    for (const text of ["", "  ", "example", "https://", "ftp://example.com/a b"]) {
      expect(serverFrom(text)).toBeNull();
    }
  });
});

const nothing = { linkDefaults: {}, introSeen: false };

describe("settings", () => {
  const [a, b] = ["https://a.example", "https://b.example"];

  it("starts without a server", () => {
    expect(settings.get()).toEqual({ server: null, servers: [], startWith: null, ...nothing });
    expect(settingsFrom("nonsense")).toEqual(settings.get());
  });

  it("starts with the fixed server and asks without one", () => {
    const servers = [
      { url: a, color: "#7c3aed" },
      { url: b, color: null },
    ];
    expect(settingsFrom({ servers, startWith: a }).server).toBe(a);
    expect(colorOf(settingsFrom({ servers, startWith: a }))).toBe("#7c3aed");
    expect(colorOf(settingsFrom({ servers, startWith: b }))).toBeNull();
    expect(settingsFrom({ servers, startWith: null })).toEqual({
      server: null,
      servers,
      startWith: null,
      ...nothing,
    });
  });

  it("keeps the server that the first version saved as a known one", () => {
    expect(settingsFrom({ server: a })).toEqual({
      server: null,
      servers: [{ url: a, color: null }],
      startWith: null,
      ...nothing,
    });
  });
});

describe("link defaults", () => {
  const [a, b] = ["https://a.example", "https://b.example"];
  const own = { expireSec: 60, limit: 1, password: true };
  const none = { expireSec: null, limit: null, password: false };

  it("belong to one server each", () => {
    const saved = settingsFrom({ linkDefaults: { [a]: { file: own } } });
    expect(defaultsOf(saved, a)).toEqual({ file: own, note: none });
    expect(defaultsOf(saved, b)).toEqual({ file: none, note: none });
  });

  it("survive a damaged entry", () => {
    const saved = settingsFrom({ startWith: a, linkDefaults: { [a]: { file: 7, note: own } } });
    expect(saved.server).toBe(a);
    expect(defaultsOf(saved, a)).toEqual({ file: none, note: own });
  });
});

describe("bytes", () => {
  it("joins the pieces of a chunk", () => {
    expect(joinParts([new Uint8Array([1, 2]), new Uint8Array([3])], 3)).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  it("stops a stream at its next read and closes the source", async () => {
    const cancel = vi.fn();
    const source = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(1)),
      cancel,
    });
    const stop = new AbortController();
    const reader = abortable(source, stop.signal).getReader();
    expect((await reader.read()).done).toBe(false);
    stop.abort();
    await expect(reader.read()).rejects.toBeInstanceOf(CancelledError);
    expect(cancel).toHaveBeenCalled();
  });

  it("names a zip by its day", () => {
    expect(zipName(new Date(2026, 0, 5))).toBe("skysend-2026-01-05.zip");
  });

  it("measures the speed of the last seconds only", () => {
    const speed = createSpeedMeter(1000);
    expect(speed(0, 0)).toBe(0);
    expect(speed(1000, 500)).toBe(2000);
    expect(speed(1000, 5000)).toBe(0);
  });
});
