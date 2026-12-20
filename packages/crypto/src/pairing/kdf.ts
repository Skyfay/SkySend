/**
 * HKDF-SHA256 split into Extract and Expand, as the pqpake draft uses them, on Web Crypto HMAC.
 * Web Crypto's own HKDF always runs both steps together, which the draft does not.
 */

import { asBytes, concatBytes } from "../util.js";
import { ascii, lvAll } from "./bytes.js";

const HASH_LENGTH = 32;

/** HMAC-SHA256(key, data). The key must not be empty. */
export async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey(
    "raw",
    asBytes(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, asBytes(data)));
}

/** HKDF-Extract(salt, ikm) = HMAC(salt, ikm). */
export function extract(salt: Uint8Array, ikm: Uint8Array): Promise<Uint8Array> {
  return hmacSha256(salt, ikm);
}

/** HKDF-Expand(prk, info, length), RFC 5869. */
export async function expand(
  prk: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  if (length > 255 * HASH_LENGTH) throw new Error("expand: length too large");
  const out = new Uint8Array(length);
  let previous: Uint8Array = new Uint8Array(0);
  for (let i = 0, offset = 0; offset < length; i++) {
    previous = await hmacSha256(prk, concatBytes(previous, info, new Uint8Array([i + 1])));
    out.set(previous.subarray(0, Math.min(HASH_LENGTH, length - offset)), offset);
    offset += HASH_LENGTH;
  }
  return out;
}

/** The transcript hash `TH(DST, label, fields...)` of the pqpake draft. */
export function transcriptHash(
  dst: Uint8Array,
  label: string,
  ...fields: Uint8Array[]
): Promise<Uint8Array> {
  return extract(concatBytes(dst, ascii("TH-"), ascii(label)), lvAll(...fields));
}
