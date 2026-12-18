// The pairing PAKE against the published test vectors: CPace (draft-irtf-cfrg-cpace), ML-KEM-1024
// (NIST ACVP) through the injected implementation, and ML-BUA-sKEM, OQUAKE and CPaceOQUAKE of
// draft-vos-cfrg-pqpake-04, Appendix E. These vectors are the go/no-go gate of the design.

import { describe, expect, it } from "vitest";
import { lvCat } from "../src/pairing/bytes.js";
import { calculateGenerator, CPaceError, scalarMult } from "../src/pairing/cpace.js";
import {
  initiatorFinish,
  initiatorStart,
  responderFinish,
  responderRespond,
} from "../src/pairing/cpace-oquake.js";
import { decodeEk, encodeEkDerand, mlbuaEncaps } from "../src/pairing/kemeleon.js";
import { expand, extract } from "../src/pairing/kdf.js";
import { oquakeFinish, oquakeInit, oquakeRespond } from "../src/pairing/oquake.js";
import { asBytes, concatBytes } from "../src/util.js";
import cpaceVectors from "./fixtures/pairing/cpace-x25519.json" with { type: "json" };
import cpaceOquake from "./fixtures/pairing/cpace-oquake.json" with { type: "json" };
import mlbua from "./fixtures/pairing/ml-bua-skem.json" with { type: "json" };
import mlkem from "./fixtures/pairing/ml-kem-1024.json" with { type: "json" };
import oquake from "./fixtures/pairing/oquake.json" with { type: "json" };
import { fromHex, toHex } from "./helpers.js";
import { nobleKem, replayRandom } from "./pairing-helpers.js";

const h = fromHex;

describe("CPace X25519 vectors", () => {
  const v = cpaceVectors.G_25519;

  it("should reproduce the generator, the shares, K and ISK", async () => {
    const g = await calculateGenerator(h(v.PRS), h(v.CI), h(v.sid));
    expect(toHex(g)).toBe(v.g);
    const Ya = await scalarMult(h(v.ya), g);
    const Yb = await scalarMult(h(v.yb), g);
    expect(toHex(Ya)).toBe(v.Ya);
    expect(toHex(Yb)).toBe(v.Yb);
    const K = await scalarMult(h(v.ya), Yb);
    expect(toHex(K)).toBe(v.K);
    expect(toHex(await scalarMult(h(v.yb), Ya))).toBe(v.K);
    const input = concatBytes(
      lvCat(new TextEncoder().encode("CPace255_ISK"), h(v.sid), K),
      lvCat(Ya, h(v.ADa)),
      lvCat(Yb, h(v.ADb)),
    );
    const isk = new Uint8Array(await crypto.subtle.digest("SHA-512", asBytes(input)));
    expect(toHex(isk)).toBe(v.ISK_IR);
  });

  for (const point of cpaceVectors.points) {
    it(`should handle ${point.name} like the draft`, async () => {
      const result = scalarMult(h(cpaceVectors.points_scalar), h(point.u));
      if (point.result === null) {
        await expect(result).rejects.toThrow(CPaceError);
      } else {
        expect(toHex(await result)).toBe(point.result);
      }
    });
  }
});

describe("ML-KEM-1024 through the injected implementation (ACVP)", () => {
  it("should reproduce keyGen", () => {
    for (const t of mlkem.keygen) {
      const { ek, dk } = nobleKem.keygen(h(t.d + t.z));
      expect(toHex(ek)).toBe(t.ek);
      expect(toHex(dk)).toBe(t.dk);
    }
  });

  it("should reproduce encapsulation and decapsulate it", () => {
    for (const t of mlkem.encapsulation) {
      const { ct, ss } = nobleKem.encapsulate(h(t.ek), h(t.m));
      expect(toHex(ct)).toBe(t.c);
      expect(toHex(ss)).toBe(t.k);
      expect(toHex(nobleKem.decapsulate(ct, h(t.dk)))).toBe(t.k);
    }
  });

  it("should reproduce decapsulation, implicit rejection included", () => {
    for (const t of mlkem.decapsulation) {
      expect(toHex(nobleKem.decapsulate(h(t.c), h(t.dk)))).toBe(t.k);
    }
  });
});

describe("HKDF-SHA256 split into Extract and Expand (RFC 5869)", () => {
  it("should reproduce test case 1", async () => {
    const prk = await extract(h("000102030405060708090a0b0c"), h("0b".repeat(22)));
    expect(toHex(prk)).toBe("077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5");
    expect(toHex(await expand(prk, h("f0f1f2f3f4f5f6f7f8f9"), 42))).toBe(
      "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865",
    );
  });
});

describe("ML-BUA-sKEM-1024 (Appendix E.1)", () => {
  const v = mlbua.vectors.find((x) => x.name === "ML-BUA-sKEM-1024")!;

  it("should reproduce upk, ct and k", () => {
    const { ek } = nobleKem.keygen(h(v.randomness.keygen_seed));
    const upk = encodeEkDerand(ek, v.randomness.kemeleon_m.map(BigInt));
    expect(toHex(upk)).toBe(v.outputs.upk);
    expect(toHex(decodeEk(upk))).toBe(toHex(ek));
    const { k, ct } = mlbuaEncaps(nobleKem, upk, replayRandom({ encaps_m: v.randomness.encaps_m }));
    expect(toHex(ct)).toBe(v.outputs.ct);
    expect(toHex(k)).toBe(v.outputs.k);
  });
});

describe("OQUAKE (Appendix E.2)", () => {
  const v = oquake.vectors[0]!;
  const params = {
    dst: h("601ed384c5775ddd3021f51a4660fff24bf4eaa7845a958b2cade75289d184cd"),
    kem: nobleKem,
  };

  it("should reproduce both messages, the key and th", async () => {
    const rng = replayRandom(v.randomness);
    const pc = h(v.inputs.public_context);
    const sc = h(v.inputs.secret_context);
    const init = await oquakeInit(params, h(v.inputs.PRS), pc, sc, rng);
    expect(toHex(init.message)).toBe(v.messages.init_msg);
    expect(toHex(init.state.upk)).toBe(v.intermediate.oquake_upk);
    const resp = await oquakeRespond(params, h(v.inputs.PRS), pc, sc, init.message, rng);
    expect(toHex(resp.message)).toBe(v.messages.resp_msg);
    expect(toHex(resp.key)).toBe(v.outputs.key);
    expect(toHex(resp.th)).toBe(v.outputs.th);
    const fin = await oquakeFinish(params, init.state, resp.message, rng);
    expect(toHex(fin.key)).toBe(v.outputs.key);
    expect(toHex(fin.th)).toBe(v.outputs.th);
    rng.assertConsumed();
  });
});

describe("CPaceOQUAKE x25519-mlbuaskem1024 (Appendix E.4)", () => {
  const v = cpaceOquake.vectors[0]!;

  it("should reproduce all three messages, the key and th", async () => {
    const rng = replayRandom(v.randomness);
    const input = {
      kem: nobleKem,
      prs: h(v.inputs.PRS),
      publicContext: h(v.inputs.public_context),
      secretContext: h(v.inputs.secret_context),
      rng,
    };
    const b = await initiatorStart(input);
    expect(toHex(b.msg1)).toBe(v.messages.msg1);
    const a = await responderRespond(input, b.msg1);
    expect(toHex(a.msg2)).toBe(v.messages.msg2);
    expect(toHex(a.state.key1)).toBe(v.intermediate.cpace_ISK);
    expect(toHex(a.state.oquake.upk)).toBe(v.intermediate.oquake_upk);
    const bDone = await initiatorFinish(input, b.state, a.msg2);
    expect(toHex(bDone.msg3)).toBe(v.messages.msg3);
    expect(toHex(bDone.key)).toBe(v.outputs.key);
    expect(toHex(bDone.th)).toBe(v.outputs.th);
    const aDone = await responderFinish(a.state, bDone.msg3, rng);
    expect(toHex(aDone.key)).toBe(v.outputs.key);
    expect(toHex(aDone.th)).toBe(v.outputs.th);
    rng.assertConsumed();
  });
});
