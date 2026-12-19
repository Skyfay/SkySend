// The SkySend pairing layer: the frozen vector of suite 0x01, round trips and the negative cases
// of design section 12.

import { describe, expect, it } from "vitest";
import {
  openPairedLink,
  PAIR_MSG1_LENGTH,
  PAIR_MSG2_LENGTH,
  PAIR_MSG3_LENGTH,
  PAIR_SEALED_LENGTH,
  PAIR_SUITE,
  generatePairSid,
  receiverFinish,
  receiverStart,
  sealPairedLink,
  senderRespond,
  senderVerify,
  type PairDevice,
  type PairParams,
} from "../src/index.js";
import { CPaceError } from "../src/pairing/cpace.js";
import { combineKeys, CPACE_OQUAKE_DST } from "../src/pairing/cpace-oquake.js";
import { pairContext } from "../src/pairing/session.js";
import vector from "./fixtures/pairing/pairing-v1.json" with { type: "json" };
import cpacePoints from "./fixtures/pairing/cpace-x25519.json" with { type: "json" };
import { flipped, fromHex, toHex } from "./helpers.js";
import { asBytes } from "../src/util.js";
import { nobleKem, replayRandom } from "./pairing-helpers.js";

const ORIGIN = "https://send.example";
const URL_ = `${ORIGIN}/file/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0#c2VjcmV0`;
const DEVICE: PairDevice = { browser: "chrome", system: "android" };

function params(overrides: Partial<PairParams> = {}): PairParams {
  return {
    kem: nobleKem,
    secret: "8173509",
    origin: ORIGIN,
    channel: 7,
    sid: new Uint8Array(16).fill(9),
    ...overrides,
  };
}

/** One full run. `b` overrides what the receiver uses, `tamper` changes a message in flight. */
async function run(
  a: PairParams,
  b: PairParams,
  tamper: { msg2?: (m: Uint8Array) => Uint8Array; msg3?: (m: Uint8Array) => Uint8Array } = {},
) {
  const r = await receiverStart(b);
  const s = await senderRespond(a, r.msg1);
  const msg2 = tamper.msg2 ? tamper.msg2(s.msg2) : s.msg2;
  const f = await receiverFinish(r.state, msg2, DEVICE);
  const msg3 = tamper.msg3 ? tamper.msg3(f.message) : f.message;
  return { verdict: await senderVerify(s.state, msg3), receiverKeys: f.keys, r, s, f };
}

describe("pairing vector of suite 0x01 (frozen)", () => {
  it("should reproduce every message and open the label and the link", async () => {
    const rng = replayRandom(vector.randomness);
    const p = params({
      secret: vector.inputs.secret,
      origin: vector.inputs.origin,
      channel: vector.inputs.channel,
      sid: fromHex(vector.inputs.sid),
      rng,
    });
    const r = await receiverStart(p);
    expect(toHex(r.msg1)).toBe(vector.messages.msg1);
    const s = await senderRespond(p, r.msg1);
    expect(toHex(s.msg2)).toBe(vector.messages.msg2);
    const f = await receiverFinish(r.state, s.msg2, vector.inputs.device as PairDevice);
    // msg3 and tagB are deterministic. The label has a random nonce, so the vector's label is
    // checked by opening it below.
    expect(toHex(f.message.subarray(0, 1632))).toBe(vector.messages.msg3.slice(0, 2 * 1632));
    expect(toHex(f.keys.th)).toBe(vector.outputs.th);
    const verdict = await senderVerify(s.state, fromHex(vector.messages.msg3));
    expect(verdict).toMatchObject({ ok: true, device: vector.inputs.device });
    expect(await openPairedLink(f.keys, fromHex(vector.messages.sealed))).toBe(vector.inputs.url);
    rng.assertConsumed();
    expect(vector.inputs.code).toBe("7-8173-5091");
  });
});

describe("pairing round trip", () => {
  it("should hand the link over with the right code and the device label", async () => {
    const sid = generatePairSid();
    const { verdict, receiverKeys, r, s, f } = await run(params({ sid }), params({ sid }));
    expect(r.msg1).toHaveLength(PAIR_MSG1_LENGTH);
    expect(s.msg2).toHaveLength(PAIR_MSG2_LENGTH);
    expect(f.message).toHaveLength(PAIR_MSG3_LENGTH);
    expect(verdict.ok).toBe(true);
    if (!verdict.ok) return;
    expect(verdict.device).toEqual(DEVICE);
    const sealed = await sealPairedLink(verdict.keys, URL_);
    expect(sealed).toHaveLength(PAIR_SEALED_LENGTH);
    expect(await openPairedLink(receiverKeys, sealed)).toBe(URL_);
  });

  it("should seal the empty string and a link of the maximum length, and refuse a longer one", async () => {
    const { verdict, receiverKeys } = await run(params(), params());
    if (!verdict.ok) throw new Error("expected ok");
    expect(await openPairedLink(receiverKeys, await sealPairedLink(verdict.keys, ""))).toBe("");
    const max = "x".repeat(1022);
    expect(await openPairedLink(receiverKeys, await sealPairedLink(verdict.keys, max))).toBe(max);
    await expect(sealPairedLink(verdict.keys, "x".repeat(1023))).rejects.toThrow();
    await expect(sealPairedLink(verdict.keys, "é".repeat(512))).rejects.toThrow();
  });

  it("should map a device it cannot name to other", async () => {
    const r = await receiverStart(params());
    const s = await senderRespond(params(), r.msg1);
    const f = await receiverFinish(r.state, s.msg2, { browser: "unknown", system: "unknown" });
    expect(await senderVerify(s.state, f.message)).toMatchObject({
      ok: true,
      device: { browser: "other", system: "other" },
    });
  });

  it("should give fresh messages on every run", async () => {
    const one = await receiverStart(params());
    const two = await receiverStart(params());
    expect(toHex(one.msg1)).not.toBe(toHex(two.msg1));
  });

  it("should bind origin, channel and suite into the context", () => {
    const base = toHex(pairContext(ORIGIN, 7));
    expect(toHex(pairContext("https://www.send.example", 7))).not.toBe(base);
    expect(toHex(pairContext(ORIGIN, 17))).not.toBe(base);
    expect(base).toContain(toHex(new TextEncoder().encode("skysend-pair-v1")));
    expect(base.endsWith(`0001${PAIR_SUITE.toString(16).padStart(2, "0")}`)).toBe(true);
  });
});

describe("pairing with a wrong code", () => {
  it("should fail for every single wrong digit of the secret", async () => {
    const secret = "8173509";
    for (let i = 0; i < secret.length; i++) {
      const d = String((Number(secret[i]) + 1 + (i % 9)) % 10);
      const wrong = secret.slice(0, i) + d + secret.slice(i + 1);
      const { verdict } = await run(params(), params({ secret: wrong }));
      expect(verdict.ok).toBe(false);
    }
  });

  it("should fail when origin, channel or sid differ between the sides", async () => {
    for (const b of [
      params({ origin: "https://www.send.example" }),
      params({ channel: 8 }),
      params({ sid: new Uint8Array(16).fill(1) }),
    ]) {
      expect((await run(params(), b)).verdict.ok).toBe(false);
    }
  });

  it("should not open a link sealed in another session", async () => {
    const one = await run(params(), params());
    const two = await run(params(), params());
    if (!one.verdict.ok) throw new Error("expected ok");
    const sealed = await sealPairedLink(one.verdict.keys, URL_);
    await expect(openPairedLink(two.receiverKeys, sealed)).rejects.toThrow();
  });

  it("should refuse a msg3 from another session", async () => {
    const other = await run(params(), params());
    const r = await receiverStart(params());
    const s = await senderRespond(params(), r.msg1);
    expect((await senderVerify(s.state, other.f.message)).ok).toBe(false);
  });

  it("should refuse invalid secrets and session ids", async () => {
    await expect(receiverStart(params({ secret: "817350" }))).rejects.toThrow();
    await expect(receiverStart(params({ secret: "81735a9" }))).rejects.toThrow();
    // Seven digits at the start or at the end are not enough.
    await expect(receiverStart(params({ secret: "81735091" }))).rejects.toThrow(
      "Invalid pairing secret",
    );
    await expect(receiverStart(params({ secret: "x8173509" }))).rejects.toThrow(
      "Invalid pairing secret",
    );
    await expect(receiverStart(params({ sid: new Uint8Array(17) }))).rejects.toThrow(
      "Invalid pairing session id",
    );
    await expect(receiverStart(params({ sid: new Uint8Array(15) }))).rejects.toThrow();
  });
});

describe("pairing with tampered messages", () => {
  it("should fail or throw when any part of msg2 is changed", async () => {
    for (const index of [0, 1, 2, 20, 33, 34, 60, 97, 98, 500, 1000, 1661, 1662, 1693]) {
      const result = run(params(), params(), { msg2: (m) => flipped(m, index) });
      const outcome = await result.then(
        (x) => x.verdict.ok,
        () => false,
      );
      expect(outcome, `msg2 byte ${index}`).toBe(false);
    }
  });

  it("should fail when any part of msg3, tagB or the label is changed", async () => {
    for (const index of [0, 100, 1567, 1568, 1599, 1600, 1631, 1632, 1643, 1661]) {
      const { verdict } = await run(params(), params(), { msg3: (m) => flipped(m, index) });
      expect(verdict.ok, `msg3 byte ${index}`).toBe(false);
    }
  });

  it("should refuse messages of the wrong length", async () => {
    const r = await receiverStart(params());
    const invalid = "Invalid pairing message";
    await expect(senderRespond(params(), r.msg1.subarray(0, 33))).rejects.toThrow(invalid);
    await expect(senderRespond(params(), new Uint8Array([...r.msg1, 0]))).rejects.toThrow(invalid);
    const s = await senderRespond(params(), r.msg1);
    await expect(receiverFinish(r.state, s.msg2.subarray(1), DEVICE)).rejects.toThrow(invalid);
    await expect(receiverFinish(r.state, new Uint8Array([...s.msg2, 0]), DEVICE)).rejects.toThrow(
      invalid,
    );
    const f = await receiverFinish(r.state, s.msg2, DEVICE);
    expect((await senderVerify(s.state, f.message.subarray(1))).ok).toBe(false);
    expect((await senderVerify(s.state, new Uint8Array([...f.message, 0]))).ok).toBe(false);
  });

  it("should refuse a share length prefix other than 32", async () => {
    const r = await receiverStart(params());
    const bad = new Uint8Array(r.msg1);
    bad[1] = 31;
    await expect(senderRespond(params(), bad)).rejects.toThrow();
  });

  it("should abort on the neutral element and on non-canonical shares", async () => {
    for (const point of cpacePoints.points) {
      const msg1 = new Uint8Array([0, 32, ...fromHex(point.u)]);
      await expect(senderRespond(params(), msg1), point.name).rejects.toThrow(CPaceError);
    }
    const r = await receiverStart(params());
    const s = await senderRespond(params(), r.msg1);
    const msg2 = new Uint8Array(s.msg2);
    msg2.set(new Uint8Array(32), 2);
    await expect(receiverFinish(r.state, msg2, DEVICE)).rejects.toThrow(CPaceError);
  });

  it("should refuse a tampered sealed link and one of the wrong length", async () => {
    const { verdict, receiverKeys } = await run(params(), params());
    if (!verdict.ok) throw new Error("expected ok");
    const sealed = await sealPairedLink(verdict.keys, URL_);
    for (const index of [0, 11, 12, 13, 500, 1035, 1036, 1051]) {
      await expect(openPairedLink(receiverKeys, flipped(sealed, index))).rejects.toThrow();
    }
    await expect(openPairedLink(receiverKeys, sealed.subarray(1))).rejects.toThrow(
      "Invalid sealed link",
    );
  });

  it("should refuse a sealed link whose length or padding the sender got wrong", async () => {
    const { receiverKeys } = await run(params(), params());
    // Sealed with the right key, so only the checks of the padded plaintext can refuse it.
    const seal = async (padded: Uint8Array) => {
      const nonce = new Uint8Array(12).fill(3);
      const ct = await crypto.subtle.encrypt(
        {
          name: "AES-GCM",
          iv: nonce,
          additionalData: new TextEncoder().encode("skysend-pair-v1 link"),
        },
        receiverKeys.seal,
        asBytes(padded),
      );
      return new Uint8Array([...nonce, ...new Uint8Array(ct)]);
    };
    const padded = (length: number) => {
      const out = new Uint8Array(1024).fill(0x78);
      out[0] = length >>> 8;
      out[1] = length & 0xff;
      out.fill(0, 2 + Math.min(length, 1022));
      return out;
    };
    expect(await openPairedLink(receiverKeys, await seal(padded(1022)))).toBe("x".repeat(1022));
    expect(await openPairedLink(receiverKeys, await seal(padded(3)))).toBe("xxx");
    await expect(openPairedLink(receiverKeys, await seal(padded(1023)))).rejects.toThrow(
      "Invalid sealed link",
    );
    const dirty = padded(3);
    dirty[1023] = 1;
    await expect(openPairedLink(receiverKeys, await seal(dirty))).rejects.toThrow(
      "Invalid sealed link",
    );
    const early = padded(3);
    early[5] = 1;
    await expect(openPairedLink(receiverKeys, await seal(early))).rejects.toThrow(
      "Invalid sealed link",
    );
  });
});

describe("CPaceOQUAKE key combiner", () => {
  it("should change the key when only key1, only key2 or only th2 changes", async () => {
    const key1 = new Uint8Array(64).fill(1);
    const key2 = new Uint8Array(32).fill(2);
    const th2 = new Uint8Array(32).fill(3);
    const base = toHex(await combineKeys(CPACE_OQUAKE_DST, key1, key2, th2));
    expect(toHex(await combineKeys(CPACE_OQUAKE_DST, key1, key2, th2))).toBe(base);
    expect(toHex(await combineKeys(CPACE_OQUAKE_DST, flipped(key1), key2, th2))).not.toBe(base);
    expect(toHex(await combineKeys(CPACE_OQUAKE_DST, key1, flipped(key2), th2))).not.toBe(base);
    expect(toHex(await combineKeys(CPACE_OQUAKE_DST, key1, key2, flipped(th2)))).not.toBe(base);
    expect(toHex(await combineKeys(flipped(CPACE_OQUAKE_DST), key1, key2, th2))).not.toBe(base);
  });
});
