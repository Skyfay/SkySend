/**
 * ML-KEM-1024 for device pairing. Loaded only when a pairing starts, so the page does not carry
 * the post-quantum code for everyone who never pairs. Browsers have no ML-KEM in Web Crypto yet,
 * so it comes from `@noble/post-quantum`, pinned to an exact version and checked against the
 * ACVP vectors in `packages/crypto/tests`.
 */
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import type { MlKem1024 } from "@skysend/crypto";

export const pairKem: MlKem1024 = {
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
