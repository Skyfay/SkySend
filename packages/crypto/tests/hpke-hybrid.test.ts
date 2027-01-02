import { describe, expect, it, vi } from "vitest";
import {
  HYBRID_ENC_LENGTH,
  HYBRID_PUBLIC_KEY_LENGTH,
  HYBRID_SCHEDULE,
  keySchedule,
  openHybrid,
  sealHybrid,
} from "../src/hpke.js";
import { randomBytes } from "../src/util.js";
import { flipped, fromHex, hybridKem, toHex } from "./helpers.js";
import vectors from "./fixtures/hpke-mlkem1024-p384-sha384-aes256gcm.json";

const info = fromHex(vectors.info);
const aad = fromHex(vectors.encryption.aad);
const pt = fromHex(vectors.encryption.pt);
const pkR = fromHex(vectors.pkRm);
const skR = fromHex(vectors.skRm);

describe("the hybrid suite against the test vectors of draft-ietf-hpke-pq-05", () => {
  it("should be the suite of the vectors", () => {
    const id = [0, Number(vectors.kem_id), 0, Number(vectors.kdf_id), 0, Number(vectors.aead_id)];
    expect([...HYBRID_SCHEDULE.suiteId.slice(4)]).toEqual(id);
  });

  it("should expand the seed to the vector's public key", () => {
    expect(toHex(hybridKem.publicKey(skR))).toBe(vectors.pkRm);
    expect(pkR.length).toBe(HYBRID_PUBLIC_KEY_LENGTH);
  });

  it("should encapsulate to the vector's enc and shared secret", () => {
    const { enc, ss } = hybridKem.encapsulate(pkR, fromHex(vectors.ikmE));
    expect(toHex(enc)).toBe(vectors.enc);
    expect(toHex(ss)).toBe(vectors.shared_secret);
    expect(enc.length).toBe(HYBRID_ENC_LENGTH);
  });

  it("should decapsulate to the vector's shared secret", () => {
    expect(toHex(hybridKem.decapsulate(fromHex(vectors.enc), skR))).toBe(vectors.shared_secret);
  });

  it("should derive the vector's key schedule", async () => {
    const schedule = await keySchedule(HYBRID_SCHEDULE, fromHex(vectors.shared_secret), info);
    expect(toHex(schedule.key)).toBe(vectors.key);
    expect(toHex(schedule.baseNonce)).toBe(vectors.base_nonce);
    expect(vectors.encryption.nonce).toBe(vectors.base_nonce);
  });

  it("should seal to the vector's ciphertext and open it", async () => {
    const sealed = await sealHybrid(hybridKem, pkR, info, aad, pt, fromHex(vectors.ikmE));
    expect(toHex(sealed.enc)).toBe(vectors.enc);
    expect(toHex(sealed.ciphertext)).toBe(vectors.encryption.ct);
    const opened = await openHybrid(hybridKem, sealed.enc, skR, info, aad, sealed.ciphertext);
    expect(toHex(opened)).toBe(vectors.encryption.pt);
  });
});

describe("sealHybrid and openHybrid", () => {
  it("should round-trip with fresh randomness of the right length each time", async () => {
    const seed = randomBytes(32);
    const publicKey = hybridKem.publicKey(seed);
    const encapsulate = vi.fn(hybridKem.encapsulate);
    const kem = { ...hybridKem, encapsulate };
    const message = randomBytes(32);
    const first = await sealHybrid(kem, publicKey, info, aad, message);
    const second = await sealHybrid(kem, publicKey, info, aad, message);
    expect(toHex(first.enc)).not.toBe(toHex(second.enc));
    expect(encapsulate.mock.calls.map(([, randomness]) => randomness.length)).toEqual([80, 80]);
    for (const { enc, ciphertext } of [first, second]) {
      expect(await openHybrid(kem, enc, seed, info, aad, ciphertext)).toEqual(message);
    }
  });

  it("should refuse a change to either half of enc, the ciphertext, the info, the aad or the key", async () => {
    const { enc, ciphertext } = await sealHybrid(hybridKem, pkR, info, aad, pt);
    const open = (e = enc, c = ciphertext, i = info, a = aad, s = skR) =>
      openHybrid(hybridKem, e, s, i, a, c);
    await expect(open()).resolves.toEqual(pt);
    // ML-KEM ciphertext, x and y of the curve point.
    for (const index of [0, 1567, 1569, 1664]) {
      await expect(open(flipped(enc, index))).rejects.toThrow();
    }
    await expect(open(enc, flipped(ciphertext))).rejects.toThrow();
    await expect(open(enc, flipped(ciphertext, ciphertext.length - 1))).rejects.toThrow();
    await expect(open(enc, ciphertext, flipped(info))).rejects.toThrow();
    await expect(open(enc, ciphertext, info, flipped(aad))).rejects.toThrow();
    await expect(open(enc, ciphertext, info, aad, flipped(skR))).rejects.toThrow();
  });

  it("should need both halves of the key", async () => {
    // A key that shares one half with the recipient's must not open anything, which is the
    // point of a hybrid: an attacker who broke one half still has to break the other.
    const other = hybridKem.publicKey(randomBytes(32));
    const mixed = [
      new Uint8Array([...pkR.slice(0, 1568), ...other.slice(1568)]),
      new Uint8Array([...other.slice(0, 1568), ...pkR.slice(1568)]),
    ];
    for (const publicKey of mixed) {
      const { enc, ciphertext } = await sealHybrid(hybridKem, publicKey, info, aad, pt);
      await expect(openHybrid(hybridKem, enc, skR, info, aad, ciphertext)).rejects.toThrow();
    }
  });

  it("should refuse a public key that is none", async () => {
    const offCurve = flipped(pkR, pkR.length - 1);
    await expect(sealHybrid(hybridKem, offCurve, info, aad, pt)).rejects.toThrow();
    await expect(sealHybrid(hybridKem, pkR.slice(1), info, aad, pt)).rejects.toThrow();
  });
});
