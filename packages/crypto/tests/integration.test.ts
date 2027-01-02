import { describe, expect, it } from "vitest";
import {
  generateSecret,
  generateSalt,
  deriveKeys,
  computeAuthToken,
  computeOwnerToken,
  createEncryptStream,
  createDecryptStream,
  encryptMetadata,
  decryptMetadata,
  expectedPlaintextSize,
  deriveKeyFromPassword,
  applyPasswordProtection,
  toBase64url,
  fromBase64url,
  constantTimeEqual,
  randomBytes,
  RECORD_SIZE,
  NONCE_LENGTH,
  ENCRYPTED_RECORD_SIZE,
  PASSWORD_SALT_LENGTH,
  createFileRequest,
  deriveInboxKeys,
  deriveLinkKeys,
  openRecipient,
  openRequestKey,
  REQUEST_SUITE_HYBRID,
  REQUEST_SUITE_P256,
  wrapFileSecret,
  unwrapFileSecret,
  decodeUploadFragment,
  encodeUploadFragment,
  decodeInboxFragment,
  encodeInboxFragment,
  type Argon2idHashFn,
} from "../src/index.js";
import { asBytes } from "../src/util.js";
import { hybridKem } from "./helpers.js";

/**
 * Deterministic Argon2id mock for tests - uses PBKDF2 (1 iteration) as a stand-in.
 * Produces the same output for the same input without WASM.
 */
const mockArgon2id: Argon2idHashFn = async (password, salt, params) => {
  const baseKey = await crypto.subtle.importKey("raw", asBytes(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: asBytes(salt), iterations: 1 },
    baseKey,
    params.hashLength * 8,
  );
  return new Uint8Array(bits);
};

/** Helper: collect all chunks from a ReadableStream. */
async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalLength += value.length;
  }
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

/** Helper: create a ReadableStream from a Uint8Array. */
function toStream(data: Uint8Array, chunkSize = RECORD_SIZE): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= data.length) {
        controller.close();
        return;
      }
      const end = Math.min(offset + chunkSize, data.length);
      controller.enqueue(data.slice(offset, end));
      offset = end;
    },
  });
}

describe("Integration: full upload/download roundtrip", () => {
  it("should encrypt and decrypt a file with metadata (no password)", async () => {
    // === Upload Phase (Client) ===

    // 1. Generate secret and salt
    const secret = generateSecret();
    const salt = generateSalt();

    // 2. Derive keys
    const { fileKey, metaKey, authKey } = await deriveKeys(secret, salt);

    // 3. Compute tokens
    const authToken = await computeAuthToken(authKey);
    const ownerToken = await computeOwnerToken(secret, salt);

    // 4. Encrypt file content (streaming)
    const originalContent = randomBytes(RECORD_SIZE * 2 + 12345);
    const encryptedFile = await collectStream(
      toStream(originalContent).pipeThrough(createEncryptStream(fileKey)),
    );

    // 5. Encrypt metadata
    const metadata = {
      type: "single" as const,
      name: "test-document.pdf",
      size: originalContent.length,
      mimeType: "application/pdf",
    };
    const encryptedMeta = await encryptMetadata(metadata, metaKey);

    // 6. Create share link fragment
    const shareFragment = toBase64url(secret);
    expect(shareFragment.length).toBeGreaterThan(0);

    // === Verify tokens are deterministic ===
    const authToken2 = await computeAuthToken(authKey);
    expect(constantTimeEqual(authToken, authToken2)).toBe(true);

    const ownerToken2 = await computeOwnerToken(secret, salt);
    expect(constantTimeEqual(ownerToken, ownerToken2)).toBe(true);

    // === Download Phase (Client) ===

    // 1. Recover secret from URL fragment
    const recoveredSecret = fromBase64url(shareFragment);
    expect(constantTimeEqual(recoveredSecret, secret)).toBe(true);

    // 2. Re-derive keys with the same salt
    const recoveredKeys = await deriveKeys(recoveredSecret, salt);

    // 3. Verify auth token matches
    const recoveredAuthToken = await computeAuthToken(recoveredKeys.authKey);
    expect(constantTimeEqual(recoveredAuthToken, authToken)).toBe(true);

    // 4. Decrypt metadata
    const decryptedMeta = await decryptMetadata(
      encryptedMeta.ciphertext,
      encryptedMeta.iv,
      recoveredKeys.metaKey,
    );
    expect(decryptedMeta).toEqual(metadata);

    // 5. Decrypt file content (streaming)
    const decryptedContent = await collectStream(
      toStream(encryptedFile, 8192).pipeThrough(createDecryptStream(recoveredKeys.fileKey)),
    );

    expect(decryptedContent.length).toBe(originalContent.length);
    expect(constantTimeEqual(decryptedContent, originalContent)).toBe(true);
  });

  it("should encrypt and decrypt a file with password protection", async () => {
    const password = "super-secret-password-123!";

    // === Upload Phase ===

    // 1. Generate secret, salt, password salt
    const secret = generateSecret();
    const salt = generateSalt();
    const passwordSalt = randomBytes(PASSWORD_SALT_LENGTH);

    // 2. Derive password key
    const { key: passwordKey, algorithm } = await deriveKeyFromPassword(password, passwordSalt, mockArgon2id);
    expect(algorithm).toBe("argon2id-v2");

    // 3. Protect the secret with the password
    const protectedSecret = applyPasswordProtection(secret, passwordKey);

    // 4. Derive keys from the ORIGINAL secret (not protected)
    const { fileKey, metaKey } = await deriveKeys(secret, salt);

    // 5. Encrypt content and metadata
    const originalContent = new TextEncoder().encode("Password-protected file content!");
    const encryptedFile = await collectStream(
      toStream(originalContent).pipeThrough(createEncryptStream(fileKey)),
    );
    const encryptedMeta = await encryptMetadata(
      { type: "single", name: "secret.txt", size: originalContent.length, mimeType: "text/plain" },
      metaKey,
    );

    // 6. Share link contains the PROTECTED secret
    const shareFragment = toBase64url(protectedSecret);

    // === Download Phase ===

    // 1. Recover protected secret from URL
    const recoveredProtectedSecret = fromBase64url(shareFragment);

    // 2. User enters password, derive password key
    const { key: recoveredPasswordKey } = await deriveKeyFromPassword(password, passwordSalt, mockArgon2id);

    // 3. Recover original secret
    const recoveredSecret = applyPasswordProtection(recoveredProtectedSecret, recoveredPasswordKey);
    expect(constantTimeEqual(recoveredSecret, secret)).toBe(true);

    // 4. Derive keys and decrypt
    const recoveredKeys = await deriveKeys(recoveredSecret, salt);
    const decryptedMeta = await decryptMetadata(
      encryptedMeta.ciphertext,
      encryptedMeta.iv,
      recoveredKeys.metaKey,
    );
    expect(decryptedMeta.type).toBe("single");
    if (decryptedMeta.type === "single") {
      expect(decryptedMeta.name).toBe("secret.txt");
    }

    const decryptedContent = await collectStream(
      toStream(encryptedFile, 4096).pipeThrough(createDecryptStream(recoveredKeys.fileKey)),
    );
    expect(new TextDecoder().decode(decryptedContent)).toBe("Password-protected file content!");
  });

  it("should fail with wrong password", async () => {
    const secret = generateSecret();
    const salt = generateSalt();
    const passwordSalt = randomBytes(PASSWORD_SALT_LENGTH);

    // Encrypt with correct password
    const { key: passwordKey } = await deriveKeyFromPassword("correct-password", passwordSalt, mockArgon2id);
    const protectedSecret = applyPasswordProtection(secret, passwordKey);

    const { fileKey } = await deriveKeys(secret, salt);
    const originalContent = new TextEncoder().encode("secret");
    const encryptedFile = await collectStream(
      toStream(originalContent).pipeThrough(createEncryptStream(fileKey)),
    );

    // Try to decrypt with wrong password
    const { key: wrongPasswordKey } = await deriveKeyFromPassword("wrong-password", passwordSalt, mockArgon2id);
    const wrongSecret = applyPasswordProtection(protectedSecret, wrongPasswordKey);
    const wrongKeys = await deriveKeys(wrongSecret, salt);

    // Decryption should fail because the derived fileKey is wrong
    await expect(
      collectStream(
        toStream(encryptedFile, 4096).pipeThrough(createDecryptStream(wrongKeys.fileKey)),
      ),
    ).rejects.toThrow("corrupted or tampered");
  });

  it("should reject a download the server cut short at a record boundary", async () => {
    // GHSA-w3p6-2vcf-mmv9: every record carries its own GCM tag, so dropping whole
    // records from the end leaves a stream that decrypts cleanly. The size from the
    // authenticated metadata is what tells the download it is incomplete.
    const { fileKey, metaKey } = await deriveKeys(generateSecret(), generateSalt());
    const content = randomBytes(RECORD_SIZE * 5 + 1000);
    const encryptedFile = await collectStream(
      toStream(content).pipeThrough(createEncryptStream(fileKey)),
    );
    const encryptedMeta = await encryptMetadata(
      { type: "single", name: "contract.txt", size: content.length, mimeType: "text/plain" },
      metaKey,
    );

    // The server keeps the nonce header and the first two records only.
    const truncated = encryptedFile.slice(0, NONCE_LENGTH + 2 * ENCRYPTED_RECORD_SIZE);
    const metadata = await decryptMetadata(encryptedMeta.ciphertext, encryptedMeta.iv, metaKey);

    await expect(
      collectStream(
        toStream(truncated, 8192).pipeThrough(
          createDecryptStream(fileKey, expectedPlaintextSize(metadata)),
        ),
      ),
    ).rejects.toThrow("Stream truncation detected");

    // The untouched stream still passes the same check.
    const decrypted = await collectStream(
      toStream(encryptedFile, 8192).pipeThrough(
        createDecryptStream(fileKey, expectedPlaintextSize(metadata)),
      ),
    );
    expect(constantTimeEqual(decrypted, content)).toBe(true);
  });

  it("should check an archive against the archive size, not the sum of its files", async () => {
    const { fileKey, metaKey } = await deriveKeys(generateSecret(), generateSalt());
    // Stands in for the zip, which is larger than the files it holds.
    const archive = randomBytes(RECORD_SIZE * 3);
    const encryptedFile = await collectStream(
      toStream(archive).pipeThrough(createEncryptStream(fileKey)),
    );
    const encryptedMeta = await encryptMetadata(
      {
        type: "archive",
        files: [{ name: "a.bin", size: RECORD_SIZE }],
        totalSize: RECORD_SIZE,
        archiveSize: archive.length,
      },
      metaKey,
    );
    const metadata = await decryptMetadata(encryptedMeta.ciphertext, encryptedMeta.iv, metaKey);

    const decrypted = await collectStream(
      toStream(encryptedFile, 8192).pipeThrough(
        createDecryptStream(fileKey, expectedPlaintextSize(metadata)),
      ),
    );
    expect(decrypted.length).toBe(archive.length);

    const truncated = encryptedFile.slice(0, NONCE_LENGTH + ENCRYPTED_RECORD_SIZE);
    await expect(
      collectStream(
        toStream(truncated, 8192).pipeThrough(
          createDecryptStream(fileKey, expectedPlaintextSize(metadata)),
        ),
      ),
    ).rejects.toThrow("Stream truncation detected");
  });

  it("should handle multi-file archive metadata", async () => {
    const secret = generateSecret();
    const salt = generateSalt();
    const { metaKey } = await deriveKeys(secret, salt);

    const metadata = {
      type: "archive" as const,
      files: [
        { name: "photo1.jpg", size: 500_000 },
        { name: "photo2.jpg", size: 600_000 },
        { name: "readme.txt", size: 256 },
      ],
      totalSize: 1_100_256,
    };

    const encrypted = await encryptMetadata(metadata, metaKey);
    const decrypted = await decryptMetadata(encrypted.ciphertext, encrypted.iv, metaKey);

    expect(decrypted).toEqual(metadata);
    if (decrypted.type === "archive") {
      expect(decrypted.files).toHaveLength(3);
      expect(decrypted.totalSize).toBe(1_100_256);
    }
  });
});

describe("Integration: file request roundtrip", () => {
  it.each([
    ["P-256", REQUEST_SUITE_P256],
    ["hybrid", REQUEST_SUITE_HYBRID],
  ] as const)("should let a sender upload and only the requester read it, %s", async (_name, suite) => {
    const loadKem = () => hybridKem;
    // The requester creates the request. The server gets the vault and the tokens.
    const { local, server } = await createFileRequest({}, loadKem, suite);
    const requestId = crypto.randomUUID();
    const uploadLink = encodeUploadFragment(local.link);
    const inboxLink = encodeInboxFragment(local.inboxSecret);

    // The sender reads only the upload link and uploads a file the usual way.
    const link = await decodeUploadFragment(uploadLink);
    const recipient = await openRecipient(link, (await deriveLinkKeys(link)).sealKey, server.sealedKey);
    const plaintext = randomBytes(RECORD_SIZE * 2 + 17);
    const fileSecret = generateSecret();
    const salt = generateSalt();
    const senderKeys = await deriveKeys(fileSecret, salt);
    const encrypted = await collectStream(toStream(plaintext).pipeThrough(createEncryptStream(senderKeys.fileKey)));
    const meta = await encryptMetadata({ type: "single", name: "contract.pdf", size: plaintext.length, mimeType: "application/pdf" }, senderKeys.metaKey);
    const uploadId = crypto.randomUUID();
    const wrapped = await wrapFileSecret(recipient, requestId, uploadId, fileSecret, loadKem);

    // The requester opens the inbox link on any device: vault, wrap, then a normal download.
    const { inboxKey } = await deriveInboxKeys(decodeInboxFragment(inboxLink).secret);
    const key = await openRequestKey(server.vault, server.vaultNonce, inboxKey, server.brief, loadKem);
    const recovered = await unwrapFileSecret(key, requestId, uploadId, wrapped);
    expect(constantTimeEqual(recovered, fileSecret)).toBe(true);
    const readerKeys = await deriveKeys(recovered, salt);
    const metadata = await decryptMetadata(meta.ciphertext, meta.iv, readerKeys.metaKey);
    expect(metadata).toMatchObject({ name: "contract.pdf" });
    const decrypted = await collectStream(
      toStream(encrypted).pipeThrough(createDecryptStream(readerKeys.fileKey, expectedPlaintextSize(metadata))),
    );
    expect(decrypted).toEqual(plaintext);
  });
});

