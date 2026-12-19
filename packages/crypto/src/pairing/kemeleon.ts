/**
 * ML-BUA-sKEM-1024 of draft-vos-cfrg-pqpake-04: ML-KEM-1024 whose encapsulation key is encoded
 * with Kemeleon (draft-irtf-cfrg-kemeleon-02, t = 132), so that it looks like uniform bytes.
 *
 * ML-KEM itself is injected (`MlKem1024`), like Argon2id, so this package keeps no dependency.
 * Kemeleon only needs the 12-bit packing of FIPS 203 and big integers.
 */

import { concatBytes } from "../util.js";
import { bigToBytesLE, bytesToBigLE } from "./bytes.js";
import type { PairRandom } from "./random.js";

/**
 * ML-KEM-1024 with derandomized key generation and encapsulation (FIPS 203 KeyGen_internal and
 * Encaps_internal), so that the test vectors can replay them. `dk` is opaque to this package.
 */
export interface MlKem1024 {
  keygen(seed: Uint8Array): { ek: Uint8Array; dk: Uint8Array };
  encapsulate(ek: Uint8Array, m: Uint8Array): { ct: Uint8Array; ss: Uint8Array };
  decapsulate(ct: Uint8Array, dk: Uint8Array): Uint8Array;
}

const N = 256;
const Q = 3329;
const K = 4;
const B = 2996; // ceil(N * log2(Q))
const T = 132;
const QN = BigInt(Q) ** BigInt(N);
const LIMIT = (1n << BigInt(B + T)) - 1n;

/** Bytes of one Kemeleon-encoded polynomial. */
export const KEMELEON_POLY_LENGTH = (B + T) / 8; // 391
export const MLBUA_NT = K * KEMELEON_POLY_LENGTH; // 1564
export const MLBUA_NRHO = 32;
export const MLBUA_NPK = MLBUA_NT + MLBUA_NRHO; // 1596
export const MLBUA_NCT = 1568;
const EK_POLY_BYTES = 384;
export const MLKEM_EK_LENGTH = K * EK_POLY_BYTES + 32; // 1568

function decodePoly12(bytes: Uint8Array): number[] {
  const coefficients: number[] = [];
  for (let i = 0; i < EK_POLY_BYTES; i += 3) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1]!;
    const b2 = bytes[i + 2]!;
    coefficients.push(b0 | ((b1 & 0x0f) << 8), (b1 >> 4) | (b2 << 4));
  }
  return coefficients;
}

function encodePoly12(coefficients: number[]): Uint8Array {
  const out = new Uint8Array(EK_POLY_BYTES);
  for (let i = 0, j = 0; i < N; i += 2, j += 3) {
    const c0 = coefficients[i]!;
    const c1 = coefficients[i + 1]!;
    out[j] = c0 & 0xff;
    out[j + 1] = (c0 >> 8) | ((c1 & 0x0f) << 4);
    out[j + 2] = c1 >> 4;
  }
  return out;
}

function accumulate(coefficients: number[]): bigint {
  let r = 0n;
  for (let i = coefficients.length - 1; i >= 0; i--) {
    const c = coefficients[i]!;
    if (c >= Q) throw new Error("Kemeleon: coefficient out of range");
    r = r * BigInt(Q) + BigInt(c);
  }
  return r;
}

function polys(ek: Uint8Array): number[][] {
  if (ek.length !== MLKEM_EK_LENGTH) throw new Error("Kemeleon: invalid key length");
  return Array.from({ length: K }, (_, i) =>
    decodePoly12(ek.subarray(i * EK_POLY_BYTES, (i + 1) * EK_POLY_BYTES)),
  );
}

/** The largest m of `VectorEncode` for one polynomial. */
export function maxM(coefficients: number[]): bigint {
  return (LIMIT - accumulate(coefficients)) / QN;
}

/** Kemeleon.EncodeEk with the randomness m of each polynomial given. */
export function encodeEkDerand(ek: Uint8Array, ms: bigint[]): Uint8Array {
  const ps = polys(ek);
  if (ms.length !== K) throw new Error("Kemeleon: wrong number of m");
  const parts = ps.map((p, i) => {
    const m = ms[i]!;
    if (m < 0n || m > maxM(p)) throw new Error("Kemeleon: m out of range");
    return bigToBytesLE(accumulate(p) + m * QN, KEMELEON_POLY_LENGTH);
  });
  return concatBytes(...parts, ek.subarray(K * EK_POLY_BYTES));
}

/** Kemeleon.EncodeEk with fresh randomness. */
export function encodeEk(ek: Uint8Array, rng: PairRandom): Uint8Array {
  const ms = polys(ek).map((p) => rng.integer(maxM(p), "kemeleon_m"));
  return encodeEkDerand(ek, ms);
}

/** Kemeleon.DecodeEk. Every byte string of the right length decodes to a valid key. */
export function decodeEk(upk: Uint8Array): Uint8Array {
  if (upk.length !== MLBUA_NPK) throw new Error("Kemeleon: invalid encoded key length");
  const parts: Uint8Array[] = [];
  for (let i = 0; i < K; i++) {
    let r =
      bytesToBigLE(upk.subarray(i * KEMELEON_POLY_LENGTH, (i + 1) * KEMELEON_POLY_LENGTH)) % QN;
    const coefficients: number[] = [];
    for (let j = 0; j < N; j++) {
      coefficients.push(Number(r % BigInt(Q)));
      r /= BigInt(Q);
    }
    parts.push(encodePoly12(coefficients));
  }
  return concatBytes(...parts, upk.subarray(MLBUA_NT));
}

/** ML-BUA-sKEM-1024 key generation: an opaque `sk` and the uniform-looking public key `upk`. */
export function mlbuaKeyGen(kem: MlKem1024, rng: PairRandom): { sk: Uint8Array; upk: Uint8Array } {
  const seed = rng.bytes(64, "keygen_seed");
  try {
    const { ek, dk } = kem.keygen(seed);
    return { sk: dk, upk: encodeEk(ek, rng) };
  } finally {
    seed.fill(0);
  }
}

/** ML-BUA-sKEM-1024 encapsulation to an encoded public key. */
export function mlbuaEncaps(
  kem: MlKem1024,
  upk: Uint8Array,
  rng: PairRandom,
): { k: Uint8Array; ct: Uint8Array } {
  const m = rng.bytes(32, "encaps_m");
  try {
    const { ct, ss } = kem.encapsulate(decodeEk(upk), m);
    if (ct.length !== MLBUA_NCT || ss.length !== 32) throw new Error("ML-KEM: unexpected output");
    return { k: ss, ct };
  } finally {
    m.fill(0);
  }
}
