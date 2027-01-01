/**
 * File requests: a requester asks for files or a note, senders drop them in, only the requester
 * reads them.
 *
 * The requester's browser makes a key pair and two secrets:
 *
 *   inboxSecret -> HKDF -> inboxKey (seals the private key), inboxAuthToken, inboxOwnerToken
 *   linkSecret  -> HKDF -> uploadToken (lets a sender upload), briefKey (the request's brief),
 *                          sealKey (the public key on the server, hybrid suite only)
 *
 * The private key is sealed with inboxKey and stored on the server, the "vault". linkSecret
 * travels only in the fragment of the upload link, inboxSecret only in the fragment of the
 * inbox link. The server never holds a key that opens anything, and it never learns the public
 * key: base-mode HPKE does not authenticate senders, so whoever knows the public key can put an
 * upload into the inbox.
 *
 * There are two suites (request-suites.ts), and the first byte of the upload link says which:
 *
 *   0x01  P-256. The public key has 65 bytes and travels in the upload link.
 *   0x02  MLKEM1024-P384, which a quantum computer does not open. The public key has 1665
 *         bytes, too many for a link, so the link carries its SHA-256 hash and the server keeps
 *         the key, encrypted with sealKey. A sender compares the key with the whole hash before
 *         using it, in openRecipient(), so the server cannot put in a key of its own.
 *
 * Both secrets are 32 uniform bytes, so the derivation needs no salt. That keeps every link
 * self-contained: a sender and the requester derive their token from the fragment alone, and
 * no endpoint has to hand out a salt before the token is checked. The keys of the upload link
 * also take the public key, or its hash, so a link rewritten with another key is rejected.
 *
 * Every request carries a brief: what the requester asks for, an optional title, and an
 * optional note template for the sender to fill in. It is versioned JSON, padded so its
 * length tells little, and encrypted with the brief key, so a sender reads it from the link
 * and the server never does. A server that drops it shows the sender a broken request
 * rather than a quiet one without a brief.
 *
 * A sender uploads a file the usual way, with a fresh file secret, and wraps that secret to
 * the public key with HPKE (hpke.ts). The wrap is bound to the request and the upload, so the
 * server cannot move it to another one. Only the requester's private key unwraps it.
 *
 * Wire formats:
 *
 *   inbox fragment   base64url(version 1 B || secret 32 B || passwordSalt 16 B, if protected)
 *   vault            AES-256-GCM(inboxKey, nonce 12 B, aad "skysend-inbox-privkey-v1"
 *                    || SHA-256(brief nonce || brief ciphertext))
 *
 *   suite 0x01
 *   upload fragment  base64url(0x01 || publicKey 65 B || linkSecret 32 B)
 *   vault plaintext  0x01 || publicKey 65 B || linkSecret 32 B || private scalar d 32 B
 *   wrap             HPKE base, info "skysend-request-v1" || requestId 16 B, aad uploadId 16 B,
 *                    plaintext the 32-byte file secret, stored as enc 65 B and ciphertext 48 B
 *
 *   suite 0x02
 *   key hash         SHA-256("skysend-request-key-v2" || 0x02 || publicKey 1665 B)
 *   upload fragment  base64url(0x02 || key hash 32 B || linkSecret 32 B)
 *   vault plaintext  0x02 || key hash 32 B || linkSecret 32 B || KEM seed 32 B
 *   sealed key       AES-256-GCM(sealKey, nonce 12 B, aad "skysend-request-key-v2", publicKey)
 *   wrap             HPKE base, info "skysend-request-v2" || requestId 16 B, aad uploadId 16 B,
 *                    plaintext the 32-byte file secret, stored as enc 1665 B and ciphertext 48 B
 *
 *   brief plaintext  UTF-8 {"v":1,"title":string|null,"asks":["files"|"note",...],
 *                    "template":object|null}, padded with spaces to a multiple of 1 KiB,
 *                    at most 8 KiB
 *   brief            AES-256-GCM(briefKey, nonce 12 B, aad "skysend-request-brief-v1")
 */

import { importHkdfKey, SECRET_LENGTH } from "./keychain.js";
import {
  applyPasswordProtection,
  deriveKeyFromPasswordArgon2,
  PASSWORD_SALT_LENGTH,
  type Argon2idHashFn,
} from "./password.js";
import {
  assertUncompressedPoint,
  HPKE_PUBLIC_KEY_LENGTH,
  HYBRID_ENC_LENGTH,
  HYBRID_PUBLIC_KEY_LENGTH,
  HYBRID_SEED_LENGTH,
  importPublicKey,
  openBase,
  openHybrid,
  P256,
  sealBase,
  sealHybrid,
  type MlKem1024P384,
} from "./hpke.js";
import {
  NEW_REQUEST_SUITE,
  readableSuite,
  REQUEST_SUITE_HYBRID,
  REQUEST_SUITE_P256,
  RequestSuiteError,
  type RequestSuite,
} from "./request-suites.js";
import {
  asBytes,
  concatBytes,
  constantTimeEqual,
  decodeUtf8,
  encodeUtf8,
  fromBase64url,
  randomBytes,
  toBase64url,
} from "./util.js";

/** Length of inboxSecret and linkSecret. */
export const REQUEST_SECRET_LENGTH = 32;

/** Length of the nonces of the vault, the brief and the sealed public key. */
export const REQUEST_NONCE_LENGTH = 12;

/** Length of inboxAuthToken, inboxOwnerToken and uploadToken. */
export const REQUEST_TOKEN_LENGTH = 32;

/** Length of the key hash in an upload link of the hybrid suite. */
const KEY_HASH_LENGTH = 32;

/** What names the key in an upload link: the P-256 public key itself, or the hash of the hybrid one. */
const KEY_REFERENCE_LENGTH: Record<RequestSuite, number> = {
  [REQUEST_SUITE_P256]: HPKE_PUBLIC_KEY_LENGTH,
  [REQUEST_SUITE_HYBRID]: KEY_HASH_LENGTH,
};

/** Length of the private key in the vault: the P-256 scalar, or the seed of the hybrid KEM. */
const SCALAR_LENGTH = 32;
const PRIVATE_KEY_LENGTH: Record<RequestSuite, number> = {
  [REQUEST_SUITE_P256]: SCALAR_LENGTH,
  [REQUEST_SUITE_HYBRID]: HYBRID_SEED_LENGTH,
};

const fragmentLength = (suite: RequestSuite) =>
  1 + KEY_REFERENCE_LENGTH[suite] + REQUEST_SECRET_LENGTH;
const vaultLength = (suite: RequestSuite) => fragmentLength(suite) + PRIVATE_KEY_LENGTH[suite] + 16;

/** Length of the sealed vault. */
export const REQUEST_VAULT_LENGTH: Record<RequestSuite, number> = {
  [REQUEST_SUITE_P256]: vaultLength(REQUEST_SUITE_P256),
  [REQUEST_SUITE_HYBRID]: vaultLength(REQUEST_SUITE_HYBRID),
};

/** Length of the sealed public key the server keeps for a request of the hybrid suite. */
export const REQUEST_SEALED_KEY_LENGTH = HYBRID_PUBLIC_KEY_LENGTH + 16;

/** The longest title in UTF-8 bytes. */
export const REQUEST_TITLE_MAX_BYTES = 256;

/** A brief is padded to a multiple of this many bytes. */
export const REQUEST_BRIEF_BLOCK = 1024;
/** The longest brief in bytes, padding included, and the longest brief ciphertext. */
export const REQUEST_BRIEF_MAX_BYTES = 8 * REQUEST_BRIEF_BLOCK;
export const REQUEST_BRIEF_MAX_CIPHERTEXT_LENGTH = REQUEST_BRIEF_MAX_BYTES + 16;
/** The shortest brief ciphertext: one padded block and the tag. */
export const REQUEST_BRIEF_MIN_CIPHERTEXT_LENGTH = REQUEST_BRIEF_BLOCK + 16;

/**
 * The version of the brief this package writes. It only goes up for a change a reader of
 * this version has to refuse. Fields and asks added later are fine without it: a reader
 * leaves out the fields it does not know, and the asks too, as long as one it knows is left.
 */
const BRIEF_VERSION = 1;

/** Length of the enc and the ciphertext of a wrapped file secret. */
export const WRAP_ENC_LENGTH: Record<RequestSuite, number> = {
  [REQUEST_SUITE_P256]: HPKE_PUBLIC_KEY_LENGTH,
  [REQUEST_SUITE_HYBRID]: HYBRID_ENC_LENGTH,
};
export const WRAP_CIPHERTEXT_LENGTH = SECRET_LENGTH + 16;

const INBOX_FRAGMENT_VERSION = 0x01;
const NO_SALT = new Uint8Array(0);

/**
 * The Argon2id parameters of an inbox password. The inbox fragment stores none of them, its
 * version byte stands for these, so they are frozen here apart from the ones of an upload
 * password: changing them would leave every password protected inbox unopenable. Other
 * parameters need a new fragment version.
 */
export const INBOX_PASSWORD_ARGON2 = { memory: 65_536, iterations: 3, parallelism: 1 } as const;

// HKDF info strings and AAD labels. Part of the wire format, distinct from keychain.ts.
const INFO_INBOX_KEY = "skysend-inbox-key";
const INFO_INBOX_AUTH = "skysend-inbox-auth";
const INFO_INBOX_OWNER = "skysend-inbox-owner-token";
const INFO_UPLOAD_TOKEN = "skysend-request-upload-token";
const INFO_BRIEF_KEY = "skysend-request-brief";
const INFO_SEAL_KEY = "skysend-request-public-key";
const HPKE_INFO: Record<RequestSuite, string> = {
  [REQUEST_SUITE_P256]: "skysend-request-v1",
  [REQUEST_SUITE_HYBRID]: "skysend-request-v2",
};
/** Opens the key hash and is the AAD of the sealed public key. */
const KEY_LABEL = "skysend-request-key-v2";
const VAULT_AAD = "skysend-inbox-privkey-v1";
const BRIEF_AAD = "skysend-request-brief-v1";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Keys derived from inboxSecret. inboxKey cannot be exported. Both tokens come from the same
 * secret, so the inbox link can read and delete. Two tokens keep the two apart on the server.
 */
export interface InboxKeys {
  inboxKey: CryptoKey;
  inboxAuthToken: Uint8Array;
  inboxOwnerToken: Uint8Array;
}

/** Loads the hybrid KEM. Called only for a request of the hybrid suite, so a client can load it late. */
export type LoadRequestKem = () => Promise<MlKem1024P384> | MlKem1024P384;

/** What an upload link holds: the public key, or for the hybrid suite its hash, and the secret. */
export type RequestLink =
  | { suite: typeof REQUEST_SUITE_P256; publicKey: Uint8Array; linkSecret: Uint8Array }
  | { suite: typeof REQUEST_SUITE_HYBRID; keyHash: Uint8Array; linkSecret: Uint8Array };

/**
 * Keys derived from an upload link. Neither CryptoKey can be exported. sealKey opens the public
 * key the server keeps, which only the hybrid suite has.
 */
export interface LinkKeys {
  uploadToken: Uint8Array;
  briefKey: CryptoKey;
  sealKey: CryptoKey;
}

/** The public key of a hybrid request as the server keeps it, encrypted with sealKey. */
export interface SealedRequestKey {
  ciphertext: Uint8Array;
  nonce: Uint8Array;
}

/**
 * A public key that was checked against its upload link, ready to wrap file secrets to. Plain
 * data, so the web app can hand it to its upload worker.
 */
export interface RequestRecipient {
  suite: RequestSuite;
  publicKey: Uint8Array;
}

/** What a requester asks senders for. */
export type RequestAsk = "files" | "note";
const ASKS: readonly RequestAsk[] = ["files", "note"];

/**
 * The brief of a request, what a sender sees before sending. The template is a note
 * template as @skysend/note-format writes it. This package only checks that it is an object,
 * the reader validates the rest.
 */
export interface RequestBrief {
  title: string | null;
  /** At least one, each at most once. */
  asks: RequestAsk[];
  template: Record<string, unknown> | null;
}

/** An encrypted brief. */
export interface EncryptedRequestBrief {
  ciphertext: Uint8Array;
  nonce: Uint8Array;
}

/** What only the requester's browser holds. Never send any of it to the server. */
export interface FileRequestSecrets {
  inboxSecret: Uint8Array;
  link: RequestLink;
}

/** What the server stores for a request. */
export interface FileRequestPayload {
  suite: RequestSuite;
  vault: Uint8Array;
  vaultNonce: Uint8Array;
  inboxAuthToken: Uint8Array;
  inboxOwnerToken: Uint8Array;
  uploadToken: Uint8Array;
  brief: EncryptedRequestBrief;
  /** The public key of the hybrid suite. Null for P-256, where the link holds it. */
  sealedKey: SealedRequestKey | null;
}

/** A new request: the secrets for the links, kept apart from what goes to the server. */
export interface NewFileRequest {
  local: FileRequestSecrets;
  server: FileRequestPayload;
}

/**
 * The opened vault, with the upload link it belongs to. A P-256 private key can only derive
 * bits. The seed of the hybrid KEM stays raw bytes, since Web Crypto has no key type for it.
 */
export type RequestKey =
  | {
      suite: typeof REQUEST_SUITE_P256;
      link: RequestLink;
      publicKey: Uint8Array;
      privateKey: CryptoKey;
    }
  | {
      suite: typeof REQUEST_SUITE_HYBRID;
      link: RequestLink;
      seed: Uint8Array;
      kem: MlKem1024P384;
    };

/** A file secret wrapped to the request's public key. */
export interface WrappedFileSecret {
  enc: Uint8Array;
  ciphertext: Uint8Array;
}

/** The 16 bytes of a UUID, which the wrap binds as request and upload ID. */
function uuidBytes(id: string): Uint8Array {
  if (!UUID.test(id)) throw new Error("ID must be a UUID");
  const hex = id.replace(/-/g, "");
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function checkLength(bytes: Uint8Array, length: number, name: string): void {
  if (bytes.length !== length) throw new Error(`${name} must be exactly ${length} bytes`);
}

/** Decodes base64url and refuses every spelling but the canonical one. */
function strictBase64url(text: string, error: string): Uint8Array {
  let bytes: Uint8Array;
  try {
    bytes = fromBase64url(text);
  } catch {
    throw new Error(error);
  }
  if (toBase64url(bytes) !== text) throw new Error(error);
  return bytes;
}

function hkdf(info: Uint8Array): HkdfParams {
  return { name: "HKDF", hash: "SHA-256", salt: asBytes(NO_SALT), info: asBytes(info) };
}

async function deriveToken(base: CryptoKey, info: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.deriveBits(hkdf(info), base, REQUEST_TOKEN_LENGTH * 8));
}

async function deriveAesKey(base: CryptoKey, info: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(hkdf(info), base, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

async function aesGcm(
  mode: "encrypt" | "decrypt",
  key: CryptoKey,
  nonce: Uint8Array,
  aad: string | Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  const params = {
    name: "AES-GCM",
    iv: asBytes(nonce),
    additionalData: asBytes(typeof aad === "string" ? encodeUtf8(aad) : aad),
    tagLength: 128,
  };
  const out =
    mode === "encrypt"
      ? await crypto.subtle.encrypt(params, key, asBytes(data))
      : await crypto.subtle.decrypt(params, key, asBytes(data));
  return new Uint8Array(out);
}

/**
 * The AAD of the vault. It binds the brief the server stores, so a server that swaps or
 * drops the brief breaks the vault instead of showing the requester a brief they never wrote.
 */
async function vaultAad(brief: EncryptedRequestBrief): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    asBytes(concatBytes(brief.nonce, brief.ciphertext)),
  );
  return concatBytes(encodeUtf8(VAULT_AAD), new Uint8Array(digest));
}

/** The keys of the inbox link: the vault key and the tokens the server checks. */
export async function deriveInboxKeys(inboxSecret: Uint8Array): Promise<InboxKeys> {
  checkLength(inboxSecret, REQUEST_SECRET_LENGTH, "Inbox secret");
  const base = await importHkdfKey(inboxSecret);
  const [inboxKey, inboxAuthToken, inboxOwnerToken] = await Promise.all([
    deriveAesKey(base, encodeUtf8(INFO_INBOX_KEY)),
    deriveToken(base, encodeUtf8(INFO_INBOX_AUTH)),
    deriveToken(base, encodeUtf8(INFO_INBOX_OWNER)),
  ]);
  return { inboxKey, inboxAuthToken, inboxOwnerToken };
}

/** Builds a link from its parts and checks them, so a broken one fails before it is used. */
function makeLink(
  suite: RequestSuite,
  keyReference: Uint8Array,
  linkSecret: Uint8Array,
): RequestLink {
  const link: RequestLink =
    suite === REQUEST_SUITE_P256
      ? { suite, publicKey: keyReference, linkSecret }
      : { suite, keyHash: keyReference, linkSecret };
  checkLink(link);
  return link;
}

function checkLink(link: RequestLink): void {
  checkLength(link.linkSecret, REQUEST_SECRET_LENGTH, "Link secret");
  if (link.suite === REQUEST_SUITE_P256) assertUncompressedPoint(link.publicKey);
  else checkLength(link.keyHash, KEY_HASH_LENGTH, "Key hash");
}

/** What names the key in the link, and what its derived keys bind. */
function keyReference(link: RequestLink): Uint8Array {
  return link.suite === REQUEST_SUITE_P256 ? link.publicKey : link.keyHash;
}

/**
 * The keys of the upload link: the token that lets a sender upload, the brief key and the key
 * of the sealed public key. All bind the public key or its hash, so a link with a swapped key
 * yields a token the server rejects.
 */
export async function deriveLinkKeys(link: RequestLink): Promise<LinkKeys> {
  checkLink(link);
  const reference = keyReference(link);
  const base = await importHkdfKey(link.linkSecret);
  const info = (label: string) => concatBytes(encodeUtf8(label), reference);
  const [uploadToken, briefKey, sealKey] = await Promise.all([
    deriveToken(base, info(INFO_UPLOAD_TOKEN)),
    deriveAesKey(base, info(INFO_BRIEF_KEY)),
    deriveAesKey(base, info(INFO_SEAL_KEY)),
  ]);
  return { uploadToken, briefKey, sealKey };
}

/** The hash of a hybrid public key that stands for it in the upload link. */
async function hashPublicKey(publicKey: Uint8Array): Promise<Uint8Array> {
  const data = concatBytes(
    encodeUtf8(KEY_LABEL),
    new Uint8Array([REQUEST_SUITE_HYBRID]),
    publicKey,
  );
  return new Uint8Array(await crypto.subtle.digest("SHA-256", asBytes(data)));
}

/**
 * The public key to send to. For P-256 it is the one in the link. For the hybrid suite it comes
 * from the server, and this is the one place that hands it out: only after it opened with the
 * key of the link and its whole hash matched the one in the link. Everyone with the link holds
 * sealKey, so the hash is what stops a server that works with one of them from putting in its
 * own key. Throws if the key is missing or anything does not match, and then nothing may be sent.
 */
export async function openRecipient(
  link: RequestLink,
  sealKey: CryptoKey,
  sealed: SealedRequestKey | null,
): Promise<RequestRecipient> {
  if (link.suite === REQUEST_SUITE_P256) return { suite: link.suite, publicKey: link.publicKey };
  if (!sealed) throw new Error("The request has no public key");
  checkLength(sealed.nonce, REQUEST_NONCE_LENGTH, "Key nonce");
  checkLength(sealed.ciphertext, REQUEST_SEALED_KEY_LENGTH, "Sealed key");
  const publicKey = await aesGcm("decrypt", sealKey, sealed.nonce, KEY_LABEL, sealed.ciphertext);
  if (!constantTimeEqual(await hashPublicKey(publicKey), link.keyHash)) {
    throw new Error("The public key does not belong to this link");
  }
  return { suite: link.suite, publicKey };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Checks a brief and brings it into one form: an empty title becomes null, the asks keep the
 * order of ASKS, and a template without a note to fill in is left out. Throws for anything a
 * reader of this version would not understand.
 */
function checkBrief(brief: RequestBrief): RequestBrief {
  const title = brief.title === "" ? null : brief.title;
  if (title !== null && typeof title !== "string") throw new Error("Brief title must be text");
  if (title !== null && encodeUtf8(title).length > REQUEST_TITLE_MAX_BYTES) {
    throw new Error(`Title must be at most ${REQUEST_TITLE_MAX_BYTES} bytes`);
  }
  if (!Array.isArray(brief.asks) || brief.asks.length === 0) {
    throw new Error("A brief asks for at least one thing");
  }
  if (
    brief.asks.some((ask) => !ASKS.includes(ask)) ||
    new Set(brief.asks).size !== brief.asks.length
  ) {
    throw new Error("A brief asks for files or a note, each once");
  }
  if (brief.template !== null && !isRecord(brief.template)) {
    throw new Error("Brief template must be an object");
  }
  const asks = ASKS.filter((ask) => brief.asks.includes(ask));
  return { title, asks, template: asks.includes("note") ? brief.template : null };
}

/** Whether a brief ciphertext has a length a writer of this version produces. */
function checkBriefLength(brief: EncryptedRequestBrief): void {
  checkLength(brief.nonce, REQUEST_NONCE_LENGTH, "Brief nonce");
  const length = brief.ciphertext.length;
  if (
    length < REQUEST_BRIEF_MIN_CIPHERTEXT_LENGTH ||
    length > REQUEST_BRIEF_MAX_CIPHERTEXT_LENGTH ||
    (length - 16) % REQUEST_BRIEF_BLOCK !== 0
  ) {
    throw new Error("Brief has the wrong length");
  }
}

/** The brief as bytes: versioned JSON, padded with spaces to a multiple of a block. */
function encodeBrief(brief: RequestBrief): Uint8Array {
  const { title, asks, template } = checkBrief(brief);
  const json = encodeUtf8(JSON.stringify({ v: BRIEF_VERSION, title, asks, template }));
  const padded = Math.max(1, Math.ceil(json.length / REQUEST_BRIEF_BLOCK)) * REQUEST_BRIEF_BLOCK;
  if (padded > REQUEST_BRIEF_MAX_BYTES) {
    throw new Error(`A brief must be at most ${REQUEST_BRIEF_MAX_BYTES} bytes`);
  }
  const bytes = new Uint8Array(padded).fill(0x20);
  bytes.set(json);
  return bytes;
}

/** Reads a decrypted brief. Throws for anything but a brief this version can read. */
function decodeBrief(bytes: Uint8Array): RequestBrief {
  let data: unknown;
  try {
    data = JSON.parse(decodeUtf8(bytes));
  } catch {
    throw new Error("Not a valid request brief");
  }
  if (!isRecord(data) || data.v !== BRIEF_VERSION) throw new Error("Unsupported request brief");
  const title = data.title ?? null;
  if (title !== null && typeof title !== "string") throw new Error("Not a valid request brief");
  if (!Array.isArray(data.asks)) throw new Error("Not a valid request brief");
  // An ask from a later version is left out, see BRIEF_VERSION.
  const asks = data.asks.filter((ask): ask is RequestAsk => ASKS.includes(ask as RequestAsk));
  const template = data.template ?? null;
  try {
    return checkBrief({ title, asks, template: template as Record<string, unknown> | null });
  } catch {
    throw new Error("Not a valid request brief");
  }
}

/** Encrypts the brief of a request. The server stores it without being able to read it. */
export async function encryptRequestBrief(
  brief: RequestBrief,
  briefKey: CryptoKey,
): Promise<EncryptedRequestBrief> {
  const plaintext = encodeBrief(brief);
  const nonce = randomBytes(REQUEST_NONCE_LENGTH);
  return { ciphertext: await aesGcm("encrypt", briefKey, nonce, BRIEF_AAD, plaintext), nonce };
}

/** Decrypts and reads the brief of a request. Throws if it was changed or the key is wrong. */
export async function decryptRequestBrief(
  brief: EncryptedRequestBrief,
  briefKey: CryptoKey,
): Promise<RequestBrief> {
  checkBriefLength(brief);
  return decodeBrief(await aesGcm("decrypt", briefKey, brief.nonce, BRIEF_AAD, brief.ciphertext));
}

/** A new key pair: what the link and the vault hold of it, and the public key of the hybrid suite. */
interface NewKeyPair {
  keyReference: Uint8Array;
  privateKey: Uint8Array;
  /** What the server has to keep, since the link only names it. */
  storedPublicKey: Uint8Array | null;
}

async function generateP256Pair(): Promise<NewKeyPair> {
  const pair = (await crypto.subtle.generateKey(P256, true, ["deriveBits"])) as CryptoKeyPair;
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  // An exported EC private key always carries d, its length is checked right below.
  const scalar = fromBase64url(jwk.d!);
  checkLength(scalar, SCALAR_LENGTH, "Private key");
  return { keyReference: publicKey, privateKey: scalar, storedPublicKey: null };
}

async function generateHybridPair(kem: MlKem1024P384): Promise<NewKeyPair> {
  const seed = randomBytes(HYBRID_SEED_LENGTH);
  const publicKey = kem.publicKey(seed);
  checkLength(publicKey, HYBRID_PUBLIC_KEY_LENGTH, "Public key");
  return {
    keyReference: await hashPublicKey(publicKey),
    privateKey: seed,
    storedPublicKey: publicKey,
  };
}

/**
 * Creates a request: key pair, both secrets, the sealed vault, the tokens and the brief. A
 * brief left out asks for files, with no title and no template. `suite` is only passed to make
 * requests of an older client in tests, everything else takes the default.
 *
 * The private key is the one key in this package that is generated extractable, because it
 * has to be sealed into the vault once. Only its scalar or seed leaves this function, inside
 * the vault.
 */
export async function createFileRequest(
  brief: Partial<RequestBrief>,
  loadKem: LoadRequestKem,
  suite: RequestSuite = NEW_REQUEST_SUITE,
): Promise<NewFileRequest> {
  const checked = checkBrief({
    title: brief.title ?? null,
    asks: brief.asks ?? ["files"],
    template: brief.template ?? null,
  });
  const pair =
    suite === REQUEST_SUITE_P256
      ? await generateP256Pair()
      : await generateHybridPair(await loadKem());
  const inboxSecret = randomBytes(REQUEST_SECRET_LENGTH);
  const link = makeLink(suite, pair.keyReference, randomBytes(REQUEST_SECRET_LENGTH));

  const [inbox, keys] = await Promise.all([deriveInboxKeys(inboxSecret), deriveLinkKeys(link)]);
  const encryptedBrief = await encryptRequestBrief(checked, keys.briefKey);
  const plaintext = concatBytes(linkBytes(link), pair.privateKey);
  pair.privateKey.fill(0);
  const vaultNonce = randomBytes(REQUEST_NONCE_LENGTH);
  const vault = await aesGcm(
    "encrypt",
    inbox.inboxKey,
    vaultNonce,
    await vaultAad(encryptedBrief),
    plaintext,
  );
  plaintext.fill(0);

  let sealedKey: SealedRequestKey | null = null;
  if (pair.storedPublicKey) {
    const nonce = randomBytes(REQUEST_NONCE_LENGTH);
    sealedKey = {
      ciphertext: await aesGcm("encrypt", keys.sealKey, nonce, KEY_LABEL, pair.storedPublicKey),
      nonce,
    };
  }

  return {
    local: { inboxSecret, link },
    server: {
      suite,
      vault,
      vaultNonce,
      inboxAuthToken: inbox.inboxAuthToken,
      inboxOwnerToken: inbox.inboxOwnerToken,
      uploadToken: keys.uploadToken,
      brief: encryptedBrief,
      sealedKey,
    },
  };
}

/**
 * Opens the vault with the key of the inbox link and the brief as the server stores it.
 * Throws if either was changed or the key is wrong, and a RequestSuiteError for a request of a
 * suite this version does not open. The suite comes from inside the vault, never from the server.
 */
export async function openRequestKey(
  vault: Uint8Array,
  vaultNonce: Uint8Array,
  inboxKey: CryptoKey,
  brief: EncryptedRequestBrief,
  loadKem: LoadRequestKem,
): Promise<RequestKey> {
  checkLength(vaultNonce, REQUEST_NONCE_LENGTH, "Vault nonce");
  // The AAD hashes nonce and ciphertext together, so their split has to be the one written.
  checkBriefLength(brief);
  const plaintext = await aesGcm("decrypt", inboxKey, vaultNonce, await vaultAad(brief), vault);
  try {
    const suite = readableSuite(plaintext[0]);
    checkLength(vault, REQUEST_VAULT_LENGTH[suite], "Vault");
    const link = readLink(suite, plaintext);
    const privateKey = plaintext.subarray(fragmentLength(suite));
    if (link.suite === REQUEST_SUITE_HYBRID) {
      const kem = await loadKem();
      const seed = privateKey.slice();
      // The link has to name this key, or senders would wrap to a key the seed does not open.
      if (!constantTimeEqual(await hashPublicKey(kem.publicKey(seed)), link.keyHash)) {
        throw new Error("The vault holds another key than its link");
      }
      return { suite: link.suite, link, seed, kem };
    }
    const { publicKey } = link;
    const jwk: JsonWebKey = {
      kty: "EC",
      crv: "P-256",
      d: toBase64url(privateKey),
      x: toBase64url(publicKey.subarray(1, 33)),
      y: toBase64url(publicKey.subarray(33, 65)),
    };
    return {
      suite: link.suite,
      link,
      publicKey,
      privateKey: await crypto.subtle.importKey("jwk", jwk, P256, false, ["deriveBits"]),
    };
  } finally {
    plaintext.fill(0);
  }
}

function wrapInfo(suite: RequestSuite, requestId: string): Uint8Array {
  return concatBytes(encodeUtf8(HPKE_INFO[suite]), uuidBytes(requestId));
}

/** Wraps a file secret to the public key of a request, bound to this request and upload. */
export async function wrapFileSecret(
  recipient: RequestRecipient,
  requestId: string,
  uploadId: string,
  fileSecret: Uint8Array,
  loadKem: LoadRequestKem,
): Promise<WrappedFileSecret> {
  checkLength(fileSecret, SECRET_LENGTH, "File secret");
  const info = wrapInfo(recipient.suite, requestId);
  const aad = uuidBytes(uploadId);
  return recipient.suite === REQUEST_SUITE_P256
    ? sealBase(recipient.publicKey, info, aad, fileSecret)
    : sealHybrid(await loadKem(), recipient.publicKey, info, aad, fileSecret);
}

/** Unwraps a file secret. Throws if the wrap belongs to another request or upload, or was changed. */
export async function unwrapFileSecret(
  key: RequestKey,
  requestId: string,
  uploadId: string,
  wrapped: WrappedFileSecret,
): Promise<Uint8Array> {
  const { enc, ciphertext } = wrapped;
  checkLength(enc, WRAP_ENC_LENGTH[key.suite], "Wrapped key enc");
  checkLength(ciphertext, WRAP_CIPHERTEXT_LENGTH, "Wrapped key ciphertext");
  const info = wrapInfo(key.suite, requestId);
  const aad = uuidBytes(uploadId);
  return key.suite === REQUEST_SUITE_P256
    ? openBase(enc, key.privateKey, key.publicKey, info, aad, ciphertext)
    : openHybrid(key.kem, enc, key.seed, info, aad, ciphertext);
}

/** The bytes of an upload link, which also open the vault: suite, key or key hash, link secret. */
function linkBytes(link: RequestLink): Uint8Array {
  return concatBytes(new Uint8Array([link.suite]), keyReference(link), link.linkSecret);
}

/** Reads what linkBytes() wrote from the start of `bytes`. */
function readLink(suite: RequestSuite, bytes: Uint8Array): RequestLink {
  const secretAt = 1 + KEY_REFERENCE_LENGTH[suite];
  return makeLink(suite, bytes.slice(1, secretAt), bytes.slice(secretAt, fragmentLength(suite)));
}

/** The fragment of the upload link. */
export function encodeUploadFragment(link: RequestLink): string {
  checkLink(link);
  return toBase64url(linkBytes(link));
}

/**
 * Reads the fragment of an upload link, including whether a P-256 public key is a point on the
 * curve, so a broken link fails before anything is uploaded. Throws a RequestSuiteError for a
 * link of a suite this version does not open.
 */
export async function decodeUploadFragment(fragment: string): Promise<RequestLink> {
  const error = "Not a valid upload link";
  const bytes = strictBase64url(fragment, error);
  // Every suite carries the link secret and something that names the key, so a shorter text is
  // a broken link and not one of a later version.
  if (bytes.length < 1 + 2 * REQUEST_SECRET_LENGTH) throw new Error(error);
  try {
    const suite = readableSuite(bytes[0]);
    checkLength(bytes, fragmentLength(suite), "Upload link");
    const link = readLink(suite, bytes);
    if (link.suite === REQUEST_SUITE_P256) await importPublicKey(link.publicKey);
    return link;
  } catch (err) {
    if (err instanceof RequestSuiteError) throw err;
    throw new Error(error, { cause: err });
  }
}

/**
 * Puts a password on an inbox secret, or takes it off again: the secret XOR an Argon2id key
 * from the password and the salt, always with INBOX_PASSWORD_ARGON2. The same call protects a
 * fresh secret and recovers it from the link.
 */
export async function applyInboxPassword(
  secret: Uint8Array,
  password: string,
  passwordSalt: Uint8Array,
  argon2id: Argon2idHashFn,
): Promise<Uint8Array> {
  checkLength(secret, REQUEST_SECRET_LENGTH, "Inbox secret");
  const key = await deriveKeyFromPasswordArgon2(
    password,
    passwordSalt,
    argon2id,
    INBOX_PASSWORD_ARGON2,
  );
  try {
    return applyPasswordProtection(secret, key);
  } finally {
    key.fill(0);
  }
}

/**
 * The fragment of the inbox link. `secret` is the inbox secret, or with a password the secret
 * after applyInboxPassword(), and then `passwordSalt` goes along so the inbox needs no
 * endpoint that answers before the token is checked.
 */
export function encodeInboxFragment(secret: Uint8Array, passwordSalt?: Uint8Array): string {
  checkLength(secret, REQUEST_SECRET_LENGTH, "Inbox secret");
  if (passwordSalt) checkLength(passwordSalt, PASSWORD_SALT_LENGTH, "Password salt");
  return toBase64url(
    concatBytes(new Uint8Array([INBOX_FRAGMENT_VERSION]), secret, passwordSalt ?? NO_SALT),
  );
}

/** Reads the fragment of an inbox link. A password salt means the secret is password protected. */
export function decodeInboxFragment(fragment: string): {
  secret: Uint8Array;
  passwordSalt: Uint8Array | null;
} {
  const error = "Not a valid inbox link";
  const bytes = strictBase64url(fragment, error);
  const plain = 1 + REQUEST_SECRET_LENGTH;
  if (
    bytes[0] !== INBOX_FRAGMENT_VERSION ||
    (bytes.length !== plain && bytes.length !== plain + PASSWORD_SALT_LENGTH)
  ) {
    throw new Error(error);
  }
  return {
    secret: bytes.slice(1, plain),
    passwordSalt: bytes.length > plain ? bytes.slice(plain) : null,
  };
}
