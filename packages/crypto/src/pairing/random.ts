/**
 * The randomness a pairing run draws. Production code uses `systemRandom`. The tests replay the
 * randomness listed in the draft's test vectors, by the same labels the reference code uses.
 */

import { randomBytes } from "../util.js";
import { bytesToBigLE } from "./bytes.js";

export interface PairRandom {
  /** `length` uniformly random bytes. */
  bytes(length: number, label: string): Uint8Array;
  /** A uniformly random integer in [0, bound]. */
  integer(bound: bigint, label: string): bigint;
}

function bitLength(n: bigint): number {
  return n.toString(2).length;
}

export const systemRandom: PairRandom = {
  bytes: (length) => randomBytes(length),
  integer(bound) {
    if (bound < 0n) throw new Error("integer: negative bound");
    const bits = bitLength(bound);
    const mask = (1n << BigInt(bits)) - 1n;
    // Rejection sampling: below one half of the draws are rejected, so this ends quickly.
    for (;;) {
      const x = bytesToBigLE(randomBytes(Math.ceil(bits / 8))) & mask;
      if (x <= bound) return x;
    }
  },
};
