// Helpers of the pairing tests: the ML-KEM adapter the web app also uses, and a random source
// that replays the randomness listed in a test vector.

import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import type { MlKem1024 } from "../src/pairing/kemeleon.js";
import type { PairRandom } from "../src/pairing/random.js";
import { fromHex } from "./helpers.js";

export const nobleKem: MlKem1024 = {
  keygen(seed) {
    const { publicKey, secretKey } = ml_kem1024.keygen(seed);
    return { ek: publicKey, dk: secretKey };
  },
  encapsulate(ek, m) {
    const { cipherText, sharedSecret } = ml_kem1024.encapsulate(ek, m);
    return { ct: cipherText, ss: sharedSecret };
  },
  decapsulate: (ct, dk) => ml_kem1024.decapsulate(ct, dk),
};

type Randomness = Record<string, string | string[]>;

/** Replays the randomness of a vector by label and records what was drawn. */
export function replayRandom(values: Randomness): PairRandom & { assertConsumed(): void } {
  const queues = new Map<string, string[]>(
    Object.entries(values).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]),
  );
  const next = (label: string): string => {
    const value = queues.get(label)?.shift();
    if (value === undefined) throw new Error(`no randomness left for ${label}`);
    return value;
  };
  return {
    bytes(length, label) {
      const value = fromHex(next(label));
      if (value.length !== length) throw new Error(`wrong length for ${label}`);
      return value;
    },
    integer(bound, label) {
      const value = BigInt(next(label));
      if (value < 0n || value > bound) throw new Error(`out of range for ${label}`);
      return value;
    },
    assertConsumed() {
      for (const [label, queue] of queues) {
        if (queue.length > 0) throw new Error(`unused randomness for ${label}`);
      }
    },
  };
}
