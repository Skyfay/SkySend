# Crypto

`@skysend/crypto` - the shared end-to-end encryption library. Web Crypto API only, no runtime dependencies, no WASM. It runs in the browser, in Web Workers, in Node 24, and in Bun-compiled CLI binaries, and it must keep running in all four.

## Hard rules

1. **No dependencies.** `package.json` has no `dependencies` block and should not gain one. Anything Web Crypto lacks (Argon2id, ML-KEM, the hybrid KEM of file requests) is injected by the caller as a function.
2. **Web Crypto only.** No `node:crypto`, no polyfills, no `Buffer`. `crypto.getRandomValues` and `crypto.subtle` are the whole toolbox.
3. **Never change a wire format without a migration path.** Uploads created by an older client must keep decrypting until they expire. `deriveKeys` still accepts 16-byte legacy salts for exactly that reason, and the `TODO` above it is the removal plan.
4. **Never make a key extractable.** Every `deriveKey` call passes `false`. There is no reason to export a derived key. The one exception is the private key of a file request in `createFileRequest()`, which has to be sealed into the vault once. Only its scalar leaves that function, inside the vault. After `openRequestKey()` a P-256 key is imported non-extractable, for `deriveBits` only. The private key of the hybrid suite is a 32-byte seed, which stays bytes, since no Web Crypto takes it.
5. **Never add a function that moves a secret toward the server.** The package's whole job is to keep the boundary.
6. **Compare secrets with `constantTimeEqual`.** Never `===`, never `Buffer.compare`.
7. **Randomness comes from `randomBytes()` in `util.ts`**, which wraps `crypto.getRandomValues`. Never `Math.random`.

## The scheme

```
secret (32 bytes, CSPRNG)  +  salt (32 bytes, per upload)
                    |
                  HKDF-SHA256, distinct info string per key
                    |
     +--------------+--------------+------------------+
     |              |              |                  |
  fileKey        metaKey        authKey          ownerToken
  AES-256-GCM   AES-256-GCM   HMAC-SHA256        deriveBits
  ECE stream    metadata      -> authToken       -> delete/manage
```

Info strings (`keychain.ts`) provide domain separation and are part of the wire format:

| Purpose | Info string |
| :--- | :--- |
| File encryption | `skysend-file-encryption` |
| Metadata | `skysend-metadata` |
| Authentication | `skysend-authentication` |
| Owner token | `skysend-owner-token` |

`computeAuthToken` is `HMAC-SHA256(authKey, "skysend-auth-token")`, so the server can verify a reader without ever holding the secret. `computeOwnerToken` derives independently via `deriveBits`.

The clients pass `computeOwnerToken` the secret as it stands in the link, which with a password is the protected one. Whoever holds a link can therefore also delete the share, password or not. That is the intended model for a product without accounts. Do not switch it to the real secret: the browser keeps the protected secret next to the owner token in IndexedDB, and a token derived from the real secret would make that store an offline oracle for the password.

Changing any of these strings invalidates every existing link. Do not.

## File requests

A requester asks for files or a note, senders drop them in, only the requester reads them (`request.ts`, on top of `hpke.ts`). The requester's browser makes a key pair, an `inboxSecret` and a `linkSecret`. The private key is sealed into the vault with a key from `inboxSecret` and stored on the server. `linkSecret` and what names the public key travel only in the fragment of the upload link, `inboxSecret` only in the fragment of the inbox link.

There are two suites (`request-suites.ts`), named by the first byte of the upload link and the vault. `0x01` is DHKEM(P-256) with the public key in the link. `0x02` is the hybrid MLKEM1024-P384, whose key of 1665 bytes does not fit a link, so the link has its hash and the server the key, encrypted with a key from `linkSecret`.

- `NEW_REQUEST_SUITE` is the only place that decides what new requests use. Never fall back to another suite when the KEM does not load.
- `READABLE_REQUEST_SUITES` decides what still opens. Retiring P-256 means taking it out there, at the earliest once no instance can hold such a request any more.
- `openRecipient()` is the only way to a key to wrap to. It compares the whole hash. Never take a public key of the server past it: everyone with the link can encrypt one, so the encryption proves nothing.
- The suite is pinned to `draft-ietf-hpke-pq-05` and `draft-irtf-cfrg-concrete-hybrid-kems-04`. When a later draft changes the output, that is a new suite byte.
- A caller hands in `loadKem`, `loadRequestKem` of `@skysend/transfer`. Recipients stay plain data, since the web app posts them to its upload worker. A sender uploads with a fresh file secret as usual and wraps it to the public key with HPKE.

`createFileRequest()` returns `{ local, server }`. Only `server` is ever sent. Both secrets are 32 uniform bytes, so their keys are derived without a salt: each link is self-contained, and no endpoint has to answer before its token is checked. The keys from `linkSecret` also take the public key or its hash, so a link rewritten with another key is rejected by the server.

Every request carries a brief: versioned JSON with the title, what is asked for (`files`, `note`) and an optional note template, padded with spaces to whole 1 KiB blocks, at most 8 KiB, encrypted with the brief key. It is mandatory, so a sender whose brief does not open sees a broken request. A reader of version 1 leaves out fields and asks it does not know, and `v` only goes up for a change it has to refuse. The template is an object here and nothing more. `@skysend/note-format` validates it. A note sent into a request is an upload whose metadata is `{ type: "note", size }`. Only `decryptRequestMetadata` reads it, `decryptMetadata` refuses it.

HPKE is RFC 9180 base mode, single-shot, with HKDF-SHA256 for P-256, HKDF-SHA384 for the hybrid, and AES-256-GCM for both. The P-256 KEM binds enc and the recipient key into the shared secret, which is what stops a negated ephemeral point (P-256 ECDH only yields x) from opening the same wrap. Never replace it with a hand-rolled ECDH plus HKDF, which is malleable.

The public key must only ever come from the fragment or match the hash in it, and the server must never learn it. A server that hands it out could swap in its own key and read every upload. A server that knows it could put uploads into the inbox, because base-mode HPKE does not authenticate senders.

| Purpose | Info string or label |
| :--- | :--- |
| Vault key | `skysend-inbox-key` |
| Inbox auth token | `skysend-inbox-auth` |
| Inbox owner token | `skysend-inbox-owner-token` |
| Upload token | `skysend-request-upload-token` followed by the public key, or the key hash in the hybrid suite |
| Brief key | `skysend-request-brief` followed by the same |
| Seal key of the public key | `skysend-request-public-key` followed by the key hash, AAD `skysend-request-key-v2` |
| Key hash | SHA-256 of `skysend-request-key-v2`, the suite byte and the public key |
| HPKE info | `skysend-request-v1`, or `-v2` in the hybrid suite, followed by the 16 bytes of the request ID |
| HPKE aad | the 16 bytes of the upload ID |
| Vault AAD | `skysend-inbox-privkey-v1` followed by SHA-256 of the brief nonce and ciphertext, checked for their lengths first |
| Brief AAD | `skysend-request-brief-v1` |

A version byte opens the inbox fragment, the same for both suites. With a password, the inbox fragment carries the protected secret plus the 16-byte password salt, from `applyInboxPassword`, which always uses `INBOX_PASSWORD_ARGON2`. The fragment stores no parameters, so those are frozen apart from `ARGON2_PARAMS`, and other ones need a new version byte. The vault holds the suite byte, the public key or its hash, the link secret and the 32-byte private key, so its length is fixed by the suite (`REQUEST_VAULT_LENGTH`). The server checks every length against the exported `REQUEST_*` and `WRAP_*` constants. `tests/fixtures/file-request.json` freezes the whole format, down to an inbox link protected with the real Argon2id and a complete note sent into a request, and `tests/fixtures/hpke-p256-sha256-aes256gcm.json` holds the CFRG test vector. `file-request-hybrid.json` and `hpke-mlkem1024-p384-sha384-aes256gcm.json` are the same two for the hybrid suite. **From the first release on, never regenerate or edit any of them.**

## Device pairing

A short code moves a share link from device A (has the link) to device B (wants it). The code `CCC-PPPP-PPPK` (`pairing/code.ts`) is a channel number from the server, 2 to 5 digits fixed per instance (`PAIRING_CHANNEL_DIGITS`, 3 unless set, given in `/api/config`, so a missing or extra digit never moves the code into another channel), 7 secret digits made on A and a Damm check digit, so a typo is caught before any request. The digits are the password of CPaceOQUAKE (draft-vos-cfrg-pqpake-04, configuration `cpaceoquake-x25519-mlbuaskem1024`): CPace over Web Crypto X25519 and OQUAKE with ML-KEM-1024 under Kemeleon, so the link stays secret while either half holds. B is the initiator and A the responder, so A, which has something to lose, checks last. `session.ts` adds SkySend's layer: the context of suite, origin, channel and sid bound into the public context, B's key confirmation, the device label B claims from fixed lists (`PAIR_BROWSERS`, `PAIR_SYSTEMS`, whose order is wire format) and the link sealed with AES-256-GCM, padded to 1 KiB.

- ML-KEM-1024 is injected as `MlKem1024`, like Argon2id. The web app and the CLI pass `@noble/post-quantum` pinned to an exact version, a devDependency here only for the tests.
- The labels `skysend-pair-v1 ...` and the message lengths (`PAIR_MSG*_LENGTH`, `PAIR_SEALED_LENGTH`) are wire format. A change, a move to a later draft included, is a new `PAIR_SUITE` byte that replaces the old one in the same release, never one beside it.
- `tests/fixtures/pairing/` holds the test vectors of the drafts and the ACVP vectors of ML-KEM-1024. Never edit them. A failing vector test means the implementation drifted from the draft.
- Elligator2 and Kemeleon run on BigInt, which makes no promise of constant time. The design accepts that for a code that lives five minutes, keep it in mind before reusing the code elsewhere.

## ECE stream format

```
[baseNonce 12 B] [record 0] [record 1] ... [record N]

record = ciphertext (up to 65 536 B) || GCM tag (16 B)
nonce  = baseNonce XOR counter        counter is 32-bit, so max 2^32 records
```

The base nonce is random per encryption, each record is authenticated on its own, and the final record may be short. Nothing authenticates the header, and since the counter is XORed into the base nonce, a server that XORs `k` into the header and moves record `j` to `j XOR k` gets a stream whose records all still decrypt, reordered. So the web app makes the base nonce itself, puts it into the metadata as `streamNonce` and passes it to `createEncryptStream`, and every download passes `expectedBaseNonce(metadata)` to `createDecryptStream`, which fails on a header that differs. Uploads without `streamNonce` (older clients, the CLI) decrypt without the check. `calculateEncryptedSize` and `calculatePlaintextSize` are the exact conversions - the download Service Worker needs the plaintext size up front so Safari streams to disk instead of buffering.

`public/download-sw.js` in the web app reimplements these constants and the header check because a Service Worker cannot import the package. Any change to `RECORD_SIZE`, `TAG_LENGTH`, or `NONCE_LENGTH` has to be mirrored there in the same commit.

## Password protection

Argon2id with OWASP parameters (`ARGON2_PARAMS`: 64 MiB, 3 iterations, parallelism 1), a 16-byte salt per upload, producing a 32-byte key. `applyPasswordProtection` XORs that key with the master secret, so decrypting needs both the URL fragment and the password.

The hash function itself is injected as `Argon2idHashFn`. The web app passes `hash-wasm` (`apps/web/src/lib/argon2.ts`), the CLI passes its own. That is what keeps this package dependency-free - do not "simplify" it by importing hash-wasm here. The tests may, which is why it is a devDependency: the frozen request fixture is checked against the real Argon2id.

`passwordAlgo` on the server is currently only `argon2id-v2`. A new algorithm means a new enum value on both sides plus a decrypt path for the old one, never a silent change of parameters.

`index.ts` is the public API. Nothing outside this package imports a submodule.

## Types and build

`tsconfig.json` sets `"types": []` and `lib: ["ES2024", "DOM"]` on purpose - the package must not pick up Node globals. If something only typechecks with `@types/node`, it does not belong here.

Streams are Web Streams (`TransformStream`, `ReadableStream`), never `node:stream`. `Uint8Array<ArrayBuffer>` versus `Uint8Array<ArrayBufferLike>` matters under TypeScript 6, which is what `asBytes()` in `util.ts` exists to reconcile.

Build with `pnpm --filter @skysend/crypto build`. Consumers import from `dist/`, so the server and web builds need this package built first - `pnpm typecheck` at the root already does that.

## Tests

`packages/crypto/tests/`, run with `pnpm --filter @skysend/crypto test`. The most thoroughly tested package in the repo, and it should stay that way. The house naming style here is `it("should ...")`, unlike the rest of the monorepo. A direct `crypto.subtle` call in a test wraps its bytes in `asBytes` from `src/util.ts`, and a byte is flipped with `flipped` from `tests/helpers.ts`.

`pnpm test:mutation` runs Stryker over `src/`, and a pull request that touches this package runs it too. It fails below the `break` score in `stryker.config.mjs`. A mutant that survives in a check, like a length, a token or a UUID, gets a test that fails without the check. Wiping secrets with `fill(0)` and the record limit of the stream cannot be tested, and a few mutants are equivalent.

Every change needs:

- a round-trip test (encrypt then decrypt returns the input),
- a tamper test (flipping a byte in the ciphertext or the tag makes decryption throw),
- boundary cases: empty input, exactly one record, one byte over a record, the last short record,
- for key derivation, a determinism assertion plus a domain-separation assertion, so the format cannot drift silently.

`tests/integration.test.ts` exercises the full upload and download path across modules. Extend it when a new piece joins the pipeline.
