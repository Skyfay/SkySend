import { describe, expect, it } from "vitest";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import {
  fromBase64url,
  parsePairCode,
  receiverFinish,
  receiverStart,
  toBase64url,
  type MlKem1024,
} from "@skysend/crypto";
import {
  ApiError,
  PAIR_CODE_MS,
  PAIR_CONFIRM_MS,
  PAIR_LIFETIME_MS,
  PAIR_MAX_FAILURES,
  startPairSender,
  type ApiClient,
  type PairEvent,
  type PairSenderEnd,
} from "@skysend/transfer";
import { PAIR_LIMITS } from "../src/lib/pair-channels.js";

// The sending side of pairing against relays that do not behave: one that lies about the
// failure count and the deadlines, a device clock that is off, a connection that drops. The
// sender has to hold its limits on its own (audit run-6).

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
const LINK = `${ORIGIN}/file/abc#secretkey`;
const FAR = Date.now() + 365 * 24 * 3_600_000;

/**
 * A malicious relay: it plays the guest itself with wrong codes, never closes the channel and
 * hands out deadlines a year ahead. After `luckyAfter` tries it guesses right.
 */
function maliciousRelay(luckyAfter: number) {
  let sid = new Uint8Array(16).fill(1);
  let attempts = 0;
  let code = "";
  let guest: Awaited<ReturnType<typeof receiverStart>> | null = null;
  const pending: PairEvent[] = [];
  const api = {
    async pairCreate(input: { sid: string }) {
      sid = fromBase64url(input.sid);
      return { channel: 1, hostToken: "t", expiresAt: FAR };
    },
    async pairWait() {
      if (!pending.length) {
        attempts++;
        const parsed = parsePairCode(code);
        const secret = attempts > luckyAfter && parsed.ok ? parsed.secret : "0000000";
        guest = await receiverStart({ kem, secret, origin: ORIGIN, channel: 1, sid });
        pending.push({ type: "msg1", data: toBase64url(guest.msg1), attempt: attempts });
      }
      return pending.shift()!;
    },
    async pairSend(_c: number, _t: string, m: { type: string; data?: string }) {
      if (m.type === "msg2" && guest) {
        const done = await receiverFinish(guest.state, fromBase64url(m.data!), {
          browser: "chrome",
          system: "windows",
        });
        pending.push({ type: "msg3", data: toBase64url(done.message) });
      }
    },
    async pairFail(_c: number, _t: string, newSid: string) {
      sid = fromBase64url(newSid);
      return { failures: 1, maxFailures: 1000, closed: false, expiresAt: FAR };
    },
    async pairRotate() {
      return FAR;
    },
  };
  return { api: api as unknown as ApiClient, setCode: (c: string) => (code = c) };
}

function run(api: ApiClient, setCode: (c: string) => void = () => {}, now?: () => number) {
  const failures: number[] = [];
  const codes: string[] = [];
  const deadlines: number[] = [];
  let confirmed = false;
  const ended = new Promise<PairSenderEnd>((resolve) => {
    const s = startPairSender({
      api,
      kem,
      origin: ORIGIN,
      link: LINK,
      now,
      events: {
        onCode(code, expiresAt) {
          codes.push(code);
          deadlines.push(expiresAt);
          setCode(code);
        },
        onFailedAttempt: (n) => failures.push(n),
        onConfirm() {
          confirmed = true;
          void s.cancel();
        },
        onEnd: resolve,
      },
    });
  });
  return { ended, failures, codes, deadlines, confirmed: () => confirmed };
}

describe("pair sender against a relay it cannot trust", () => {
  it("uses the limits of the server", () => {
    expect(PAIR_LIMITS.codeMs).toBe(PAIR_CODE_MS);
    expect(PAIR_LIMITS.confirmMs).toBe(PAIR_CONFIRM_MS);
    expect(PAIR_LIMITS.lifetimeMs).toBe(PAIR_LIFETIME_MS);
    expect(PAIR_LIMITS.maxFailures).toBe(PAIR_MAX_FAILURES);
  });

  it("stops after ten wrong codes even when the relay never closes", async () => {
    const relay = maliciousRelay(25);
    const r = run(relay.api, relay.setCode);
    await expect(r.ended).resolves.toBe("too_many_failures");
    expect(r.failures).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(r.confirmed()).toBe(false);
  }, 60_000);

  it("keeps its own code deadline, not the one the relay hands out", async () => {
    let t = 1_000_000;
    const api = {
      async pairCreate() {
        return { channel: 1, hostToken: "t", expiresAt: FAR };
      },
      async pairWait() {
        t += 60_000;
        return { type: "none" };
      },
      async pairSend() {},
    } as unknown as ApiClient;
    const r = run(api, undefined, () => t);
    await expect(r.ended).resolves.toBe("expired");
    expect(r.deadlines).toEqual([1_000_000 + PAIR_CODE_MS]);
  });

  it("works with a device clock far off the server's", async () => {
    // Six minutes ahead: compared with the server's timestamp the code was over at once.
    const skew = 6 * 60_000;
    const relay = maliciousRelay(0);
    const r = run(relay.api, relay.setCode, () => Date.now() + skew);
    await expect(r.ended).resolves.toBe("cancelled");
    expect(r.confirmed()).toBe(true);
    expect(r.deadlines[0]! - (Date.now() + skew)).toBeGreaterThan(PAIR_CODE_MS - 10_000);
  }, 30_000);

  it("polls on after a network error and ends only when the channel is gone", async () => {
    const answers: Array<Error | PairEvent> = [
      new TypeError("Failed to fetch"),
      new ApiError(429, "Too many requests"),
      new ApiError(502, "Bad gateway"),
      { type: "none" },
      new ApiError(404, "Not found"),
    ];
    let calls = 0;
    const api = {
      async pairCreate() {
        return { channel: 1, hostToken: "t", expiresAt: FAR };
      },
      async pairWait() {
        const next = answers[calls++]!;
        if (next instanceof Error) throw next;
        return next;
      },
      async pairSend() {},
    } as unknown as ApiClient;
    const r = run(api);
    await expect(r.ended).resolves.toBe("unavailable");
    expect(calls).toBe(5);
  }, 30_000);
});
