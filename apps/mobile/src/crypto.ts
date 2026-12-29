/**
 * Hermes has no Web Crypto. react-native-quick-crypto brings it as native code on OpenSSL, and
 * everything of @skysend/crypto runs on it unchanged. Only what that package uses is installed,
 * not the Buffer and the Node API the library offers as well.
 */
import type { Argon2idHashFn } from "@skysend/crypto";
import { argon2, getRandomValues, randomUUID, subtle } from "react-native-quick-crypto";

Object.defineProperty(globalThis, "crypto", {
  value: { subtle, getRandomValues, randomUUID },
  configurable: true,
  writable: true,
});

/** Argon2id on a native thread, the same function as hash-wasm in the web app and the CLI. */
export const nativeArgon2id: Argon2idHashFn = (password, salt, params) =>
  new Promise((resolve, reject) => {
    argon2(
      "argon2id",
      {
        message: password,
        nonce: salt,
        parallelism: params.parallelism,
        tagLength: params.hashLength,
        memory: params.memory,
        passes: params.iterations,
      },
      (err, hash) => {
        if (err) reject(err);
        else resolve(new Uint8Array(hash));
      },
    );
  });
