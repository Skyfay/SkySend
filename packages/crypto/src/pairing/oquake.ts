/**
 * OQUAKE of draft-vos-cfrg-pqpake-04 (section 6) with ML-BUA-sKEM-1024, HKDF-SHA256,
 * Nr = 64, Nkc = 32, Nkey = 32. Followed line by line from the draft's reference code at the
 * tag draft-vos-cfrg-pqpake-04.
 *
 * The OQUAKE initiator makes the KEM key pair, the responder encapsulates. Inside CPaceOQUAKE the
 * roles swap: the CPace responder (device A) is the OQUAKE initiator.
 */

import { concatBytes, constantTimeEqual } from "../util.js";
import { ascii, lv, xor } from "./bytes.js";
import { expand, extract, transcriptHash } from "./kdf.js";
import {
  MLBUA_NCT,
  MLBUA_NPK,
  MLBUA_NRHO,
  MLBUA_NT,
  mlbuaEncaps,
  mlbuaKeyGen,
  type MlKem1024,
} from "./kemeleon.js";
import type { PairRandom } from "./random.js";

export const OQUAKE_NR = 64;
export const OQUAKE_NKC = 32;
export const OQUAKE_NKEY = 32;
export const OQUAKE_INIT_LENGTH = OQUAKE_NR + MLBUA_NT + MLBUA_NRHO; // 1660
export const OQUAKE_RESP_LENGTH = MLBUA_NCT + OQUAKE_NKC; // 1600

export interface OquakeParams {
  dst: Uint8Array;
  kem: MlKem1024;
}

export interface OquakeInitState {
  effectivePrs: Uint8Array;
  sk: Uint8Array;
  upk: Uint8Array;
  rho: Uint8Array;
  s: Uint8Array;
  T: Uint8Array;
  publicContext: Uint8Array;
}

const label = (dst: Uint8Array, text: string) => concatBytes(dst, ascii(text));

async function effectivePrs(
  dst: Uint8Array,
  prs: Uint8Array,
  publicContext: Uint8Array,
  secretContext: Uint8Array,
): Promise<Uint8Array> {
  const prk = await extract(
    prs,
    concatBytes(label(dst, "OQUAKE-context"), lv(publicContext), lv(secretContext)),
  );
  return expand(prk, label(dst, "effective_PRS"), OQUAKE_NKEY);
}

async function pad(
  dst: Uint8Array,
  key: Uint8Array,
  input: Uint8Array,
  info: string,
  length: number,
): Promise<Uint8Array> {
  const prk = await extract(key, concatBytes(label(dst, "OQUAKE"), input));
  return expand(prk, label(dst, info), length);
}

async function sessionKeys(
  dst: Uint8Array,
  ePrs: Uint8Array,
  transcript: Uint8Array,
): Promise<{ h: Uint8Array; key: Uint8Array }> {
  const prk = await extract(ePrs, concatBytes(label(dst, "OQUAKE"), transcript));
  return {
    h: await expand(prk, label(dst, "confirm"), OQUAKE_NKC),
    key: await expand(prk, label(dst, "key"), OQUAKE_NKEY),
  };
}

export async function oquakeInit(
  params: OquakeParams,
  prs: Uint8Array,
  publicContext: Uint8Array,
  secretContext: Uint8Array,
  rng: PairRandom,
): Promise<{ state: OquakeInitState; message: Uint8Array }> {
  const ePrs = await effectivePrs(params.dst, prs, publicContext, secretContext);
  const { sk, upk } = mlbuaKeyGen(params.kem, rng);
  const ut = upk.subarray(0, MLBUA_NT);
  const rho = upk.slice(MLBUA_NT, MLBUA_NPK);
  const r = rng.bytes(OQUAKE_NR, "oquake_r");

  const T = xor(ut, await pad(params.dst, ePrs, concatBytes(rho, r), "T_pad", MLBUA_NT));
  const s = xor(r, await pad(params.dst, ePrs, concatBytes(rho, T), "s_pad", OQUAKE_NR));
  r.fill(0);

  return {
    state: { effectivePrs: ePrs, sk, upk, rho, s, T, publicContext },
    message: concatBytes(s, T, rho),
  };
}

export async function oquakeRespond(
  params: OquakeParams,
  prs: Uint8Array,
  publicContext: Uint8Array,
  secretContext: Uint8Array,
  message: Uint8Array,
  rng: PairRandom,
): Promise<{ message: Uint8Array; key: Uint8Array; th: Uint8Array }> {
  if (message.length !== OQUAKE_INIT_LENGTH) {
    throw new Error("OQUAKE initiator message has an invalid length");
  }
  const s = message.subarray(0, OQUAKE_NR);
  const T = message.subarray(OQUAKE_NR, OQUAKE_NR + MLBUA_NT);
  const rho = message.subarray(OQUAKE_NR + MLBUA_NT);

  const ePrs = await effectivePrs(params.dst, prs, publicContext, secretContext);
  const r = xor(s, await pad(params.dst, ePrs, concatBytes(rho, T), "s_pad", OQUAKE_NR));
  const ut = xor(T, await pad(params.dst, ePrs, concatBytes(rho, r), "T_pad", MLBUA_NT));
  const upk = concatBytes(ut, rho);
  const { k, ct } = mlbuaEncaps(params.kem, upk, rng);

  const { h, key } = await sessionKeys(params.dst, ePrs, concatBytes(s, T, rho, upk, ct, k));
  k.fill(0);
  ePrs.fill(0);
  const th = await transcriptHash(params.dst, "OQUAKE", publicContext, s, T, rho, ct, h);
  return { message: concatBytes(ct, h), key, th };
}

/**
 * The initiator's last step. On a wrong confirmation value it returns a random key instead of
 * failing, as the draft specifies, so the result alone proves nothing (section 6.3).
 */
export async function oquakeFinish(
  params: OquakeParams,
  state: OquakeInitState,
  message: Uint8Array,
  rng: PairRandom,
): Promise<{ key: Uint8Array; th: Uint8Array }> {
  if (message.length !== OQUAKE_RESP_LENGTH) {
    throw new Error("OQUAKE responder message has an invalid length");
  }
  const ct = message.subarray(0, MLBUA_NCT);
  const h = message.subarray(MLBUA_NCT);
  const th = await transcriptHash(
    params.dst,
    "OQUAKE",
    state.publicContext,
    state.s,
    state.T,
    state.rho,
    ct,
    h,
  );
  // ML-KEM rejects implicitly, so a ciphertext of the right length never throws here.
  const k = params.kem.decapsulate(ct, state.sk);
  const expected = await sessionKeys(
    params.dst,
    state.effectivePrs,
    concatBytes(state.s, state.T, state.rho, state.upk, ct, k),
  );
  k.fill(0);
  state.sk.fill(0);
  state.effectivePrs.fill(0);
  if (!constantTimeEqual(h, expected.h)) {
    expected.key.fill(0);
    return { key: rng.bytes(OQUAKE_NKEY, "random_key"), th };
  }
  return { key: expected.key, th };
}
