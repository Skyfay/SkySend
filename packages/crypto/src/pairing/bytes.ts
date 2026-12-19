/**
 * Byte helpers of the pairing protocol: the length encodings of draft-vos-cfrg-pqpake-04 and
 * draft-irtf-cfrg-cpace, XOR, and little-endian integers for Elligator2 and Kemeleon.
 */

import { concatBytes } from "../util.js";

/** `lv_encode` of the pqpake draft: a 2-byte big-endian length, then the bytes. */
export function lv(data: Uint8Array): Uint8Array {
  if (data.length > 0xffff) throw new Error("lv: input longer than 65535 bytes");
  const out = new Uint8Array(2 + data.length);
  out[0] = data.length >>> 8;
  out[1] = data.length & 0xff;
  out.set(data, 2);
  return out;
}

/** `lv_decode` of the pqpake draft. Throws unless the prefix matches the remaining length. */
export function lvDecode(data: Uint8Array): Uint8Array {
  if (data.length < 2 || ((data[0]! << 8) | data[1]!) !== data.length - 2) {
    throw new Error("lv: invalid length");
  }
  return data.subarray(2);
}

/** `lv` applied to each argument, concatenated. */
export function lvAll(...fields: Uint8Array[]): Uint8Array {
  return concatBytes(...fields.map(lv));
}

function u32(n: number): Uint8Array {
  return new Uint8Array([n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

/** `EncodePublicContext(sid, U, S)` of draft -04: each field with a 4-byte big-endian length. */
export function encodePublicContext(sid: Uint8Array, u: Uint8Array, s: Uint8Array): Uint8Array {
  return concatBytes(u32(sid.length), sid, u32(u.length), u, u32(s.length), s);
}

/** `prepend_len` of the CPace draft: an LEB128 length, then the bytes. */
export function prependLen(data: Uint8Array): Uint8Array {
  const prefix: number[] = [];
  let length = data.length;
  do {
    prefix.push(length < 128 ? length : (length & 0x7f) | 0x80);
    length >>>= 7;
  } while (length > 0);
  return concatBytes(new Uint8Array(prefix), data);
}

/** `lv_cat` of the CPace draft. */
export function lvCat(...fields: Uint8Array[]): Uint8Array {
  return concatBytes(...fields.map(prependLen));
}

/** XOR of two byte strings of equal length. */
export function xor(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length !== b.length) throw new Error("xor: length mismatch");
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i]! ^ b[i]!;
  return out;
}

/** A little-endian byte string as an unsigned integer. */
export function bytesToBigLE(data: Uint8Array): bigint {
  let n = 0n;
  for (let i = data.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(data[i]!);
  return n;
}

/** An unsigned integer as a little-endian byte string of `length` bytes. */
export function bigToBytesLE(n: bigint, length: number): Uint8Array {
  if (n < 0n || n >> BigInt(8 * length) !== 0n) throw new Error("integer does not fit");
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

/** The byte string of an ASCII label. */
export function ascii(label: string): Uint8Array {
  return Uint8Array.from(label, (c) => c.charCodeAt(0));
}
