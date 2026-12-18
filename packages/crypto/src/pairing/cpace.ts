/**
 * CPace with CPACE-X25519-SHA512 (draft-irtf-cfrg-cpace-21) as draft-vos-cfrg-pqpake-04 uses it
 * inside CPaceOQUAKE: the initiator-responder transcript, no associated data, and `TH` over the
 * public context and both shares.
 *
 * The scalar multiplication is Web Crypto X25519: a scalar is imported as a PKCS8 private key
 * (Web Crypto does not import a JWK with only `d`), the point as a raw public key, and
 * `deriveBits` clamps the scalar and masks bit 255 of the point as RFC 7748 asks. Web Crypto
 * refuses a result of all zeros, which is the neutral element CPace must abort on.
 *
 * Elligator2 runs on BigInt. It has no branch on secret data, but BigInt itself makes no promise
 * of constant time. See section 6.4 of the design for why that is acceptable here.
 */

import { asBytes, concatBytes } from "../util.js";
import { ascii, bigToBytesLE, bytesToBigLE, lvCat } from "./bytes.js";
import { transcriptHash } from "./kdf.js";
import type { PairRandom } from "./random.js";

export const CPACE_POINT_LENGTH = 32;
export const CPACE_ISK_LENGTH = 64;

const P = 2n ** 255n - 19n;
const A = 486662n;
const Z = 2n;
const DSI = ascii("CPace255");
/** s_in_bytes of SHA-512, the block size the generator string pads its first block to. */
const HASH_BLOCK = 128;

/** PKCS8 prefix of a raw X25519 private key (RFC 8410), followed by the 32 scalar bytes. */
const PKCS8_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20,
]);

export class CPaceError extends Error {
  constructor(message = "CPace: invalid point") {
    super(message);
    this.name = "CPaceError";
  }
}

function mod(n: bigint): bigint {
  const r = n % P;
  return r < 0n ? r + P : r;
}

/** n^e mod p. The exponents are public constants, so branching on their bits is fine. */
function powMod(n: bigint, e: bigint): bigint {
  let result = 1n;
  let base = mod(n);
  while (e > 0n) {
    if (e & 1n) result = (result * base) % P;
    base = (base * base) % P;
    e >>= 1n;
  }
  return result;
}

/** Elligator2 onto Curve25519, the map of the CPace draft for X25519 (Z = 2). */
export function elligator2(r: bigint): bigint {
  // 1 + 2r^2 is never 0 mod p, because -1/2 is not a square, so the inverse always exists.
  const v = mod(-A * powMod(1n + Z * r * r, P - 2n));
  // epsilon is the Legendre symbol: 1, p - 1 (that is -1) or 0. The formula selects arithmetically.
  const epsilon = powMod(v * v * v + A * v * v + v, (P - 1n) / 2n);
  return mod(epsilon * v - (1n - epsilon) * A * powMod(2n, P - 2n));
}

/** The CPace generator for a password, channel identifier and session id. */
export async function calculateGenerator(
  prs: Uint8Array,
  ci: Uint8Array,
  sid: Uint8Array,
): Promise<Uint8Array> {
  const zpad = Math.max(0, HASH_BLOCK - 1 - lvCat(prs).length - lvCat(DSI).length);
  const genStr = lvCat(DSI, prs, new Uint8Array(zpad), ci, sid);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-512", asBytes(genStr)));
  const u = hash.slice(0, 32);
  u[31]! &= 0x7f;
  return bigToBytesLE(elligator2(bytesToBigLE(u)), 32);
}

/** X25519(scalar, point). Throws `CPaceError` on the neutral element. */
export async function scalarMult(scalar: Uint8Array, point: Uint8Array): Promise<Uint8Array> {
  if (scalar.length !== 32 || point.length !== CPACE_POINT_LENGTH) {
    throw new CPaceError("CPace: invalid length");
  }
  const pkcs8 = concatBytes(PKCS8_PREFIX, scalar);
  try {
    const priv = await crypto.subtle.importKey("pkcs8", asBytes(pkcs8), { name: "X25519" }, false, [
      "deriveBits",
    ]);
    const pub = await crypto.subtle.importKey("raw", asBytes(point), { name: "X25519" }, true, []);
    return new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "X25519", public: pub } as EcdhKeyDeriveParams,
        priv,
        256,
      ),
    );
  } catch {
    // Web Crypto throws an OperationError for a result of all zeros (a point of small order).
    throw new CPaceError();
  } finally {
    pkcs8.fill(0);
  }
}

/**
 * Rejects a share an honest peer can never send: bit 255 set or a u-coordinate of p or more.
 * X25519 outputs are always canonical. Firefox already refuses some of these points while
 * Chromium and WebKit mask them, so the check makes every engine (and Bun) behave the same.
 */
export function assertCanonicalShare(Y: Uint8Array): void {
  if (Y.length !== CPACE_POINT_LENGTH || Y[31]! & 0x80 || bytesToBigLE(Y) >= P) {
    throw new CPaceError("CPace: non-canonical share");
  }
}

export interface CPaceInitState {
  ya: Uint8Array;
  Ya: Uint8Array;
}

export interface CPaceResult {
  isk: Uint8Array;
  th: Uint8Array;
}

function isk(publicContext: Uint8Array, k: Uint8Array, Ya: Uint8Array, Yb: Uint8Array) {
  const input = concatBytes(
    lvCat(concatBytes(DSI, ascii("_ISK")), publicContext, k),
    lvCat(Ya, new Uint8Array(0)),
    lvCat(Yb, new Uint8Array(0)),
  );
  return crypto.subtle.digest("SHA-512", asBytes(input)).then((h) => new Uint8Array(h));
}

/** The initiator's first step: its share Ya. */
export async function cpaceInit(
  prs: Uint8Array,
  publicContext: Uint8Array,
  secretContext: Uint8Array,
  rng: PairRandom,
): Promise<CPaceInitState> {
  const g = await calculateGenerator(prs, secretContext, publicContext);
  const ya = rng.bytes(32, "cpace_ya");
  return { ya, Ya: await scalarMult(ya, g) };
}

/** The responder's step: its share Yb, ISK and the transcript hash. */
export async function cpaceRespond(
  dst: Uint8Array,
  prs: Uint8Array,
  publicContext: Uint8Array,
  secretContext: Uint8Array,
  Ya: Uint8Array,
  rng: PairRandom,
): Promise<CPaceResult & { Yb: Uint8Array }> {
  assertCanonicalShare(Ya);
  const g = await calculateGenerator(prs, secretContext, publicContext);
  const yb = rng.bytes(32, "cpace_yb");
  try {
    const Yb = await scalarMult(yb, g);
    const k = await scalarMult(yb, Ya);
    const result = {
      isk: await isk(publicContext, k, Ya, Yb),
      th: await transcriptHash(dst, "CPace", publicContext, Ya, Yb),
      Yb,
    };
    k.fill(0);
    return result;
  } finally {
    yb.fill(0);
  }
}

/** The initiator's last step: ISK and the transcript hash. */
export async function cpaceFinish(
  dst: Uint8Array,
  state: CPaceInitState,
  publicContext: Uint8Array,
  Yb: Uint8Array,
): Promise<CPaceResult> {
  try {
    assertCanonicalShare(Yb);
    const k = await scalarMult(state.ya, Yb);
    const result = {
      isk: await isk(publicContext, k, state.Ya, Yb),
      th: await transcriptHash(dst, "CPace", publicContext, state.Ya, Yb),
    };
    k.fill(0);
    return result;
  } finally {
    state.ya.fill(0);
  }
}
