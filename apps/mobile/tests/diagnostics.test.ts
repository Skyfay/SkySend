import { beforeEach, describe, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({ disk: new Map<string, string>() }));

vi.mock("expo-localization", () => ({ getLocales: () => [{ languageCode: "en" }] }));
vi.mock("expo-file-system", () => ({
  File: class {
    constructor(
      _folder: unknown,
      public name: string,
    ) {}
    get exists() {
      return phone.disk.has(this.name);
    }
    get uri() {
      return `file:///cache/${this.name}`;
    }
    textSync() {
      return phone.disk.get(this.name)!;
    }
    writeSync(text: string) {
      phone.disk.set(this.name, text);
    }
    delete() {
      phone.disk.delete(this.name);
    }
  },
  Paths: { cache: "" },
}));

import { ApiError } from "@skysend/transfer";
import { CancelledError } from "@/lib/bytes";
import {
  countStep,
  deleteLog,
  entriesFrom,
  log,
  logText,
  record,
  sizeStep,
  startLog,
  type LogEvent,
} from "@/lib/diagnostics";
import { AppError, DeniedError, failureOf, noted } from "@/lib/problems";

/** One of everything that must never leave the device with the log. */
const SECRETS = {
  link: "https://send.private.example/file/Ab3dEf6hIj#c2VjcmV0LWtleS1vZi10aGUtbGluaw",
  server: "send.private.example",
  id: "Ab3dEf6hIj",
  key: "c2VjcmV0LWtleS1vZi10aGUtbGluaw",
  token: "eyJhbGciOiJIUzI1NiJ9.eyJuYW1lIjoiTGVhIn0.c2ln",
  password: "wolke-ziegel-47",
  file: "Kuendigung Meier.pdf",
  path: "/var/mobile/Containers/Data/Application/5B1C/Library/Caches/Kuendigung Meier.pdf",
  mail: "lea.meier@private.example",
  address: "203.0.113.77",
  address6: "2001:db8::77",
  device: "Leas iPhone",
};
const everything = Object.values(SECRETS).join(" ");

/** The log as someone gets it, and as it lies on the disk. */
const written = () =>
  logText(log.get(), ["SkySend 3.5.0 (1)", "iOS 26.1", "iPhone 17 Pro"], 9 * 1024 ** 3) +
  [...phone.disk.values()].join("\n");

const expectNoSecret = () => {
  const text = written();
  for (const [name, secret] of Object.entries(SECRETS)) expect(text, name).not.toContain(secret);
};

beforeEach(() => {
  deleteLog();
  phone.disk.clear();
});

describe("what gets into the log", () => {
  it("never holds what an error says", async () => {
    const native = Object.assign(new Error(`Could not read ${everything} (Code=-1005)`), {
      code: "ERR_FILE_NOT_READABLE",
    });
    const named = Object.assign(new Error("x"), { name: SECRETS.file, code: SECRETS.token });
    const upper = Object.assign(new Error("x"), { code: "ERR_LEAS IPHONE" });
    const inStack = new Error(everything);
    inStack.stack = `Error: ${everything}\n    at ${SECRETS.link}\n    at send (${SECRETS.path}:1:4711)`;
    const errors = [
      native,
      named,
      upper,
      inStack,
      new TypeError(everything),
      new ApiError(418, everything),
      new AppError("tooLarge", { size: 1, name: SECRETS.file }),
      new DeniedError(everything),
      everything,
      { message: everything },
      null,
    ];
    for (const err of errors) {
      await expect(noted("find-link", () => Promise.reject(err as Error))).rejects.toBe(err);
      record({ event: "crash", ...failureOf(err) });
    }
    expect(log.get()).toHaveLength(errors.length * 2);
    expectNoSecret();
    expect(written()).toContain("frames=1:4711");
    expect(written()).toContain("code=ERR_FILE_NOT_READABLE  native=-1005");
    expect(written()).toContain("status=418");
  });

  it("drops an event with anything it does not know", () => {
    const events = [
      { event: "start", name: SECRETS.file },
      { event: everything },
      { event: "crash", message: everything },
      { event: "crash", type: SECRETS.device },
      { event: "crash", code: SECRETS.key },
      { event: "crash", frames: [SECRETS.address] },
      { event: "transfer", kind: "send", size: SECRETS.file },
      { event: "action", action: "sign-in", result: SECRETS.mail },
      { event: "server", state: SECRETS.server },
    ];
    for (const event of events) record(event as unknown as LogEvent);
    expect(log.get()).toEqual([]);
    expectNoSecret();
  });

  it("takes nothing but a version from a server", () => {
    for (const version of [SECRETS.server, `3.5.0-${SECRETS.server}`, SECRETS.address, "3.5"]) {
      record({ event: "server", state: "answers", version });
    }
    expectNoSecret();
    expect(written()).toContain("Server unknown");
    record({ event: "server", state: "answers", version: "3.6.0-beta.1" });
    expect(written()).toContain("Server 3.6.0-beta.1");
  });

  it("does not trust its own file", () => {
    phone.disk.set(
      "diagnostics.jsonl",
      [
        everything,
        JSON.stringify({ at: Date.now(), of: { event: "start", note: everything } }),
        JSON.stringify({ at: Date.now(), of: { event: "network", state: "offline" } }),
      ].join("\n"),
    );
    startLog();
    expect(log.get().map(({ of }) => of.event)).toEqual(["network", "start"]);
    expectNoSecret();
  });
});

describe("the log", () => {
  it("notes how an action ended", async () => {
    await noted("sign-in", async () => true);
    await noted("pair-receive", () => Promise.reject(new CancelledError())).catch(() => {});
    expect(log.get().map(({ of }) => of)).toEqual([
      { event: "action", action: "sign-in", result: "done" },
      { event: "action", action: "pair-receive", result: "cancelled" },
    ]);
  });

  it("notes the state of the server only when it changes", () => {
    for (const state of ["answers", "answers", "fails", "fails", "answers"] as const) {
      record({ event: "server", state });
    }
    expect(log.get()).toHaveLength(3);
  });

  it("forgets what is old and stays small", () => {
    const now = Date.now();
    const line = (at: number) => JSON.stringify({ at, of: { event: "start" } });
    expect(entriesFrom([line(now - 8 * 86_400_000), line(now)].join("\n"), now)).toHaveLength(1);
    for (let i = 0; i < 500; i++) record({ event: "app", state: "active" });
    expect(log.get()).toHaveLength(400);
  });

  it("leaves nothing behind when it is deleted", () => {
    record({ event: "start" });
    expect(phone.disk.size).toBe(1);
    deleteLog();
    expect(phone.disk.size).toBe(0);
    expect(log.get()).toEqual([]);
  });

  it("names sizes and numbers only roughly", () => {
    expect([0, 1024 ** 2, 500 * 1024 ** 2, 20 * 1024 ** 3].map(sizeStep)).toEqual([
      "under 1 MB",
      "1-10 MB",
      "100 MB-1 GB",
      "over 10 GB",
    ]);
    expect([1, 2, 6, 21].map(countStep)).toEqual(["1", "2-5", "6-20", "over 20"]);
  });
});
