/**
 * HPKE in base mode, single-shot (RFC 9180), for exactly two suites:
 *
 *          hybrid                     P-256, of requests made before the hybrid
 *   KEM    MLKEM1024-P384  0x0051     DHKEM(P-256, HKDF-SHA256)  0x0010
 *   KDF    HKDF-SHA384     0x0002     HKDF-SHA256                0x0001
 *   AEAD   AES-256-GCM     0x0002     AES-256-GCM                0x0002
 *
 * File requests use it to wrap a file secret to the public key of a requester. Every wrap is
 * one seal with a fresh ephemeral key, so only sequence number 0 of the RFC's context exists
 * here and there is no context object to reuse by mistake.
 *
 * The hybrid KEM is the one of draft-ietf-hpke-pq-05 and draft-irtf-cfrg-concrete-hybrid-kems-04.
 * Its secret holds as long as either ML-KEM-1024 or ECDH over P-384 does. Not every browser has
 * ML-KEM in Web Crypto, so the caller injects the whole KEM (MlKem1024P384), like Argon2id.
 *
 * The P-256 KEM feeds the ephemeral and the recipient public key into the shared secret
 * (kem_context = enc || pkRm). That matters for P-256: ECDH only yields the x-coordinate,
 * so the negated ephemeral point gives the same DH output, and only the binding makes a
 * changed enc fail.
 *
 * Everything else is Web Crypto: ECDH for the DH, HMAC for LabeledExtract and LabeledExpand,
 * AES-GCM for the AEAD. tests/hpke.test.ts checks every step against the CFRG test vectors, and
 * tests/hpke-hybrid.test.ts against those of the draft.
 */

import { asBytes, concatBytes, encodeUtf8, randomBytes } from "./util.js";

const AEAD_ID = 0x0002;

/** Length of a serialized P-256 public key and of enc: an uncompressed point. */
export const HPKE_PUBLIC_KEY_LENGTH = 65;

const N_SECRET = 32;
const N_K = 32;
const N_N = 12;
const MODE_BASE = 0x00;

const EMPTY = new Uint8Array(0);
const VERSION = encodeUtf8("HPKE-v1");
/** The Web Crypto algorithm of the KEM. */
export const P256 = { name: "ECDH", namedCurve: "P-256" } as const;

function i2osp(value: number, length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = length - 1, v = value; i >= 0; i--, v >>>= 8) out[i] = v & 0xff;
  return out;
}

/** What LabeledExtract and LabeledExpand need: the suite_id and the hash of the KDF. */
interface LabeledKdf {
  suiteId: Uint8Array;
  hash: "SHA-256" | "SHA-384";
  /** Output length of the hash in bytes. */
  hashLength: number;
}

function hpkeSuiteId(kemId: number, kdfId: number): Uint8Array {
  return concatBytes(encodeUtf8("HPKE"), i2osp(kemId, 2), i2osp(kdfId, 2), i2osp(AEAD_ID, 2));
}

/** The KDF inside DHKEM(P-256, HKDF-SHA256). */
const P256_KEM_KDF: LabeledKdf = {
  suiteId: concatBytes(encodeUtf8("KEM"), i2osp(0x0010, 2)),
  hash: "SHA-256",
  hashLength: 32,
};

/** The key schedule of the P-256 suite. */
export const P256_SCHEDULE: LabeledKdf = {
  suiteId: hpkeSuiteId(0x0010, 0x0001),
  hash: "SHA-256",
  hashLength: 32,
};

/** The key schedule of the hybrid suite. */
export const HYBRID_SCHEDULE: LabeledKdf = {
  suiteId: hpkeSuiteId(0x0051, 0x0002),
  hash: "SHA-384",
  hashLength: 48,
};

/** Lengths of the hybrid KEM: the seed, which is the private key, the public key and enc. */
export const HYBRID_SEED_LENGTH = 32;
export const HYBRID_PUBLIC_KEY_LENGTH = 1665;
export const HYBRID_ENC_LENGTH = 1665;
/** The 32-byte message of ML-KEM and the 48-byte seed of the ephemeral P-384 key. */
const HYBRID_RANDOMNESS_LENGTH = 80;

/**
 * The KEM MLKEM1024-P384, with its randomness passed in so that the test vectors can replay
 * it. The private key is a 32-byte seed. `encapsulate` throws for bytes that are no public key.
 */
export interface MlKem1024P384 {
  publicKey(seed: Uint8Array): Uint8Array;
  encapsulate(publicKey: Uint8Array, randomness: Uint8Array): { enc: Uint8Array; ss: Uint8Array };
  decapsulate(enc: Uint8Array, seed: Uint8Array): Uint8Array;
}

/** A P-256 key pair whose private half can only derive bits. */
export interface EphemeralKeyPair {
  privateKey: CryptoKey;
  publicKey: Uint8Array;
}

/** HMAC. An empty key equals HashLen zero bytes, which is HKDF's default salt. */
async function hmac(kdf: LabeledKdf, key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const imported = await crypto.subtle.importKey(
    "raw",
    asBytes(key.length > 0 ? key : new Uint8Array(kdf.hashLength)),
    { name: "HMAC", hash: kdf.hash },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, asBytes(data)));
}

async function labeledExtract(
  kdf: LabeledKdf,
  salt: Uint8Array,
  label: string,
  ikm: Uint8Array,
): Promise<Uint8Array> {
  return hmac(kdf, salt, concatBytes(VERSION, kdf.suiteId, encodeUtf8(label), ikm));
}

async function labeledExpand(
  kdf: LabeledKdf,
  prk: Uint8Array,
  label: string,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const labeledInfo = concatBytes(i2osp(length, 2), VERSION, kdf.suiteId, encodeUtf8(label), info);
  const out = new Uint8Array(length);
  let block: Uint8Array = EMPTY;
  for (let counter = 1, filled = 0; filled < length; counter++) {
    block = await hmac(kdf, prk, concatBytes(block, labeledInfo, new Uint8Array([counter])));
    out.set(block.subarray(0, length - filled), filled);
    filled += block.length;
  }
  return out;
}

/**
 * Rejects anything but an uncompressed P-256 point before Web Crypto sees it. Web Crypto
 * then rejects a point that is not on the curve.
 */
export function assertUncompressedPoint(point: Uint8Array): void {
  if (point.length !== HPKE_PUBLIC_KEY_LENGTH || point[0] !== 0x04) {
    throw new Error("Public key must be an uncompressed P-256 point");
  }
}

/** Imports a serialized P-256 public key. */
export async function importPublicKey(point: Uint8Array): Promise<CryptoKey> {
  assertUncompressedPoint(point);
  return crypto.subtle.importKey("raw", asBytes(point), P256, false, []);
}

/** A fresh ephemeral key pair. Its private key cannot be exported. */
export async function generateEphemeralKeyPair(): Promise<EphemeralKeyPair> {
  const pair = (await crypto.subtle.generateKey(P256, false, ["deriveBits"])) as CryptoKeyPair;
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { privateKey: pair.privateKey, publicKey };
}

async function dh(privateKey: CryptoKey, point: Uint8Array): Promise<Uint8Array> {
  const publicKey = await importPublicKey(point);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: publicKey }, privateKey, 256),
  );
}

// Intermediate secrets are cleared after use. JavaScript cannot promise that no copy remains,
// so this is best effort.
async function extractAndExpand(dhOutput: Uint8Array, kemContext: Uint8Array): Promise<Uint8Array> {
  const eaePrk = await labeledExtract(P256_KEM_KDF, EMPTY, "eae_prk", dhOutput);
  try {
    return await labeledExpand(P256_KEM_KDF, eaePrk, "shared_secret", kemContext, N_SECRET);
  } finally {
    eaePrk.fill(0);
    dhOutput.fill(0);
  }
}

/** Encap(pkR) of RFC 9180 section 4.1, with the ephemeral key passed in. Exported for tests. */
export async function encap(
  recipientPublicKey: Uint8Array,
  ephemeral: EphemeralKeyPair,
): Promise<{ sharedSecret: Uint8Array; enc: Uint8Array }> {
  assertUncompressedPoint(recipientPublicKey);
  const dhOutput = await dh(ephemeral.privateKey, recipientPublicKey);
  const enc = ephemeral.publicKey;
  return {
    sharedSecret: await extractAndExpand(dhOutput, concatBytes(enc, recipientPublicKey)),
    enc,
  };
}

/** Decap(enc, skR) of RFC 9180 section 4.1. pkR is the serialized public key of skR. */
export async function decap(
  enc: Uint8Array,
  recipientPrivateKey: CryptoKey,
  recipientPublicKey: Uint8Array,
): Promise<Uint8Array> {
  assertUncompressedPoint(recipientPublicKey);
  const dhOutput = await dh(recipientPrivateKey, enc);
  return extractAndExpand(dhOutput, concatBytes(enc, recipientPublicKey));
}

/** KeySchedule of RFC 9180 section 5.1 in base mode. Exported for tests. */
export async function keySchedule(
  kdf: LabeledKdf,
  sharedSecret: Uint8Array,
  info: Uint8Array,
): Promise<{ context: Uint8Array; secret: Uint8Array; key: Uint8Array; baseNonce: Uint8Array }> {
  const pskIdHash = await labeledExtract(kdf, EMPTY, "psk_id_hash", EMPTY);
  const infoHash = await labeledExtract(kdf, EMPTY, "info_hash", info);
  const context = concatBytes(new Uint8Array([MODE_BASE]), pskIdHash, infoHash);
  const secret = await labeledExtract(kdf, sharedSecret, "secret", EMPTY);
  const key = await labeledExpand(kdf, secret, "key", context, N_K);
  const baseNonce = await labeledExpand(kdf, secret, "base_nonce", context, N_N);
  return { context, secret, key, baseNonce };
}

async function aesKey(key: Uint8Array, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", asBytes(key), "AES-GCM", false, [usage]);
}

/** The second half of a seal or an open: the key schedule, then AES-GCM. Clears the secret. */
async function aead(
  mode: "encrypt" | "decrypt",
  kdf: LabeledKdf,
  sharedSecret: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  const { key, baseNonce, secret } = await keySchedule(kdf, sharedSecret, info);
  sharedSecret.fill(0);
  secret.fill(0);
  const cryptoKey = await aesKey(key, mode);
  key.fill(0);
  const params = {
    name: "AES-GCM",
    iv: asBytes(baseNonce),
    additionalData: asBytes(aad),
    tagLength: 128,
  };
  return new Uint8Array(
    mode === "encrypt"
      ? await crypto.subtle.encrypt(params, cryptoKey, asBytes(data))
      : await crypto.subtle.decrypt(params, cryptoKey, asBytes(data)),
  );
}

/**
 * Seals one message to a P-256 public key. Returns enc, the ephemeral public key, and the
 * ciphertext with its tag. `ephemeral` exists for the test vectors only.
 */
export async function sealBase(
  recipientPublicKey: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
  ephemeral?: EphemeralKeyPair,
): Promise<{ enc: Uint8Array; ciphertext: Uint8Array }> {
  const { sharedSecret, enc } = await encap(
    recipientPublicKey,
    ephemeral ?? (await generateEphemeralKeyPair()),
  );
  const ciphertext = await aead("encrypt", P256_SCHEDULE, sharedSecret, info, aad, plaintext);
  return { enc, ciphertext };
}

/** Opens a message sealed with sealBase. Throws when anything was changed. */
export async function openBase(
  enc: Uint8Array,
  recipientPrivateKey: CryptoKey,
  recipientPublicKey: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  ciphertext: Uint8Array,
): Promise<Uint8Array> {
  const sharedSecret = await decap(enc, recipientPrivateKey, recipientPublicKey);
  return aead("decrypt", P256_SCHEDULE, sharedSecret, info, aad, ciphertext);
}

/** Seals one message to a hybrid public key. `randomness` exists for the test vectors only. */
export async function sealHybrid(
  kem: MlKem1024P384,
  recipientPublicKey: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
  randomness: Uint8Array = randomBytes(HYBRID_RANDOMNESS_LENGTH),
): Promise<{ enc: Uint8Array; ciphertext: Uint8Array }> {
  const { enc, ss } = kem.encapsulate(recipientPublicKey, randomness);
  return { enc, ciphertext: await aead("encrypt", HYBRID_SCHEDULE, ss, info, aad, plaintext) };
}

/** Opens a message sealed with sealHybrid. Throws when anything was changed. */
export async function openHybrid(
  kem: MlKem1024P384,
  enc: Uint8Array,
  seed: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  ciphertext: Uint8Array,
): Promise<Uint8Array> {
  const ss = kem.decapsulate(enc, seed);
  return aead("decrypt", HYBRID_SCHEDULE, ss, info, aad, ciphertext);
}
