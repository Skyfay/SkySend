/**
 * ML-KEM-1024 for device pairing, from the same pinned library as in the web app and the CLI.
 * Loaded only when a pairing starts.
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
