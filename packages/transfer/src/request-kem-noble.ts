/**
 * MLKEM1024-P384 from `@noble/post-quantum`, pinned to an exact version and checked against the
 * test vectors of the draft in `packages/crypto/tests`. Only request-kem.ts imports this file.
 */
import { ml_kem1024_p384 } from "@noble/post-quantum/hybrid.js";
import type { MlKem1024P384 } from "@skysend/crypto";

export const requestKem: MlKem1024P384 = {
  publicKey: (seed) => ml_kem1024_p384.getPublicKey(seed),
  encapsulate(publicKey, randomness) {
    const { cipherText, sharedSecret } = ml_kem1024_p384.encapsulate(publicKey, randomness);
    return { enc: cipherText, ss: sharedSecret };
  },
  decapsulate: (enc, seed) => ml_kem1024_p384.decapsulate(enc, seed),
};
