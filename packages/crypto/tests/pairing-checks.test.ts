// The input checks of the pairing building blocks, at their boundaries. The vector tests cover
// the honest path, these the inputs a peer or a bug could hand in.

import { describe, expect, it } from "vitest";
import { formatPairCode, generatePairSecret, parsePairCode } from "../src/index.js";
import { bigToBytesLE, lv, lvDecode, prependLen, xor } from "../src/pairing/bytes.js";
import { assertCanonicalShare, scalarMult } from "../src/pairing/cpace.js";
import { expand } from "../src/pairing/kdf.js";
import {
  decodeEk,
  encodeEkDerand,
  maxM,
  mlbuaEncaps,
  MLBUA_NPK,
  MLKEM_EK_LENGTH,
  type MlKem1024,
} from "../src/pairing/kemeleon.js";
import { systemRandom, type PairRandom } from "../src/pairing/random.js";
import { nobleKem } from "./pairing-helpers.js";

describe("pairing byte helpers", () => {
  it("should encode lengths up to 65535 and refuse a longer input", () => {
    expect(lv(new Uint8Array(0))).toEqual(new Uint8Array([0, 0]));
    expect(lv(new Uint8Array(0xffff)).subarray(0, 2)).toEqual(new Uint8Array([0xff, 0xff]));
    expect(() => lv(new Uint8Array(0x10000))).toThrow("lv: input longer than 65535 bytes");
  });

  it("should decode only a prefix that matches the rest", () => {
    expect(lvDecode(new Uint8Array([0, 0]))).toEqual(new Uint8Array(0));
    expect(lvDecode(new Uint8Array([0, 2, 7, 8]))).toEqual(new Uint8Array([7, 8]));
    expect(lvDecode(new Uint8Array([1, 0, ...new Uint8Array(256)])).length).toBe(256);
    for (const bad of [[], [0], [0, 1], [0, 3, 7, 8], [1, 2, 7, 8]]) {
      expect(() => lvDecode(new Uint8Array(bad)), JSON.stringify(bad)).toThrow(
        "lv: invalid length",
      );
    }
  });

  it("should write LEB128 lengths across the one-byte boundary", () => {
    expect(prependLen(new Uint8Array(127)).subarray(0, 1)).toEqual(new Uint8Array([127]));
    expect(prependLen(new Uint8Array(128)).subarray(0, 2)).toEqual(new Uint8Array([0x80, 0x01]));
    expect(prependLen(new Uint8Array(300)).subarray(0, 2)).toEqual(new Uint8Array([0xac, 0x02]));
    expect(prependLen(new Uint8Array(0))).toEqual(new Uint8Array([0]));
  });

  it("should XOR equal lengths and refuse others", () => {
    expect(xor(new Uint8Array([1, 2]), new Uint8Array([3, 2]))).toEqual(new Uint8Array([2, 0]));
    expect(() => xor(new Uint8Array(2), new Uint8Array(3))).toThrow("xor: length mismatch");
  });

  it("should refuse an integer that does not fit", () => {
    expect(bigToBytesLE(255n, 1)).toEqual(new Uint8Array([255]));
    expect(bigToBytesLE(256n, 2)).toEqual(new Uint8Array([0, 1]));
    expect(bigToBytesLE(0n, 0)).toEqual(new Uint8Array(0));
    expect(() => bigToBytesLE(256n, 1)).toThrow("integer does not fit");
    expect(() => bigToBytesLE(-1n, 1)).toThrow("integer does not fit");
    expect(() => bigToBytesLE(1n, 0)).toThrow("integer does not fit");
  });
});

describe("pairing HKDF-Expand", () => {
  it("should allow 255 blocks and refuse one byte more", async () => {
    const prk = new Uint8Array(32).fill(1);
    expect((await expand(prk, new Uint8Array(0), 255 * 32)).length).toBe(8160);
    await expect(expand(prk, new Uint8Array(0), 255 * 32 + 1)).rejects.toThrow(
      "expand: length too large",
    );
    const long = await expand(prk, new Uint8Array([5]), 64);
    expect(await expand(prk, new Uint8Array([5]), 33)).toEqual(long.subarray(0, 33));
  });
});

describe("pairing randomness", () => {
  it("should draw integers in [0, bound], the bound included", () => {
    expect(systemRandom.integer(0n, "t")).toBe(0n);
    expect(() => systemRandom.integer(-1n, "t")).toThrow("integer: negative bound");
    const seen = new Set<bigint>();
    for (let i = 0; i < 200; i++) seen.add(systemRandom.integer(2n, "t"));
    expect([...seen].sort()).toEqual([0n, 1n, 2n]);
    for (let i = 0; i < 200; i++) {
      const x = systemRandom.integer(1000n, "t");
      expect(x >= 0n && x <= 1000n).toBe(true);
    }
  });

  it("should wipe each draw of the code's secret digits", () => {
    const draws: Uint8Array[] = [];
    generatePairSecret((length) => {
      const b = new Uint8Array(length).fill(1);
      draws.push(b);
      return b;
    });
    expect(draws).toHaveLength(1);
    expect(draws[0]).toEqual(new Uint8Array(4));
  });
});

describe("pairing code boundaries", () => {
  it("should format the smallest and the largest channel", () => {
    expect(formatPairCode(1, "0000000")).toMatch(/^001-0000-000\d$/);
    expect(formatPairCode(999, "9999999")).toMatch(/^999-9999-999\d$/);
    expect(() => formatPairCode(1000, "9999999")).toThrow();
  });

  it("should call input without digits incomplete and ignore a trailing separator", () => {
    expect(parsePairCode("")).toEqual({ ok: false, error: "incomplete" });
    expect(parsePairCode(" - ")).toEqual({ ok: false, error: "incomplete" });
    const code = formatPairCode(7, "8173509");
    expect(parsePairCode(`${code}-`)).toEqual({ ok: true, channel: 7, secret: "8173509" });
    expect(parsePairCode(`${code} `)).toEqual({ ok: true, channel: 7, secret: "8173509" });
  });
});

describe("pairing X25519 and Kemeleon checks", () => {
  it("should refuse a scalar or a point of the wrong length", async () => {
    const point = new Uint8Array(32);
    point[0] = 9;
    await expect(scalarMult(new Uint8Array(31), point)).rejects.toThrow("CPace: invalid length");
    await expect(scalarMult(new Uint8Array(32).fill(1), point.subarray(1))).rejects.toThrow(
      "CPace: invalid length",
    );
    expect((await scalarMult(new Uint8Array(32).fill(1), point)).length).toBe(32);
  });

  it("should accept p - 1 and refuse p, bit 255 and a wrong length as a share", () => {
    const p = (1n << 255n) - 19n;
    expect(() => assertCanonicalShare(bigToBytesLE(p - 1n, 32))).not.toThrow();
    expect(() => assertCanonicalShare(bigToBytesLE(p, 32))).toThrow("CPace: non-canonical share");
    const high = new Uint8Array(32);
    high[31] = 0x80;
    expect(() => assertCanonicalShare(high)).toThrow("CPace: non-canonical share");
    expect(() => assertCanonicalShare(new Uint8Array(31))).toThrow("CPace: non-canonical share");
  });

  it("should refuse keys, coefficients and m out of range", () => {
    const publicKey = nobleKem.keygen(new Uint8Array(64).fill(4)).ek;
    expect(() => encodeEkDerand(publicKey.subarray(1), [0n, 0n, 0n, 0n])).toThrow(
      "Kemeleon: invalid key length",
    );
    expect(() => encodeEkDerand(publicKey, [0n, 0n, 0n])).toThrow("Kemeleon: wrong number of m");
    expect(() => encodeEkDerand(publicKey, [-1n, 0n, 0n, 0n])).toThrow("Kemeleon: m out of range");
    const zero = new Array<number>(256).fill(0);
    expect(() =>
      encodeEkDerand(new Uint8Array(MLKEM_EK_LENGTH), [maxM(zero), 0n, 0n, 0n]),
    ).not.toThrow();
    expect(() =>
      encodeEkDerand(new Uint8Array(MLKEM_EK_LENGTH), [maxM(zero) + 1n, 0n, 0n, 0n]),
    ).toThrow("Kemeleon: m out of range");
    // 3329 in the first coefficient: not a valid ML-KEM key.
    const bad = new Uint8Array(MLKEM_EK_LENGTH);
    bad[0] = 3329 & 0xff;
    bad[1] = 3329 >> 8;
    expect(() => encodeEkDerand(bad, [0n, 0n, 0n, 0n])).toThrow(
      "Kemeleon: coefficient out of range",
    );
    expect(() => maxM([3328])).not.toThrow();
    expect(() => decodeEk(new Uint8Array(MLBUA_NPK - 1))).toThrow(
      "Kemeleon: invalid encoded key length",
    );
  });

  it("should refuse an ML-KEM that answers with the wrong lengths", () => {
    const upk = new Uint8Array(MLBUA_NPK);
    const lying = (ct: number, ss: number): MlKem1024 => ({
      ...nobleKem,
      encapsulate: () => ({ ct: new Uint8Array(ct), ss: new Uint8Array(ss) }),
    });
    const fresh = (): PairRandom => ({ bytes: (n) => new Uint8Array(n), integer: () => 0n });
    expect(() => mlbuaEncaps(lying(1567, 32), upk, fresh())).toThrow("ML-KEM: unexpected output");
    expect(() => mlbuaEncaps(lying(1568, 31), upk, fresh())).toThrow("ML-KEM: unexpected output");
    expect(mlbuaEncaps(lying(1568, 32), upk, fresh()).k.length).toBe(32);
  });
});
