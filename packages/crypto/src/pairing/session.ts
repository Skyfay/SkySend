/**
 * SkySend's layer on top of CPaceOQUAKE: the context binding, key confirmation by the receiver
 * (tagB), the device label and the sealed link. Design section 4.5.
 *
 *   prk      = HKDF-Extract(SHA-256(lv("skysend-pair-v1") || lv(th)), K)
 *   kConfirm = HKDF-Expand(prk, "skysend-pair-v1 confirm")   HMAC-SHA256
 *   kLabel   = HKDF-Expand(prk, "skysend-pair-v1 label")     AES-256-GCM
 *   kSeal    = HKDF-Expand(prk, "skysend-pair-v1 seal")      AES-256-GCM
 *   tagB     = HMAC(kConfirm, lv("receiver") || lv(th))
 *
 * Roles: the receiver (B, wants the link) is the CPaceOQUAKE initiator, the sender (A, has the
 * link) the responder, so the party with something to lose checks last.
 *
 * Deliberate deviation from section 10 of the draft (SHOULD NOT make the outcome
 * distinguishable): the sender must know for sure whether the code was right before it asks its
 * person, so a wrong tagB ends the attempt with an explicit "fail". An impostor learns that
 * anyway because no link arrives, and every failure rotates the secret on the sender, so this
 * oracle never answers twice for the same password. Keep this note for audits.
 */

import {
  asBytes,
  concatBytes,
  constantTimeEqual,
  decodeUtf8,
  encodeUtf8,
  randomBytes,
} from "../util.js";
import { ascii, encodePublicContext, lv } from "./bytes.js";
import {
  initiatorFinish,
  initiatorStart,
  MSG1_LENGTH,
  MSG2_LENGTH,
  MSG3_LENGTH,
  responderFinish,
  responderRespond,
  type CPaceOquakeInput,
  type ResponderState,
} from "./cpace-oquake.js";
import type { CPaceInitState } from "./cpace.js";
import type { MlKem1024 } from "./kemeleon.js";
import { systemRandom, type PairRandom } from "./random.js";

/**
 * The one suite of this build: CPaceOQUAKE `cpaceoquake-x25519-mlbuaskem1024` of
 * draft-vos-cfrg-pqpake-04 plus SkySend layer v1. A receiver never takes a suite from the server.
 * A new draft revision or layer change gets a new byte that replaces this one, never a second.
 */
export const PAIR_SUITE = 0x01;

export const PAIR_SID_LENGTH = 16;
export const PAIR_TAG_LENGTH = 32;
export const PAIR_LABEL_LENGTH = 12 + 2 + 16; // 30
export const PAIR_LINK_PAD = 1024;
export const PAIR_SEALED_LENGTH = 12 + PAIR_LINK_PAD + 16; // 1052
export const PAIR_MSG1_LENGTH = MSG1_LENGTH; // 34
export const PAIR_MSG2_LENGTH = MSG2_LENGTH; // 1694
export const PAIR_MSG3_LENGTH = MSG3_LENGTH + PAIR_TAG_LENGTH + PAIR_LABEL_LENGTH; // 1662

/** The browser list of the device label. The order is part of the wire format. */
export const PAIR_BROWSERS = ["other", "firefox", "chrome", "safari", "edge", "cli"] as const;
/** The system list of the device label. The order is part of the wire format. */
export const PAIR_SYSTEMS = ["other", "windows", "macos", "linux", "android", "ios"] as const;

export type PairBrowser = (typeof PAIR_BROWSERS)[number];
export type PairSystem = (typeof PAIR_SYSTEMS)[number];

/** What the receiver claims to be. Unknown indices from a newer client read as `unknown`. */
export interface PairDevice {
  browser: PairBrowser | "unknown";
  system: PairSystem | "unknown";
}

/** What both sides know before the handshake. */
export interface PairParams {
  kem: MlKem1024;
  /** The secret digits of the code, as typed or generated. */
  secret: string;
  /** `location.origin` of the instance, the same on both sides. */
  origin: string;
  channel: number;
  /** 16 random bytes from the sender, new with every code. */
  sid: Uint8Array;
  /** Only for test vectors. */
  rng?: PairRandom;
}

const LAYER = "skysend-pair-v1";

/** ctx = lv("skysend-pair-v1") || lv(origin) || lv(C) || lv(suite), design 4.4. */
export function pairContext(origin: string, channel: number): Uint8Array {
  return concatBytes(
    lv(ascii(LAYER)),
    lv(encodeUtf8(origin)),
    lv(ascii(String(channel))),
    lv(new Uint8Array([PAIR_SUITE])),
  );
}

function pakeInput(p: PairParams): CPaceOquakeInput {
  if (!/^\d{7}$/.test(p.secret)) throw new Error("Invalid pairing secret");
  if (p.sid.length !== PAIR_SID_LENGTH) throw new Error("Invalid pairing session id");
  return {
    kem: p.kem,
    prs: ascii(p.secret),
    publicContext: concatBytes(
      encodePublicContext(p.sid, ascii("receiver"), ascii("sender")),
      pairContext(p.origin, p.channel),
    ),
    secretContext: new Uint8Array(0),
    rng: p.rng ?? systemRandom,
  };
}

/** A fresh session id for a new code. */
export function generatePairSid(): Uint8Array {
  return randomBytes(PAIR_SID_LENGTH);
}

/** The keys of a confirmed pairing. None of them can be exported. */
export interface PairKeys {
  confirm: CryptoKey;
  label: CryptoKey;
  seal: CryptoKey;
  th: Uint8Array;
}

async function deriveKeys(key: Uint8Array, th: Uint8Array): Promise<PairKeys> {
  const salt = await crypto.subtle.digest(
    "SHA-256",
    asBytes(concatBytes(lv(ascii(LAYER)), lv(th))),
  );
  const ikm = await crypto.subtle.importKey("raw", asBytes(key), "HKDF", false, ["deriveKey"]);
  key.fill(0);
  const derive = (
    info: string,
    algorithm: HmacImportParams | AesKeyAlgorithm,
    usages: KeyUsage[],
  ) =>
    crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info: asBytes(ascii(`${LAYER} ${info}`)) },
      ikm,
      algorithm,
      false,
      usages,
    );
  return {
    confirm: await derive("confirm", { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]),
    label: await derive("label", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]),
    seal: await derive("seal", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]),
    th,
  };
}

async function tagB(keys: PairKeys): Promise<Uint8Array> {
  const data = concatBytes(lv(ascii("receiver")), lv(keys.th));
  return new Uint8Array(await crypto.subtle.sign("HMAC", keys.confirm, asBytes(data)));
}

async function gcmSeal(key: CryptoKey, plaintext: Uint8Array, aad: string): Promise<Uint8Array> {
  const nonce = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: asBytes(nonce), additionalData: asBytes(ascii(aad)) },
    key,
    asBytes(plaintext),
  );
  return concatBytes(nonce, new Uint8Array(ct));
}

async function gcmOpen(key: CryptoKey, sealed: Uint8Array, aad: string): Promise<Uint8Array> {
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: asBytes(sealed.subarray(0, 12)), additionalData: asBytes(ascii(aad)) },
    key,
    asBytes(sealed.subarray(12)),
  );
  return new Uint8Array(pt);
}

function deviceIndex<T extends string>(list: readonly T[], value: T | "unknown"): number {
  const i = list.indexOf(value as T);
  return i < 0 ? 0 : i;
}

// ── Receiver (B) ──────────────────────────────────────────────────────────

export interface ReceiverState {
  params: PairParams;
  pake: CPaceInitState;
}

/** B, step 1: msg1 for `join`. */
export async function receiverStart(
  params: PairParams,
): Promise<{ state: ReceiverState; msg1: Uint8Array }> {
  const { state, msg1 } = await initiatorStart(pakeInput(params));
  return { state: { params, pake: state }, msg1 };
}

/**
 * B, step 2: from A's msg2, the message for A (msg3 || tagB || label) and the keys that will
 * open the link. Throws on a malformed msg2. A wrong code is only noticed by A.
 */
export async function receiverFinish(
  state: ReceiverState,
  msg2: Uint8Array,
  device: PairDevice,
): Promise<{ message: Uint8Array; keys: PairKeys }> {
  if (msg2.length !== PAIR_MSG2_LENGTH) throw new Error("Invalid pairing message");
  const out = await initiatorFinish(pakeInput(state.params), state.pake, msg2);
  const keys = await deriveKeys(out.key, out.th);
  const label = await gcmSeal(
    keys.label,
    new Uint8Array([
      deviceIndex(PAIR_BROWSERS, device.browser),
      deviceIndex(PAIR_SYSTEMS, device.system),
    ]),
    `${LAYER} label`,
  );
  return { message: concatBytes(out.msg3, await tagB(keys), label), keys };
}

/** B, step 3: the link from A's sealed message. Throws if it was not sealed with these keys. */
export async function openPairedLink(keys: PairKeys, sealed: Uint8Array): Promise<string> {
  if (sealed.length !== PAIR_SEALED_LENGTH) throw new Error("Invalid sealed link");
  const padded = await gcmOpen(keys.seal, sealed, `${LAYER} link`);
  const length = (padded[0]! << 8) | padded[1]!;
  if (length > PAIR_LINK_PAD - 2) throw new Error("Invalid sealed link");
  for (let i = 2 + length; i < padded.length; i++) {
    if (padded[i] !== 0) throw new Error("Invalid sealed link");
  }
  return decodeUtf8(padded.subarray(2, 2 + length));
}

// ── Sender (A) ────────────────────────────────────────────────────────────

export interface SenderState {
  pake: ResponderState;
  rng: PairRandom;
}

/** A, step 1: msg2 from B's msg1. Throws on a malformed msg1 (no attempt is spent). */
export async function senderRespond(
  params: PairParams,
  msg1: Uint8Array,
): Promise<{ state: SenderState; msg2: Uint8Array }> {
  if (msg1.length !== PAIR_MSG1_LENGTH) throw new Error("Invalid pairing message");
  const input = pakeInput(params);
  const { state, msg2 } = await responderRespond(input, msg1);
  return { state: { pake: state, rng: input.rng }, msg2 };
}

export type SenderVerdict = { ok: false } | { ok: true; keys: PairKeys; device: PairDevice };

/**
 * A, step 2: checks B's tagB in constant time. `ok: false` means the code was wrong (or the
 * message was tampered with): send "fail" and rotate the secret. Only on `ok: true` may A ask its
 * person and then call `sealPairedLink`.
 */
export async function senderVerify(
  state: SenderState,
  message: Uint8Array,
): Promise<SenderVerdict> {
  if (message.length !== PAIR_MSG3_LENGTH) return { ok: false };
  const msg3 = message.subarray(0, MSG3_LENGTH);
  const tag = message.subarray(MSG3_LENGTH, MSG3_LENGTH + PAIR_TAG_LENGTH);
  const label = message.subarray(MSG3_LENGTH + PAIR_TAG_LENGTH);
  let keys: PairKeys;
  try {
    const out = await responderFinish(state.pake, msg3, state.rng);
    keys = await deriveKeys(out.key, out.th);
  } catch {
    return { ok: false };
  }
  if (!constantTimeEqual(tag, await tagB(keys))) return { ok: false };
  let ids: Uint8Array;
  try {
    ids = await gcmOpen(keys.label, label, `${LAYER} label`);
  } catch {
    return { ok: false };
  }
  return {
    ok: true,
    keys,
    device: {
      browser: PAIR_BROWSERS[ids[0]!] ?? "unknown",
      system: PAIR_SYSTEMS[ids[1]!] ?? "unknown",
    },
  };
}

/** A, step 3: the link sealed for B, padded to a fixed size. */
export async function sealPairedLink(keys: PairKeys, url: string): Promise<Uint8Array> {
  const bytes = encodeUtf8(url);
  if (bytes.length > PAIR_LINK_PAD - 2) throw new Error("Link too long to pair");
  const padded = new Uint8Array(PAIR_LINK_PAD);
  padded[0] = bytes.length >>> 8;
  padded[1] = bytes.length & 0xff;
  padded.set(bytes, 2);
  return gcmSeal(keys.seal, padded, `${LAYER} link`);
}
