/**
 * The pairing code a person reads off one device and types into the other: `007-8173-5091`.
 *
 *   C    channel number with leading zeros, assigned by the server. Its length is fixed per
 *        instance (PAIRING_CHANNEL_DIGITS, 2 to 5, 3 unless set) and given in /api/config
 *   P    7 secret digits, made on the sending device, the PAKE password, never sent anywhere
 *   K    one Damm check digit over C || P, so typos are caught locally before any request
 *
 * Shown as `CCC-PPPP-PPPK`. Every code of an instance has the same length, which lets a field
 * set the hyphens by itself and turns a missing digit into an incomplete code, never into
 * another channel. The parser accepts spaces, hyphen variants and no separators at all.
 */

import { randomBytes } from "../util.js";

export const PAIR_SECRET_DIGITS = 7;
/** Digits of the channel number unless the instance sets another length. */
export const PAIR_CHANNEL_DIGITS = 3;
export const PAIR_CHANNEL_DIGITS_MIN = 2;
export const PAIR_CHANNEL_DIGITS_MAX = 5;

function assertChannelDigits(channelDigits: number): void {
  if (
    !Number.isInteger(channelDigits) ||
    channelDigits < PAIR_CHANNEL_DIGITS_MIN ||
    channelDigits > PAIR_CHANNEL_DIGITS_MAX
  ) {
    throw new Error("Invalid pairing channel length");
  }
}

/** The highest channel number with this many digits: 99, 999, 9999 or 99999. */
export function pairChannelMax(channelDigits: number = PAIR_CHANNEL_DIGITS): number {
  assertChannelDigits(channelDigits);
  return 10 ** channelDigits - 1;
}

/** All digits of a code: channel, secret and check digit. */
export function pairCodeDigits(channelDigits: number = PAIR_CHANNEL_DIGITS): number {
  assertChannelDigits(channelDigits);
  return channelDigits + PAIR_SECRET_DIGITS + 1;
}

/** 429 * 10^7, the largest multiple of 10^7 below 2^32. Draws at or above it are rejected. */
const SECRET_LIMIT = 4_290_000_000;

// The Damm quasigroup of order 10 (totally anti-symmetric).
const DAMM = [
  [0, 3, 1, 7, 5, 9, 8, 6, 4, 2],
  [7, 0, 9, 2, 1, 5, 4, 8, 6, 3],
  [4, 2, 0, 6, 8, 7, 1, 3, 5, 9],
  [1, 7, 5, 0, 9, 8, 3, 4, 2, 6],
  [6, 1, 2, 3, 0, 4, 5, 9, 7, 8],
  [3, 6, 7, 4, 2, 0, 9, 5, 8, 1],
  [5, 8, 6, 9, 7, 2, 0, 1, 3, 4],
  [8, 9, 4, 5, 3, 6, 2, 0, 1, 7],
  [9, 4, 3, 8, 6, 1, 7, 2, 0, 5],
  [2, 5, 8, 1, 4, 3, 6, 7, 9, 0],
];

function dammInterim(digits: string): number {
  let interim = 0;
  for (const d of digits) interim = DAMM[interim]![d.charCodeAt(0) - 48]!;
  return interim;
}

/** The Damm check digit of a string of ASCII digits. */
export function dammCheckDigit(digits: string): string {
  return String(dammInterim(digits));
}

/** True when the last digit is the Damm check digit of the ones before it. */
export function dammValid(digits: string): boolean {
  return digits.length > 0 && dammInterim(digits) === 0;
}

/** Seven uniformly random digits, leading zeros allowed, without modulo bias. */
export function generatePairSecret(random: (length: number) => Uint8Array = randomBytes): string {
  for (;;) {
    const b = random(4);
    const n = ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
    b.fill(0);
    if (n < SECRET_LIMIT) return String(n % 10_000_000).padStart(PAIR_SECRET_DIGITS, "0");
  }
}

/** The code as shown: `CCC-PPPP-PPPK`, the channel padded to `channelDigits`. */
export function formatPairCode(
  channel: number,
  secret: string,
  channelDigits: number = PAIR_CHANNEL_DIGITS,
): string {
  if (!Number.isInteger(channel) || channel < 1 || channel > pairChannelMax(channelDigits)) {
    throw new Error("Invalid pairing channel");
  }
  if (!/^\d{7}$/.test(secret)) throw new Error("Invalid pairing secret");
  const c = String(channel).padStart(channelDigits, "0");
  const check = dammCheckDigit(`${c}${secret}`);
  return `${c}-${secret.slice(0, 4)}-${secret.slice(4)}${check}`;
}

export type PairCodeError = "invalid" | "incomplete" | "too_long" | "checksum";

export type ParsedPairCode =
  { ok: true; channel: number; secret: string } | { ok: false; error: PairCodeError };

const SEPARATORS = /[\s\-‐‑–−]+/u;
const ALLOWED = /^[0-9\s\-‐‑–−]*$/u;

/**
 * Parses a typed code for an instance whose channels have `channelDigits` digits. Every code
 * there has the same length, so a missing or extra digit is caught as incomplete or too long
 * wherever it is. When separators are typed, the first group has to be the channel. Nothing
 * here talks to a server.
 */
export function parsePairCode(
  input: string,
  channelDigits: number = PAIR_CHANNEL_DIGITS,
): ParsedPairCode {
  const length = pairCodeDigits(channelDigits);
  const text = input.normalize("NFKC").trim();
  if (!ALLOWED.test(text)) return { ok: false, error: "invalid" };
  const groups = text.split(SEPARATORS).filter((g) => g.length > 0);
  if (groups.length === 0) return { ok: false, error: "incomplete" };
  if (groups.length > 1 && /^[\s\-‐‑–−]/u.test(text)) {
    return { ok: false, error: "invalid" };
  }
  const digits = groups.join("");
  if (digits.length < length) return { ok: false, error: "incomplete" };
  if (digits.length > length) return { ok: false, error: "too_long" };
  if (groups.length > 1 && groups[0]!.length !== channelDigits) {
    return { ok: false, error: "invalid" };
  }
  const channel = Number(digits.slice(0, channelDigits));
  if (channel < 1) return { ok: false, error: "invalid" };
  if (!dammValid(digits)) return { ok: false, error: "checksum" };
  return {
    ok: true,
    channel,
    secret: digits.slice(channelDigits, channelDigits + PAIR_SECRET_DIGITS),
  };
}
