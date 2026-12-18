/**
 * CPaceOQUAKE of draft-vos-cfrg-pqpake-04 (section 7), configuration
 * `cpaceoquake-x25519-mlbuaskem1024`: CPace over X25519 and SHA-512, then OQUAKE with
 * ML-BUA-sKEM-1024, combined so the key stays secret while either part holds.
 *
 * Roles: the initiator sends msg1 and msg3 (device B, which wants the link), the responder
 * sends msg2 and checks last (device A, which has the link).
 *
 * The secret context is the CPace channel identifier and goes into the generator only, not into
 * the transcript. SkySend therefore binds its own context into the public context, which
 * Appendix C.1 of the draft allows.
 */

import { concatBytes } from "../util.js";
import { ascii, lv } from "./bytes.js";
import {
  CPACE_POINT_LENGTH,
  cpaceFinish,
  cpaceInit,
  cpaceRespond,
  type CPaceInitState,
} from "./cpace.js";
import { expand, extract } from "./kdf.js";
import type { MlKem1024 } from "./kemeleon.js";
import {
  OQUAKE_INIT_LENGTH,
  OQUAKE_NKEY,
  OQUAKE_RESP_LENGTH,
  oquakeFinish,
  oquakeInit,
  oquakeRespond,
  type OquakeInitState,
} from "./oquake.js";
import type { PairRandom } from "./random.js";

/** DST of `cpaceoquake-x25519-mlbuaskem1024` in draft -04, section 9. */
export const CPACE_OQUAKE_DST = Uint8Array.from(
  "443e3089985f0f8dddfb20cc5e8618f447bdcfe6dd39abb23911cd784c075120".match(/../g)!,
  (b) => parseInt(b, 16),
);

export const MSG1_LENGTH = 2 + CPACE_POINT_LENGTH; // 34
export const MSG2_LENGTH = 2 + CPACE_POINT_LENGTH + OQUAKE_INIT_LENGTH; // 1694
export const MSG3_LENGTH = OQUAKE_RESP_LENGTH; // 1600

export interface CPaceOquakeInput {
  kem: MlKem1024;
  prs: Uint8Array;
  publicContext: Uint8Array;
  secretContext: Uint8Array;
  rng: PairRandom;
  /** Only for the standalone draft vectors. Defaults to the DST of the configuration. */
  dst?: Uint8Array;
}

export interface ResponderState {
  oquake: OquakeInitState;
  key1: Uint8Array;
  dst: Uint8Array;
  kem: MlKem1024;
}

export interface PakeOutput {
  key: Uint8Array;
  th: Uint8Array;
}

export async function combineKeys(
  dst: Uint8Array,
  key1: Uint8Array,
  key2: Uint8Array,
  th2: Uint8Array,
) {
  const prk = await extract(key2, concatBytes(dst, ascii("CPaceOQUAKE"), th2, key1));
  return expand(prk, concatBytes(dst, ascii("key")), OQUAKE_NKEY);
}

function readShare(message: Uint8Array): { Y: Uint8Array; rest: Uint8Array } {
  if (message.length < 2 || ((message[0]! << 8) | message[1]!) !== CPACE_POINT_LENGTH) {
    throw new Error("CPaceOQUAKE: invalid share length");
  }
  return {
    Y: message.subarray(2, 2 + CPACE_POINT_LENGTH),
    rest: message.subarray(2 + CPACE_POINT_LENGTH),
  };
}

/** Initiator (B): msg1. */
export async function initiatorStart(
  input: CPaceOquakeInput,
): Promise<{ state: CPaceInitState; msg1: Uint8Array }> {
  const state = await cpaceInit(input.prs, input.publicContext, input.secretContext, input.rng);
  return { state, msg1: lv(state.Ya) };
}

/** Responder (A): msg2 from msg1. */
export async function responderRespond(
  input: CPaceOquakeInput,
  msg1: Uint8Array,
): Promise<{ state: ResponderState; msg2: Uint8Array }> {
  const dst = input.dst ?? CPACE_OQUAKE_DST;
  if (msg1.length !== MSG1_LENGTH) throw new Error("CPaceOQUAKE: invalid msg1 length");
  const { Y: Ya } = readShare(msg1);
  const cpace = await cpaceRespond(
    dst,
    input.prs,
    input.publicContext,
    input.secretContext,
    Ya,
    input.rng,
  );
  const oquake = await oquakeInit(
    { dst, kem: input.kem },
    input.prs,
    cpace.th,
    cpace.isk,
    input.rng,
  );
  return {
    state: { oquake: oquake.state, key1: cpace.isk, dst, kem: input.kem },
    msg2: concatBytes(lv(cpace.Yb), oquake.message),
  };
}

/** Initiator (B): msg3 and the key from msg2. */
export async function initiatorFinish(
  input: CPaceOquakeInput,
  state: CPaceInitState,
  msg2: Uint8Array,
): Promise<PakeOutput & { msg3: Uint8Array }> {
  const dst = input.dst ?? CPACE_OQUAKE_DST;
  const { Y: Yb, rest } = readShare(msg2);
  const cpace = await cpaceFinish(dst, state, input.publicContext, Yb);
  const oquake = await oquakeRespond(
    { dst, kem: input.kem },
    input.prs,
    cpace.th,
    cpace.isk,
    rest,
    input.rng,
  );
  const key = await combineKeys(dst, cpace.isk, oquake.key, oquake.th);
  cpace.isk.fill(0);
  oquake.key.fill(0);
  return { key, th: oquake.th, msg3: oquake.message };
}

/**
 * Responder (A): the key from msg3. A wrong password yields a random key, never an error, so the
 * caller must confirm the key before it trusts it (SkySend's tagB).
 */
export async function responderFinish(
  state: ResponderState,
  msg3: Uint8Array,
  rng: PairRandom,
): Promise<PakeOutput> {
  const oquake = await oquakeFinish({ dst: state.dst, kem: state.kem }, state.oquake, msg3, rng);
  const key = await combineKeys(state.dst, state.key1, oquake.key, oquake.th);
  state.key1.fill(0);
  oquake.key.fill(0);
  return { key, th: oquake.th };
}
