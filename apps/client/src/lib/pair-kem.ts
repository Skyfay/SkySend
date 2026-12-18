/**
 * ML-KEM-1024 for device pairing. Neither Node nor Bun offers it in Web Crypto, so it comes from
 * `@noble/post-quantum`, pinned to an exact version like in the web app and checked against the
 * ACVP vectors in `packages/crypto/tests`. Imported only by the pairing commands.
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
