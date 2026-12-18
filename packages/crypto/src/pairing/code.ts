/**
 * The pairing code a person reads off one device and types into the other: `7-8173-5096`.
 *
 *   C   channel number, 1 to 6 digits without a leading zero, assigned by the server
 *   P   7 secret digits, made on the sending device, the PAKE password, never sent anywhere
 *   K   one Damm check digit over C || P, so typos are caught locally before any request
 *
 * Shown as `C-PPPP-PPPK`. The parser accepts spaces, hyphen variants and no separators at all.
 */

import { randomBytes } from "../util.js";

export const PAIR_SECRET_DIGITS = 7;
export const PAIR_CHANNEL_MAX = 999_999;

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

function assertParts(channel: number, secret: string): void {
  if (!Number.isInteger(channel) || channel < 1 || channel > PAIR_CHANNEL_MAX) {
    throw new Error("Invalid pairing channel");
  }
  if (!/^\d{7}$/.test(secret)) throw new Error("Invalid pairing secret");
}

/** The code as shown: `C-PPPP-PPPK`. */
export function formatPairCode(channel: number, secret: string): string {
  assertParts(channel, secret);
  const check = dammCheckDigit(`${channel}${secret}`);
  return `${channel}-${secret.slice(0, 4)}-${secret.slice(4)}${check}`;
}

export type PairCodeError = "invalid" | "incomplete" | "too_long" | "checksum";

export type ParsedPairCode =
  { ok: true; channel: number; secret: string } | { ok: false; error: PairCodeError };

const SEPARATORS = /[\s\-‐‑–−]+/u;
const ALLOWED = /^[0-9\s\-‐‑–−]*$/u;

function split(channel: string, rest: string): ParsedPairCode {
  if (rest.length < PAIR_SECRET_DIGITS + 1) return { ok: false, error: "incomplete" };
  if (rest.length > PAIR_SECRET_DIGITS + 1) return { ok: false, error: "too_long" };
  if (channel.length < 1 || channel.length > 6 || channel.startsWith("0")) {
    return { ok: false, error: "invalid" };
  }
  if (!dammValid(channel + rest)) return { ok: false, error: "checksum" };
  return { ok: true, channel: Number(channel), secret: rest.slice(0, PAIR_SECRET_DIGITS) };
}

/**
 * Parses a typed code. With separators the first group is the channel, so a missing or extra
 * digit in the secret part never moves the channel boundary. Without separators the last
 * eight digits are the secret and the check digit. Nothing here talks to a server.
 */
export function parsePairCode(input: string): ParsedPairCode {
  const text = input.normalize("NFKC").trim();
  if (!ALLOWED.test(text)) return { ok: false, error: "invalid" };
  const groups = text.split(SEPARATORS).filter((g) => g.length > 0);
  if (groups.length === 0) return { ok: false, error: "incomplete" };
  if (groups.length === 1) {
    const digits = groups[0]!;
    if (digits.length < PAIR_SECRET_DIGITS + 2) return { ok: false, error: "incomplete" };
    if (digits.length > PAIR_SECRET_DIGITS + 7) return { ok: false, error: "too_long" };
    return split(digits.slice(0, -8), digits.slice(-8));
  }
  if (/^[\s\-‐‑–−]/u.test(text)) return { ok: false, error: "invalid" };
  return split(groups[0]!, groups.slice(1).join(""));
}
