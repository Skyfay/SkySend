import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { Hono } from "hono";
import { z } from "zod";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import { parsePairCode, type MlKem1024, type PairDevice } from "@skysend/crypto";
import {
  ApiError,
  createApiClient,
  pairingSupported,
  receivePairedLink,
  startPairSender,
  PairingError,
  type ApiClient,
  type PairSenderEnd,
} from "@skysend/transfer";
import { createTestStorage } from "./helpers.js";
import type { Config } from "../src/lib/config.js";

// The pairing routes with the relay behind them, driven by the shared client and the pairing
// flow of @skysend/transfer, the code the web app and the CLI run.

vi.mock("../src/lib/config.js", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/config.js")>()),
  getConfig: vi.fn(),
}));

import { getConfig, loadConfig } from "../src/lib/config.js";
import { createPairRelay, type PairLimits } from "../src/lib/pair-channels.js";
import { createPairRoute } from "../src/routes/pair.js";
import { createConfigRoute } from "../src/routes/config.js";

const kem: MlKem1024 = {
  keygen(seed) {
    const { publicKey, secretKey } = ml_kem1024.keygen(seed);
    return { ek: publicKey, dk: secretKey };
  },
  encapsulate(ek, m) {
    const { cipherText, sharedSecret } = ml_kem1024.encapsulate(ek, m);
    return { ct: cipherText, ss: sharedSecret };
  },
  decapsulate: (ct, dk) => ml_kem1024.decapsulate(ct, dk),
};

const ORIGIN = "https://send.example";
const LINK = `${ORIGIN}/file/0f8c3a9e-1d2b-4c5d-8e7f-a1b2c3d4e5f6#AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8`;
const PHONE: PairDevice = { browser: "firefox", system: "android" };

let storageCtx: Awaited<ReturnType<typeof createTestStorage>>;
let api: ApiClient;
let app: Hono;

function mount(limits: Partial<PairLimits> = {}, channelDigits?: number) {
  const relay = createPairRelay({ channelDigits, limits: { waitMs: 100, ...limits } });
  app = new Hono();
  app.route("/api/pair", createPairRoute(relay));
  app.route("/api/config", createConfigRoute());
  api = createApiClient({
    baseUrl: "http://localhost",
    fetch: (input, init) => Promise.resolve(app.request(input as string, init)),
  });
  return relay;
}

let base: Config | null = null;

/** The configuration a server starts with when nothing is set, with some fields changed. */
function useConfig(changes: Partial<Config> = {}) {
  if (!base) {
    vi.stubEnv("DATA_DIR", storageCtx.tempDir);
    vi.stubEnv("BASE_URL", ORIGIN);
    base = loadConfig();
  }
  vi.mocked(getConfig).mockReturnValue({ ...base, ...changes });
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const b64 = (length: number, fill = 1) => Buffer.alloc(length, fill).toString("base64url");

/** Starts a sender and resolves its first code. */
function sender(
  options: {
    link?: string;
    onConfirm?: "confirm" | "reject" | "ignore";
    api?: ApiClient;
  } = {},
) {
  const codes: string[] = [];
  const failures: number[] = [];
  let resolveEnd: (end: PairSenderEnd) => void = () => {};
  const ended = new Promise<PairSenderEnd>((r) => (resolveEnd = r));
  let nextCode: (code: string) => void = () => {};
  let codeWaiter = new Promise<string>((r) => (nextCode = r));
  let confirming = false;
  let sending = 0;
  const s = startPairSender({
    api: options.api ?? api,
    kem,
    origin: ORIGIN,
    link: options.link ?? LINK,
    events: {
      onCode(code) {
        codes.push(code);
        nextCode(code);
      },
      onFailedAttempt(n) {
        failures.push(n);
      },
      onConfirm() {
        confirming = true;
        if (options.onConfirm === "reject") void s.reject();
        else if (options.onConfirm !== "ignore") void s.confirm();
      },
      onSending() {
        sending++;
      },
      onEnd: resolveEnd,
    },
  });
  return {
    s,
    codes,
    failures,
    ended,
    confirming: () => confirming,
    sending: () => sending,
    /** The next code shown from now on. */
    code: () => codeWaiter,
    waitNewCode: () => (codeWaiter = new Promise<string>((r) => (nextCode = r))),
  };
}

function receive(code: string, origin = ORIGIN, channelDigits?: number, client = api) {
  const parsed = parsePairCode(code, channelDigits);
  if (!parsed.ok) throw new Error(`bad code ${code}`);
  return receivePairedLink({ api: client, kem, origin, code: parsed, device: PHONE });
}

/** The shared client of a tab that can be frozen: while frozen, no call goes out or comes back. */
function freezable(inner: ApiClient) {
  let thaw: () => void = () => {};
  let gate: Promise<void> | null = null;
  const held = async <T>(call: () => Promise<T>): Promise<T> => {
    while (gate) await gate;
    const result = await call();
    while (gate) await gate;
    return result;
  };
  const client: ApiClient = {
    ...inner,
    pairWait: (...args) => held(() => inner.pairWait(...args)),
    pairSend: (...args) => held(() => inner.pairSend(...args)),
  };
  return {
    client,
    freeze: () => (gate = new Promise<void>((r) => (thaw = r))),
    thaw: () => {
      gate = null;
      thaw();
    },
  };
}

/** The same code with another secret, keeping the check digit valid. */
function wrongDigits(code: string): string {
  const parsed = parsePairCode(code);
  if (!parsed.ok) throw new Error();
  for (let i = 0; i < 10; i++) {
    const secret = `${(Number(parsed.secret[0]) + 1 + i) % 10}${parsed.secret.slice(1)}`;
    // Brute force the check digit, the code module owns the algorithm.
    for (let k = 0; k < 10; k++) {
      const candidate = `${String(parsed.channel).padStart(3, "0")}-${secret.slice(0, 4)}-${secret.slice(4)}${k}`;
      const p = parsePairCode(candidate);
      if (p.ok && p.secret !== parsed.secret) return candidate;
    }
  }
  throw new Error("no wrong code");
}

beforeEach(async () => {
  storageCtx = await createTestStorage();
  useConfig();
});

afterEach(() => {
  storageCtx.cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("pairing end to end through the routes", () => {
  it("hands the link to the device with the right code", async () => {
    mount();
    const a = sender();
    const code = await a.code();
    expect(code).toMatch(/^001-\d{4}-\d{4}$/);
    await expect(receive(code)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
  });

  it("rotates the code after a wrong one and still pairs with the new code", async () => {
    mount();
    const a = sender();
    const first = await a.code();
    a.waitNewCode();
    const err = await receive(wrongDigits(first)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PairingError);
    expect((err as PairingError).reason).toBe("wrong_code");
    const second = await a.code();
    expect(second).not.toBe(first);
    expect(a.failures).toEqual([1]);
    // The old code is dead: its digits no longer match, which costs another attempt.
    a.waitNewCode();
    expect(((await receive(first).catch((e: unknown) => e)) as PairingError).reason).toBe(
      "wrong_code",
    );
    const third = await a.code();
    expect(a.failures).toEqual([1, 2]);
    await expect(receive(third)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
  });

  it("tells the device when the person says no", async () => {
    mount();
    const a = sender({ onConfirm: "reject" });
    const err = (await receive(await a.code()).catch((e: unknown) => e)) as PairingError;
    expect(err.reason).toBe("rejected");
    await expect(a.ended).resolves.toBe("rejected");
  });

  it("refuses a code of another origin and names the one it belongs to", async () => {
    mount();
    const a = sender();
    const err = (await receive(await a.code(), "https://other.example").catch(
      (e: unknown) => e,
    )) as PairingError;
    expect(err.reason).toBe("origin_mismatch");
    expect(err.expectedOrigin).toBe(ORIGIN);
    a.s.cancel();
    await expect(a.ended).resolves.toBe("cancelled");
  });

  it("answers code_invalid for a channel nobody opened, and after cancel", async () => {
    mount();
    const err = (await receive("007-8173-5091").catch((e: unknown) => e)) as PairingError;
    expect(err.reason).toBe("code_invalid");
    const a = sender();
    const code = await a.code();
    a.s.cancel();
    await a.ended;
    await vi.waitFor(async () =>
      expect(((await receive(code).catch((e: unknown) => e)) as PairingError).reason).toBe(
        "code_invalid",
      ),
    );
  });

  it("closes the channel after ten wrong codes", async () => {
    mount({ failedJoinsPerIp: { max: 100, windowMs: 3_600_000, blockMs: 600_000 } });
    const a = sender();
    let code = await a.code();
    for (let i = 0; i < 10; i++) {
      a.waitNewCode();
      const err = (await receive(wrongDigits(code)).catch((e: unknown) => e)) as PairingError;
      expect(err.reason).toBe("wrong_code");
      if (i < 9) code = await a.code();
    }
    await expect(a.ended).resolves.toBe("too_many_failures");
    expect(a.failures).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(((await receive(code).catch((e: unknown) => e)) as PairingError).reason).toBe(
      "code_invalid",
    );
  }, 30_000);
});

describe("pairing routes", () => {
  it("are gone when PAIRING_ENABLED is false, and /api/config says so", async () => {
    useConfig({ PAIRING_ENABLED: false });
    mount();
    const res = await post("/api/pair", { suite: 1, sid: b64(16), origin: ORIGIN });
    expect(res.status).toBe(404);
    expect((await api.fetchConfig()).pairEnabled).toBe(false);
  });

  it("report pairEnabled by default", async () => {
    mount();
    expect((await api.fetchConfig()).pairEnabled).toBe(true);
  });

  it("take JSON only", async () => {
    mount();
    const res = await app.request("/api/pair", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ suite: 1, sid: b64(16), origin: ORIGIN }),
    });
    expect(res.status).toBe(415);
  });

  it("refuse another suite, a bad sid, an origin with a path and a big body", async () => {
    mount();
    expect((await post("/api/pair", { suite: 2, sid: b64(16), origin: ORIGIN })).status).toBe(409);
    expect((await post("/api/pair", { suite: 1, sid: b64(15), origin: ORIGIN })).status).toBe(400);
    expect(
      (await post("/api/pair", { suite: 1, sid: b64(16), origin: `${ORIGIN}/x` })).status,
    ).toBe(400);
    expect((await post("/api/pair", "x".repeat(5000))).status).toBe(413);
  });

  it("check the exact length of every message and the token", async () => {
    mount();
    const created = await api.pairCreate({ suite: 1, sid: b64(16), origin: ORIGIN });
    const join = (msg1: string) =>
      post("/api/pair/join", {
        channel: created.channel,
        sid: b64(16),
        suite: 1,
        origin: ORIGIN,
        msg1,
      });
    expect((await join(b64(33))).status).toBe(400);
    expect((await join(b64(35))).status).toBe(400);
    const joined = await join(b64(34));
    expect(joined.status).toBe(200);
    const host = { "X-Pair-Token": created.hostToken };
    const msg2 = (len: number, headers = host, attempt: unknown = 1) =>
      post(
        "/api/pair/msg",
        { channel: created.channel, type: "msg2", data: b64(len), attempt },
        headers,
      );
    expect((await msg2(1693)).status).toBe(400);
    expect((await msg2(1694, host, 0)).status).toBe(400);
    expect((await msg2(1694, host, "1")).status).toBe(400);
    expect((await msg2(1694, host, 2)).status).toBe(409);
    expect((await msg2(1694, {} as typeof host)).status).toBe(403);
    expect((await msg2(1694, { "X-Pair-Token": b64(32, 9) })).status).toBe(403);
    expect((await msg2(1694)).status).toBe(204);
    expect((await msg2(1694)).status).toBe(409);
  });

  it("answer a long poll with none when nothing happens", async () => {
    mount();
    const created = await api.pairCreate({ suite: 1, sid: b64(16), origin: ORIGIN });
    await expect(api.pairWait(created.channel, created.hostToken)).resolves.toEqual({
      type: "none",
    });
  });

  it("send a cancel with keepalive, so it outlives a closing page", async () => {
    const seen: RequestInit[] = [];
    mount();
    const client = createApiClient({
      baseUrl: "http://localhost",
      fetch: (input, init) => {
        if (init) seen.push(init);
        return Promise.resolve(app.request(input as string, init));
      },
    });
    const created = await client.pairCreate({ suite: 1, sid: b64(16), origin: ORIGIN });
    await client.pairSend(created.channel, created.hostToken, { type: "cancel" });
    expect(seen.at(-1)?.keepalive).toBe(true);
    expect((await post("/api/pair/peek", { channel: created.channel })).status).toBe(404);
  });

  it("count every combination of services in /api/config the way released CLIs read it", async () => {
    // Released clients parse enabledServices as z.enum(["file", "note"]), so pairing must never
    // show up there.
    const released = z.object({ enabledServices: z.array(z.enum(["file", "note"])) });
    const combos: Config["ENABLED_SERVICES"][] = [
      ["file"],
      ["note"],
      ["request"],
      ["file", "note"],
      ["file", "note", "request"],
    ];
    for (const services of combos) {
      for (const pairing of [true, false]) {
        useConfig({ ENABLED_SERVICES: services, PAIRING_ENABLED: pairing });
        mount();
        const res = await app.request("/api/config");
        const body = (await res.json()) as { pairEnabled: boolean };
        expect(released.safeParse(body).success).toBe(true);
        expect(body.pairEnabled).toBe(pairing);
      }
    }
  });

  it("keeps the code when a guest sends a msg1 that is no valid share", async () => {
    mount({ failedJoinsPerIp: { max: 2, windowMs: 3_600_000, blockMs: 600_000 } });
    const a = sender();
    const code = await a.code();
    const parsed = parsePairCode(code);
    if (!parsed.ok) throw new Error();
    // A length-prefixed all-zero X25519 point: the right length, but no share to answer.
    const zero = Buffer.concat([Buffer.from([0x00, 0x20]), Buffer.alloc(32)]).toString("base64url");
    const peek = await api.pairPeek(parsed.channel);
    const guest = await api.pairJoin({
      channel: parsed.channel,
      sid: peek.sid,
      suite: 1,
      origin: ORIGIN,
      msg1: zero,
    });
    let event = await api.pairWait(parsed.channel, guest);
    while (event.type === "none") event = await api.pairWait(parsed.channel, guest);
    expect(event).toEqual({ type: "failed" });
    // The code still works, no attempt was spent, and the bad join counts against its IP.
    await expect(receive(code)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
    expect(a.failures).toEqual([]);
  });

  it("keeps the code of a tab that was frozen past the msg2 deadline", async () => {
    mount({ msg2Ms: 300 });
    const tab = freezable(api);
    const a = sender({ api: tab.client });
    const code = await a.code();
    tab.freeze();
    const err = (await receive(code).catch((e: unknown) => e)) as PairingError;
    expect(err.reason).toBe("timeout");
    tab.thaw();
    // Whatever the tab held when it froze is stale now, and the same code pairs.
    await vi.waitFor(async () =>
      expect((await api.pairPeek(Number(code.split("-")[0]))).busy).toBe(false),
    );
    await expect(receive(code)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
    expect(a.failures).toEqual([]);
  });

  it("hands over a link with control characters in its normalized form", async () => {
    mount();
    const raw = `${ORIGIN}/file/0f8c3a9e-1d2b-4c5d-8e7f-a1b2c3d4e5f6#AAEC\u001b]52;c;eA\u0007`;
    const a = sender({ link: raw });
    const code = await a.code();
    // An escape sequence in the fragment would reach a terminal that prints the link.
    const link = await receive(code);
    expect(link).toBe(`${ORIGIN}/file/0f8c3a9e-1d2b-4c5d-8e7f-a1b2c3d4e5f6#AAEC%1B]52;c;eA`);
  });

  it("pairs on an instance with two digit channels, which /api/config reports", async () => {
    useConfig({ PAIRING_CHANNEL_DIGITS: 2 });
    const relay = mount({}, 2);
    expect(relay.limits.maxChannel).toBe(99);
    expect((await api.fetchConfig()).pairChannelDigits).toBe(2);
    const a = sender();
    const code = await a.code();
    expect(code).toMatch(/^01-\d{4}-\d{4}$/);
    await expect(receive(code, ORIGIN, 2)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
  });

  it("reports three digit channels by default", async () => {
    mount();
    expect((await api.fetchConfig()).pairChannelDigits).toBe(3);
  });

  it("frees the number shortly after the guest has the link", async () => {
    mount({ pickedUpCooldownMs: 50 });
    const a = sender();
    const code = await a.code();
    await expect(receive(code)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
    await new Promise((r) => setTimeout(r, 60));
    const b = sender();
    expect((await b.code()).slice(0, 3)).toBe(code.slice(0, 3));
    await b.s.cancel();
  });

  it("reports sent when only the answer to the sealed link got lost", async () => {
    mount();
    let drops = 1;
    const client: ApiClient = {
      ...api,
      pairSend: async (channel, token, message, signal) => {
        await api.pairSend(channel, token, message, signal);
        if (message.type === "sealed" && drops-- > 0) throw new TypeError("Failed to fetch");
      },
    };
    const a = sender({ api: client });
    const code = await a.code();
    await expect(receive(code)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
  });

  it("still pairs when only the answer to msg3 got lost", async () => {
    mount();
    let drops = 1;
    const client: ApiClient = {
      ...api,
      pairSend: async (channel, token, message, signal) => {
        await api.pairSend(channel, token, message, signal);
        if (message.type === "msg3" && drops-- > 0) throw new TypeError("Failed to fetch");
      },
    };
    const a = sender();
    const code = await a.code();
    await expect(receive(code, ORIGIN, undefined, client)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
  });

  it("still pairs when a proxy answers 502 to a msg2 the relay took", async () => {
    mount();
    let drops = 1;
    const client: ApiClient = {
      ...api,
      pairSend: async (channel, token, message, signal) => {
        await api.pairSend(channel, token, message, signal);
        if (message.type === "msg2" && drops-- > 0) throw new ApiError(502, "Bad gateway");
      },
    };
    const a = sender({ api: client });
    const code = await a.code();
    await expect(receive(code)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
  });

  it("gets the link again when the answer that carried it got lost", async () => {
    mount();
    let drops = 1;
    const client: ApiClient = {
      ...api,
      pairWait: async (channel, token, signal) => {
        const event = await api.pairWait(channel, token, signal);
        if (event.type === "sealed" && drops-- > 0) throw new TypeError("Failed to fetch");
        return event;
      },
    };
    const a = sender();
    const code = await a.code();
    await expect(receive(code, ORIGIN, undefined, client)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
  });

  it("still pairs when only the answer to msg2 got lost", async () => {
    mount();
    let drops = 1;
    const client: ApiClient = {
      ...api,
      pairSend: async (channel, token, message, signal) => {
        await api.pairSend(channel, token, message, signal);
        if (message.type === "msg2" && drops-- > 0) throw new TypeError("Failed to fetch");
      },
    };
    const a = sender({ api: client });
    const code = await a.code();
    await expect(receive(code)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
    expect(a.failures).toEqual([]);
  });

  it("ends quietly when the sealed link cannot be sent, instead of throwing", async () => {
    mount();
    const client: ApiClient = {
      ...api,
      pairSend: (channel, token, message) =>
        message.type === "sealed"
          ? Promise.reject(new ApiError(409, "wrong_state"))
          : api.pairSend(channel, token, message),
    };
    const a = sender({ api: client, onConfirm: "ignore" });
    const code = await a.code();
    const got = receive(code).catch((e: unknown) => e);
    await vi.waitFor(() => expect(a.confirming()).toBe(true));
    await expect(a.s.confirm()).resolves.toBeUndefined();
    await expect(a.ended).resolves.toBe("unavailable");
    expect(((await got) as PairingError).reason).toBe("expired");
  });

  it("sends the sealed link again after a network error", async () => {
    mount();
    let drops = 1;
    const client: ApiClient = {
      ...api,
      pairSend: (channel, token, message) =>
        message.type === "sealed" && drops-- > 0
          ? Promise.reject(new TypeError("Failed to fetch"))
          : api.pairSend(channel, token, message),
    };
    const a = sender({ api: client });
    const code = await a.code();
    await expect(receive(code)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
  });

  it("sends the sealed link again after a proxy's 502 and while offline for a while", async () => {
    mount();
    let fails = 4;
    const client: ApiClient = {
      ...api,
      pairSend: async (channel, token, message, signal) => {
        if (message.type !== "sealed" || fails-- <= 0)
          return api.pairSend(channel, token, message, signal);
        if (fails === 3) {
          // The relay took it, only the answer is a proxy's.
          await api.pairSend(channel, token, message, signal);
          throw new ApiError(502, "Bad gateway");
        }
        throw new TypeError("Failed to fetch");
      },
    };
    const a = sender({ api: client });
    const code = await a.code();
    await expect(receive(code)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
    expect(fails).toBe(-1);
  }, 30_000);

  it("takes no reject once the link is on its way, and says it is sending", async () => {
    mount();
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const client: ApiClient = {
      ...api,
      pairSend: async (channel, token, message, signal) => {
        await api.pairSend(channel, token, message, signal);
        // The relay has it, the answer is slow.
        if (message.type === "sealed") await held;
      },
    };
    const a = sender({ api: client, onConfirm: "ignore" });
    const code = await a.code();
    const got = receive(code);
    await vi.waitFor(() => expect(a.confirming()).toBe(true));
    void a.s.confirm();
    expect(a.sending()).toBe(1);
    await expect(got).resolves.toBe(LINK);
    await a.s.reject();
    release();
    await expect(a.ended).resolves.toBe("sent");
  });

  it("keeps receiving through a network error while it waits", async () => {
    mount();
    let drops = 2;
    const client: ApiClient = {
      ...api,
      pairWait: (channel, token, signal) =>
        drops-- > 0
          ? Promise.reject(new TypeError("Failed to fetch"))
          : api.pairWait(channel, token, signal),
    };
    const a = sender();
    const code = await a.code();
    await expect(receive(code, ORIGIN, undefined, client)).resolves.toBe(LINK);
    await expect(a.ended).resolves.toBe("sent");
  }, 15_000);

  it("polls without AbortSignal.any, which Safari before 17.4 lacks", async () => {
    mount();
    const any = AbortSignal.any;
    // @ts-expect-error -- removed for this test, as in an older browser.
    delete AbortSignal.any;
    try {
      const a = sender();
      const code = await a.code();
      await expect(receive(code)).resolves.toBe(LINK);
      await expect(a.ended).resolves.toBe("sent");
    } finally {
      AbortSignal.any = any;
    }
  });

  it("opens no channel on a device without X25519", async () => {
    mount();
    const generateKey = crypto.subtle.generateKey.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "generateKey").mockImplementation(((
      algorithm: AlgorithmIdentifier,
      ...rest: [boolean, KeyUsage[]]
    ) =>
      (algorithm as Algorithm).name === "X25519"
        ? Promise.reject(new DOMException("Unsupported", "NotSupportedError"))
        : generateKey(algorithm, ...rest)) as typeof crypto.subtle.generateKey);
    await expect(pairingSupported()).resolves.toBe(false);
    const create = vi.spyOn(api, "pairCreate");
    const a = sender();
    await expect(a.ended).resolves.toBe("unavailable");
    expect(create).not.toHaveBeenCalled();
  });
});
