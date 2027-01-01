import { describe, expect, it, vi } from "vitest";
import { argon2id } from "hash-wasm";
import {
  applyInboxPassword,
  computeAuthToken,
  computeOwnerToken,
  createDecryptStream,
  createFileRequest,
  decodeInboxFragment,
  decodeUploadFragment,
  decryptMetadata,
  decryptRequestBrief,
  decryptRequestMetadata,
  deriveInboxKeys,
  deriveKeys,
  deriveLinkKeys,
  encodeInboxFragment,
  encodeUploadFragment,
  encryptMetadata,
  concatBytes,
  encryptRequestBrief,
  encodeUtf8,
  expectedPlaintextSize,
  generateSecret,
  openRecipient,
  openRequestKey,
  randomBytes,
  toBase64url,
  unwrapFileSecret,
  wrapFileSecret,
  INBOX_PASSWORD_ARGON2,
  REQUEST_BRIEF_BLOCK,
  REQUEST_BRIEF_MAX_BYTES,
  REQUEST_BRIEF_MAX_CIPHERTEXT_LENGTH,
  REQUEST_TITLE_MAX_BYTES,
  REQUEST_VAULT_LENGTH,
  WRAP_CIPHERTEXT_LENGTH,
  REQUEST_SUITE_HYBRID,
  REQUEST_SUITE_P256,
  WRAP_ENC_LENGTH,
  type Argon2idHashFn,
  type NewFileRequest,
  type RequestBrief,
  type RequestKey,
  type RequestLink,
  type RequestRecipient,
  type RequestSuite,
  type WrappedFileSecret,
} from "../src/index.js";
import { asBytes } from "../src/util.js";
import { flipped, fromHex, hybridKem, negate, noKem, toHex } from "./helpers.js";
import fixture from "./fixtures/file-request.json";

const requestId = crypto.randomUUID();
const uploadId = crypto.randomUUID();

/** The real Argon2id the web app uses, for the frozen inbox link. */
const argon2: Argon2idHashFn = async (password, salt, params) =>
  new Uint8Array(
    await argon2id({
      password,
      salt,
      parallelism: params.parallelism,
      iterations: params.iterations,
      memorySize: params.memory,
      hashLength: params.hashLength,
      outputType: "binary",
    }),
  );

/** A stand-in for Argon2id: SHA-256 of password and salt, so it is fast and deterministic. */
const fakeArgon2: Argon2idHashFn = async (password, salt) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", asBytes(concatBytes(password, salt))));

const SUITES = [
  { name: "P-256", suite: REQUEST_SUITE_P256, vaultLength: 146, encLength: 65, linkLength: 131 },
  {
    name: "hybrid",
    suite: REQUEST_SUITE_HYBRID,
    vaultLength: 113,
    encLength: 1665,
    linkLength: 87,
  },
] as const;

const loadKem = () => hybridKem;

/** A new request of a suite. One with P-256 never loads the hybrid KEM. */
function create(suite: RequestSuite, brief: Partial<RequestBrief> = {}): Promise<NewFileRequest> {
  return createFileRequest(brief, suite === REQUEST_SUITE_P256 ? noKem : loadKem, suite);
}

/** What the link names the key with: the public key, or its hash. */
const reference = (link: RequestLink) =>
  link.suite === REQUEST_SUITE_P256 ? link.publicKey : link.keyHash;

/** The same link with another secret. */
const withSecret = (link: RequestLink, linkSecret: Uint8Array): RequestLink => ({
  ...link,
  linkSecret,
});

/** The public key a sender gets from the link and what the server stores. */
async function recipientOf(request: NewFileRequest): Promise<RequestRecipient> {
  const { link } = request.local;
  const { sealKey } = await deriveLinkKeys(link);
  return openRecipient(link, sealKey, request.server.sealedKey);
}

/** A fresh request and its opened vault, the way the requester's browser holds it. */
async function freshRequest(
  suite: RequestSuite,
  brief: Partial<RequestBrief> = {},
): Promise<{ request: NewFileRequest; key: RequestKey }> {
  const request = await create(suite, brief);
  const { inboxKey } = await deriveInboxKeys(request.local.inboxSecret);
  return {
    request,
    key: await openRequestKey(
      request.server.vault,
      request.server.vaultNonce,
      inboxKey,
      request.server.brief,
      loadKem,
    ),
  };
}

const PLAIN_BRIEF: RequestBrief = { title: null, asks: ["files"], template: null };

/** Encrypts any bytes the way a brief is encrypted, to hand the reader what no writer makes. */
async function rawBrief(briefKey: CryptoKey, text: string) {
  const nonce = randomBytes(12);
  const padded = new Uint8Array(REQUEST_BRIEF_BLOCK).fill(0x20);
  padded.set(encodeUtf8(text));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: asBytes(nonce),
        additionalData: asBytes(encodeUtf8("skysend-request-brief-v1")),
      },
      briefKey,
      padded,
    ),
  );
  return { ciphertext, nonce };
}

describe("the frozen file request fixture", () => {
  const input = fixture.inputs;
  const output = fixture.outputs;
  const link: RequestLink = {
    suite: REQUEST_SUITE_P256,
    publicKey: fromHex(input.publicKey),
    linkSecret: fromHex(input.linkSecret),
  };

  it("should derive the frozen tokens", async () => {
    const inbox = await deriveInboxKeys(fromHex(input.inboxSecret));
    const keys = await deriveLinkKeys(link);
    expect(toHex(inbox.inboxAuthToken)).toBe(output.inboxAuthToken);
    expect(toHex(inbox.inboxOwnerToken)).toBe(output.inboxOwnerToken);
    expect(toHex(keys.uploadToken)).toBe(output.uploadToken);
  });

  it("should encode and decode the frozen upload fragment", async () => {
    expect(encodeUploadFragment(link)).toBe(output.uploadFragment);
    expect(await decodeUploadFragment(output.uploadFragment)).toEqual(link);
  });

  it("should encode and decode the frozen inbox fragments", () => {
    expect(encodeInboxFragment(fromHex(input.inboxSecret))).toBe(output.inboxFragment);
    expect(encodeInboxFragment(fromHex(input.inboxSecret), fromHex(input.passwordSalt))).toBe(
      output.inboxFragmentWithPassword,
    );
    expect(decodeInboxFragment(output.inboxFragment)).toEqual({
      secret: fromHex(input.inboxSecret),
      passwordSalt: null,
    });
    expect(decodeInboxFragment(output.inboxFragmentWithPassword)).toEqual({
      secret: fromHex(input.inboxSecret),
      passwordSalt: fromHex(input.passwordSalt),
    });
  });

  it("should open the frozen vault and unwrap the frozen file secret", async () => {
    const { inboxKey } = await deriveInboxKeys(fromHex(input.inboxSecret));
    const brief = { ciphertext: fromHex(output.briefCiphertext), nonce: fromHex(input.briefNonce) };
    const key = await openRequestKey(
      fromHex(output.vault),
      fromHex(input.vaultNonce),
      inboxKey,
      brief,
      noKem,
    );
    expect(key.suite).toBe(REQUEST_SUITE_P256);
    expect(key.link).toEqual(link);
    const wrapped = { enc: fromHex(output.wrapEnc), ciphertext: fromHex(output.wrapCiphertext) };
    expect(toHex(await unwrapFileSecret(key, input.requestId, input.uploadId, wrapped))).toBe(
      input.fileSecret,
    );
  });

  it("should decrypt the frozen brief", async () => {
    const { briefKey } = await deriveLinkKeys(link);
    const brief = { ciphertext: fromHex(output.briefCiphertext), nonce: fromHex(input.briefNonce) };
    expect(brief.ciphertext.length).toBe(REQUEST_BRIEF_BLOCK + 16);
    expect(await decryptRequestBrief(brief, briefKey)).toEqual(input.brief);
  });

  it("should take the password off the frozen inbox link with the real Argon2id", async () => {
    const { secret, passwordSalt } = decodeInboxFragment(output.protectedInboxFragment);
    expect(passwordSalt).toEqual(fromHex(input.passwordSalt));
    const inboxSecret = await applyInboxPassword(secret, input.password, passwordSalt!, argon2);
    expect(toHex(inboxSecret)).toBe(input.inboxSecret);
    const protectedSecret = await applyInboxPassword(
      fromHex(input.inboxSecret),
      input.password,
      fromHex(input.passwordSalt),
      argon2,
    );
    expect(encodeInboxFragment(protectedSecret, fromHex(input.passwordSalt))).toBe(
      output.protectedInboxFragment,
    );
  }, 30_000);

  it("should open the frozen note upload with the file secret of the frozen wrap", async () => {
    const keys = await deriveKeys(fromHex(input.fileSecret), fromHex(input.uploadSalt));
    const metadata = await decryptRequestMetadata(
      fromHex(output.uploadMetaCiphertext),
      fromHex(output.uploadMetaNonce),
      keys.metaKey,
    );
    expect(metadata).toEqual(input.uploadMetadata);
    const plain = new Blob([asBytes(fromHex(output.uploadCiphertext))])
      .stream()
      .pipeThrough(createDecryptStream(keys.fileKey, expectedPlaintextSize(metadata)));
    const bytes = new Uint8Array(await new Response(plain).arrayBuffer());
    expect(bytes.length).toBe(input.uploadMetadata.size);
    expect(new TextDecoder().decode(bytes).trimEnd()).toBe(input.noteDocument);
  });
});

describe.each(SUITES)("the $name suite", ({ suite, vaultLength, encLength, linkLength }) => {
  describe("createFileRequest", () => {
    it("should create a request whose vault opens with the inbox secret", async () => {
      const { request, key } = await freshRequest(suite);
      expect(request.local.inboxSecret.length).toBe(32);
      expect(request.local.link.linkSecret.length).toBe(32);
      expect(request.local.link.suite).toBe(suite);
      expect(request.server.suite).toBe(suite);
      expect(request.server.vault.length).toBe(vaultLength);
      expect(REQUEST_VAULT_LENGTH[suite]).toBe(vaultLength);
      expect(key.suite).toBe(suite);
      expect(key.link).toEqual(request.local.link);
      const { briefKey } = await deriveLinkKeys(key.link);
      expect(await decryptRequestBrief(request.server.brief, briefKey)).toEqual(PLAIN_BRIEF);
    });

    it("should hand the server only the vault, the tokens and the brief", async () => {
      const { request } = await freshRequest(suite, { title: "Tax documents" });
      expect(Object.keys(request.server).sort()).toEqual([
        "brief",
        "inboxAuthToken",
        "inboxOwnerToken",
        "sealedKey",
        "suite",
        "uploadToken",
        "vault",
        "vaultNonce",
      ]);
      const sent = JSON.stringify(request.server, (_key, value: unknown) =>
        value instanceof Uint8Array ? toHex(value) : value,
      );
      for (const secret of [
        request.local.inboxSecret,
        request.local.link.linkSecret,
        reference(request.local.link),
        (await recipientOf(request)).publicKey,
      ]) {
        expect(sent).not.toContain(toHex(secret));
      }
    });

    it("should hand out the tokens the server checks", async () => {
      const { request } = await freshRequest(suite);
      const inbox = await deriveInboxKeys(request.local.inboxSecret);
      const link = await deriveLinkKeys(request.local.link);
      expect(request.server.inboxAuthToken).toEqual(inbox.inboxAuthToken);
      expect(request.server.inboxOwnerToken).toEqual(inbox.inboxOwnerToken);
      expect(request.server.uploadToken).toEqual(link.uploadToken);
    });

    it("should encrypt the brief for the upload link", async () => {
      const brief: RequestBrief = {
        title: "Unterlagen 2026",
        asks: ["files", "note"],
        template: { v: 1, blocks: [{ type: "password", entries: [{ label: "PIN", value: "" }] }] },
      };
      const { request, key } = await freshRequest(suite, brief);
      const { briefKey } = await deriveLinkKeys(key.link);
      expect(await decryptRequestBrief(request.server.brief, briefKey)).toEqual(brief);
    });

    it("should refuse a brief it cannot write", async () => {
      await expect(create(suite, { asks: [] })).rejects.toThrow("at least one");
      await expect(
        create(suite, { title: "a".repeat(REQUEST_TITLE_MAX_BYTES + 1) }),
      ).rejects.toThrow(`Title must be at most ${REQUEST_TITLE_MAX_BYTES} bytes`);
    });

    it("should never hand out an exportable key", async () => {
      const { key } = await freshRequest(suite);
      if (key.suite === REQUEST_SUITE_P256) {
        expect(key.privateKey.extractable).toBe(false);
        await expect(crypto.subtle.exportKey("jwk", key.privateKey)).rejects.toThrow();
      }
      const { inboxKey } = await deriveInboxKeys(randomBytes(32));
      const { briefKey, sealKey } = await deriveLinkKeys(key.link);
      expect(inboxKey.extractable).toBe(false);
      expect(briefKey.extractable).toBe(false);
      expect(sealKey.extractable).toBe(false);
    });

    it("should make every request different", async () => {
      const a = (await freshRequest(suite)).request;
      const b = (await freshRequest(suite)).request;
      expect(toHex(reference(a.local.link))).not.toBe(toHex(reference(b.local.link)));
      expect(toHex(a.local.inboxSecret)).not.toBe(toHex(b.local.inboxSecret));
      expect(toHex(a.server.vaultNonce)).not.toBe(toHex(b.server.vaultNonce));
    });
  });

  describe("openRequestKey", () => {
    it("should reject the wrong inbox secret", async () => {
      const { request } = await freshRequest(suite);
      const { inboxKey } = await deriveInboxKeys(randomBytes(32));
      await expect(
        openRequestKey(
          request.server.vault,
          request.server.vaultNonce,
          inboxKey,
          request.server.brief,
          loadKem,
        ),
      ).rejects.toThrow();
    });

    it("should reject a brief the server swapped or changed", async () => {
      const { request } = await freshRequest(suite, { title: "Tax documents" });
      const other = await create(suite, { title: "Upload your ID here" });
      const { vault, vaultNonce, brief } = request.server;
      const { inboxKey } = await deriveInboxKeys(request.local.inboxSecret);
      await expect(
        openRequestKey(vault, vaultNonce, inboxKey, brief, loadKem),
      ).resolves.toBeTruthy();
      await expect(
        openRequestKey(vault, vaultNonce, inboxKey, other.server.brief, loadKem),
      ).rejects.toThrow();
      const flippedBrief = { ciphertext: flipped(brief.ciphertext), nonce: brief.nonce };
      await expect(
        openRequestKey(vault, vaultNonce, inboxKey, flippedBrief, loadKem),
      ).rejects.toThrow();
      const otherNonce = { ciphertext: brief.ciphertext, nonce: randomBytes(12) };
      await expect(
        openRequestKey(vault, vaultNonce, inboxKey, otherNonce, loadKem),
      ).rejects.toThrow();
      // The same bytes split another way hash the same, so the split is checked first.
      const moved = {
        ciphertext: concatBytes(brief.nonce.subarray(11), brief.ciphertext),
        nonce: brief.nonce.subarray(0, 11),
      };
      await expect(openRequestKey(vault, vaultNonce, inboxKey, moved, loadKem)).rejects.toThrow(
        "Brief nonce must be exactly 12 bytes",
      );
      const unpadded = { ciphertext: brief.ciphertext.subarray(1), nonce: brief.nonce };
      await expect(openRequestKey(vault, vaultNonce, inboxKey, unpadded, loadKem)).rejects.toThrow(
        "Brief has the wrong length",
      );
    });

    it("should reject a changed vault or nonce, or one of the wrong length", async () => {
      const { request } = await freshRequest(suite);
      const { vault, vaultNonce, brief } = request.server;
      const { inboxKey } = await deriveInboxKeys(request.local.inboxSecret);
      await expect(
        openRequestKey(vault, vaultNonce, inboxKey, brief, loadKem),
      ).resolves.toBeTruthy();
      await expect(
        openRequestKey(flipped(vault), vaultNonce, inboxKey, brief, loadKem),
      ).rejects.toThrow();
      await expect(
        openRequestKey(flipped(vault, vault.length - 1), vaultNonce, inboxKey, brief, loadKem),
      ).rejects.toThrow();
      await expect(
        openRequestKey(vault, flipped(vaultNonce), inboxKey, brief, loadKem),
      ).rejects.toThrow();
      await expect(
        openRequestKey(vault, vaultNonce.slice(0, 11), inboxKey, brief, loadKem),
      ).rejects.toThrow("Vault nonce must be exactly 12 bytes");
      await expect(
        openRequestKey(vault.slice(1), vaultNonce, inboxKey, brief, loadKem),
      ).rejects.toThrow();
    });
  });

  describe("wrapFileSecret and unwrapFileSecret", () => {
    it("should round-trip a file secret", async () => {
      const { request, key } = await freshRequest(suite);
      const fileSecret = generateSecret();
      const wrapped = await wrapFileSecret(
        await recipientOf(request),
        requestId,
        uploadId,
        fileSecret,
        loadKem,
      );
      expect(wrapped.enc.length).toBe(encLength);
      expect(WRAP_ENC_LENGTH[suite]).toBe(encLength);
      expect(wrapped.ciphertext.length).toBe(WRAP_CIPHERTEXT_LENGTH);
      expect(await unwrapFileSecret(key, requestId, uploadId, wrapped)).toEqual(fileSecret);
    });

    it("should bind the wrap to its request and upload", async () => {
      const { request, key } = await freshRequest(suite);
      const wrapped = await wrapFileSecret(
        await recipientOf(request),
        requestId,
        uploadId,
        generateSecret(),
        loadKem,
      );
      await expect(unwrapFileSecret(key, crypto.randomUUID(), uploadId, wrapped)).rejects.toThrow();
      await expect(
        unwrapFileSecret(key, requestId, crypto.randomUUID(), wrapped),
      ).rejects.toThrow();
      // The same IDs in upper case are the same 16 bytes and still open.
      await expect(
        unwrapFileSecret(key, requestId.toUpperCase(), uploadId.toUpperCase(), wrapped),
      ).resolves.toHaveLength(32);
    });

    it("should not open with the key of another request", async () => {
      const { request } = await freshRequest(suite);
      const other = await freshRequest(suite);
      const wrapped = await wrapFileSecret(
        await recipientOf(request),
        requestId,
        uploadId,
        generateSecret(),
        loadKem,
      );
      await expect(unwrapFileSecret(other.key, requestId, uploadId, wrapped)).rejects.toThrow();
    });

    it("should reject a changed or negated enc and a changed ciphertext", async () => {
      const { request, key } = await freshRequest(suite);
      const wrapped = await wrapFileSecret(
        await recipientOf(request),
        requestId,
        uploadId,
        generateSecret(),
        loadKem,
      );
      const variants: WrappedFileSecret[] = [
        // The negated P-256 point yields the same ECDH output, so only the binding refuses it.
        ...(suite === REQUEST_SUITE_P256
          ? [{ enc: negate(wrapped.enc), ciphertext: wrapped.ciphertext }]
          : []),
        // The first byte of the ML-KEM half, the last of the curve point.
        { enc: flipped(wrapped.enc), ciphertext: wrapped.ciphertext },
        { enc: flipped(wrapped.enc, encLength - 1), ciphertext: wrapped.ciphertext },
        { enc: wrapped.enc, ciphertext: flipped(wrapped.ciphertext) },
        { enc: wrapped.enc, ciphertext: flipped(wrapped.ciphertext, 47) },
      ];
      for (const variant of variants) {
        await expect(unwrapFileSecret(key, requestId, uploadId, variant)).rejects.toThrow();
      }
    });

    it("should check the lengths and the inputs", async () => {
      const { request, key } = await freshRequest(suite);
      const pk = await recipientOf(request);
      const wrapped = await wrapFileSecret(pk, requestId, uploadId, generateSecret(), loadKem);
      const shortEnc = { enc: wrapped.enc.slice(1), ciphertext: wrapped.ciphertext };
      const shortCiphertext = { enc: wrapped.enc, ciphertext: wrapped.ciphertext.slice(1) };
      await expect(unwrapFileSecret(key, requestId, uploadId, shortEnc)).rejects.toThrow(
        `exactly ${encLength} bytes`,
      );
      await expect(unwrapFileSecret(key, requestId, uploadId, shortCiphertext)).rejects.toThrow(
        "exactly 48 bytes",
      );
      await expect(
        wrapFileSecret(pk, requestId, uploadId, randomBytes(16), loadKem),
      ).rejects.toThrow("File secret must be exactly 32 bytes");
      await expect(
        wrapFileSecret(pk, "not-a-uuid", uploadId, generateSecret(), loadKem),
      ).rejects.toThrow("ID must be a UUID");
      await expect(
        wrapFileSecret(pk, requestId, `${uploadId}0`, generateSecret(), loadKem),
      ).rejects.toThrow("ID must be a UUID");
      await expect(
        wrapFileSecret(pk, requestId, `0${uploadId}`, generateSecret(), loadKem),
      ).rejects.toThrow("ID must be a UUID");
    });
  });

  describe("request key derivation", () => {
    it("should be deterministic", async () => {
      const secret = randomBytes(32);
      const { link: made } = (await create(suite)).local;
      const a = await deriveInboxKeys(secret);
      const b = await deriveInboxKeys(secret);
      expect(a.inboxAuthToken).toEqual(b.inboxAuthToken);
      expect(a.inboxOwnerToken).toEqual(b.inboxOwnerToken);
      expect((await deriveLinkKeys(made)).uploadToken).toEqual(
        (await deriveLinkKeys(made)).uploadToken,
      );
    });

    it("should keep every token apart, also from the tokens of a file with the same secret", async () => {
      const secret = randomBytes(32);
      const salt = randomBytes(32);
      const { link: made } = (await create(suite)).local;
      const inbox = await deriveInboxKeys(secret);
      const link = await deriveLinkKeys(withSecret(made, secret));
      const fileKeys = await deriveKeys(secret, salt);
      const tokens = [
        inbox.inboxAuthToken,
        inbox.inboxOwnerToken,
        link.uploadToken,
        await computeAuthToken(fileKeys.authKey),
        await computeOwnerToken(secret, salt),
      ].map(toHex);
      expect(new Set(tokens).size).toBe(tokens.length);
    });

    it("should keep the AES keys apart, also from the keys of a file with the same secret", async () => {
      const secret = randomBytes(32);
      const { link: made } = (await create(suite)).local;
      const { inboxKey } = await deriveInboxKeys(secret);
      const { briefKey } = await deriveLinkKeys(withSecret(made, secret));
      const { metaKey } = await deriveKeys(secret, randomBytes(32));
      const brief = await encryptRequestBrief(PLAIN_BRIEF, briefKey);
      await expect(decryptRequestBrief(brief, inboxKey)).rejects.toThrow();
      const metadata = await encryptMetadata(
        { type: "single", name: "a", size: 1, mimeType: "text/plain" },
        metaKey,
      );
      await expect(decryptMetadata(metadata.ciphertext, metadata.iv, briefKey)).rejects.toThrow();
    });

    it("should bind the upload token and the brief key to the public key", async () => {
      const linkSecret = randomBytes(32);
      const a = (await create(suite)).local.link;
      const b = (await create(suite)).local.link;
      const keysA = await deriveLinkKeys(withSecret(a, linkSecret));
      const keysB = await deriveLinkKeys(withSecret(b, linkSecret));
      expect(toHex(keysA.uploadToken)).not.toBe(toHex(keysB.uploadToken));
      const brief = await encryptRequestBrief(PLAIN_BRIEF, keysA.briefKey);
      await expect(decryptRequestBrief(brief, keysB.briefKey)).rejects.toThrow();
    });

    it("should reject secrets and keys of the wrong form", async () => {
      const { link: made } = (await create(suite)).local;
      await expect(deriveInboxKeys(randomBytes(31))).rejects.toThrow(
        "Inbox secret must be exactly 32 bytes",
      );
      await expect(deriveLinkKeys(withSecret(made, randomBytes(33)))).rejects.toThrow(
        "Link secret must be exactly 32 bytes",
      );
      const broken: RequestLink =
        made.suite === REQUEST_SUITE_P256
          ? { ...made, publicKey: made.publicKey.slice(1) }
          : { ...made, keyHash: made.keyHash.slice(1) };
      await expect(deriveLinkKeys(broken)).rejects.toThrow(
        suite === REQUEST_SUITE_P256
          ? "uncompressed P-256 point"
          : "Key hash must be exactly 32 bytes",
      );
      expect(() => encodeUploadFragment(broken)).toThrow();
    });
  });

  describe("request briefs", () => {
    async function briefKey() {
      const { link: made } = (await create(suite)).local;
      return (await deriveLinkKeys(made)).briefKey;
    }

    it("should round-trip a brief and bring it into one form", async () => {
      const key = await briefKey();
      const roundTrip = async (brief: RequestBrief) =>
        decryptRequestBrief(await encryptRequestBrief(brief, key), key);
      expect(
        await roundTrip({ title: "Steuerunterlagen 2026 ✓", asks: ["note"], template: {} }),
      ).toEqual({ title: "Steuerunterlagen 2026 ✓", asks: ["note"], template: {} });
      expect(await roundTrip({ title: "", asks: ["note", "files"], template: null })).toEqual({
        title: null,
        asks: ["files", "note"],
        template: null,
      });
      const limit = "a".repeat(REQUEST_TITLE_MAX_BYTES);
      expect((await roundTrip({ ...PLAIN_BRIEF, title: limit })).title).toBe(limit);
    });

    it("should pad a brief to whole blocks, so its length tells little", async () => {
      const key = await briefKey();
      const small = await encryptRequestBrief(PLAIN_BRIEF, key);
      const titled = await encryptRequestBrief({ ...PLAIN_BRIEF, title: "x".repeat(200) }, key);
      expect(small.ciphertext.length).toBe(REQUEST_BRIEF_BLOCK + 16);
      expect(titled.ciphertext.length).toBe(REQUEST_BRIEF_BLOCK + 16);
      const big = await encryptRequestBrief(
        { title: null, asks: ["note"], template: { text: "x".repeat(REQUEST_BRIEF_BLOCK * 2) } },
        key,
      );
      expect(big.ciphertext.length).toBe(3 * REQUEST_BRIEF_BLOCK + 16);
    });

    it("should refuse to write a brief it would not read", async () => {
      const key = await briefKey();
      const refused = (brief: unknown) =>
        expect(encryptRequestBrief(brief as RequestBrief, key)).rejects.toThrow();
      await refused({ ...PLAIN_BRIEF, title: "ä".repeat(REQUEST_TITLE_MAX_BYTES / 2 + 1) });
      await refused({ ...PLAIN_BRIEF, title: 5 });
      await refused({ ...PLAIN_BRIEF, asks: [] });
      await refused({ ...PLAIN_BRIEF, asks: ["files", "files"] });
      await refused({ ...PLAIN_BRIEF, asks: ["links"] });
      await refused({ ...PLAIN_BRIEF, asks: "files" });
      await refused({ ...PLAIN_BRIEF, template: [] });
      await refused({ ...PLAIN_BRIEF, template: "template" });
      await expect(
        encryptRequestBrief(
          { title: null, asks: ["note"], template: { text: "x".repeat(REQUEST_BRIEF_MAX_BYTES) } },
          key,
        ),
      ).rejects.toThrow(`at most ${REQUEST_BRIEF_MAX_BYTES} bytes`);
    });

    it("should take a brief that fills the largest size exactly", async () => {
      const key = await briefKey();
      const asBrief = (text: string): RequestBrief => ({
        title: null,
        asks: ["note"],
        template: { text },
      });
      // The JSON a brief is written as, with an empty text, then a text that fills the rest.
      const overhead = JSON.stringify({ v: 1, ...asBrief("") }).length;
      const full = asBrief("x".repeat(REQUEST_BRIEF_MAX_BYTES - overhead));
      const brief = await encryptRequestBrief(full, key);
      expect(brief.ciphertext.length).toBe(REQUEST_BRIEF_MAX_CIPHERTEXT_LENGTH);
      expect(await decryptRequestBrief(brief, key)).toEqual(full);
      await expect(
        encryptRequestBrief(asBrief("x".repeat(REQUEST_BRIEF_MAX_BYTES - overhead + 1)), key),
      ).rejects.toThrow(`at most ${REQUEST_BRIEF_MAX_BYTES} bytes`);
    });

    it("should leave out a template when no note is asked for", async () => {
      const key = await briefKey();
      const brief = await encryptRequestBrief(
        { ...PLAIN_BRIEF, template: { v: 1, blocks: [] } },
        key,
      );
      expect(await decryptRequestBrief(brief, key)).toEqual(PLAIN_BRIEF);
    });

    it("should reject a changed brief, a wrong key or nonce, and one of the wrong length", async () => {
      const key = await briefKey();
      const other = await briefKey();
      const brief = await encryptRequestBrief(PLAIN_BRIEF, key);
      await expect(
        decryptRequestBrief({ ...brief, ciphertext: flipped(brief.ciphertext) }, key),
      ).rejects.toThrow();
      await expect(decryptRequestBrief(brief, other)).rejects.toThrow();
      await expect(
        decryptRequestBrief({ ...brief, nonce: brief.nonce.slice(1) }, key),
      ).rejects.toThrow("Brief nonce must be exactly 12 bytes");
      for (const length of [
        REQUEST_BRIEF_BLOCK + 15,
        REQUEST_BRIEF_BLOCK + 17,
        REQUEST_BRIEF_MAX_BYTES + 17,
        // Whole blocks, but none at all or one more than a brief may have.
        16,
        REQUEST_BRIEF_MAX_BYTES + REQUEST_BRIEF_BLOCK + 16,
      ]) {
        await expect(
          decryptRequestBrief({ ciphertext: randomBytes(length), nonce: brief.nonce }, key),
        ).rejects.toThrow("Brief has the wrong length");
      }
    });

    it("should read only a brief of this version, whatever the key opens", async () => {
      const key = await briefKey();
      const read = async (text: string) => decryptRequestBrief(await rawBrief(key, text), key);
      await expect(read("not json")).rejects.toThrow("Not a valid request brief");
      await expect(read("[1]")).rejects.toThrow("Unsupported request brief");
      await expect(read('{"v":2,"asks":["files"]}')).rejects.toThrow("Unsupported request brief");
      await expect(read('{"v":1,"title":7,"asks":["files"]}')).rejects.toThrow(
        "Not a valid request brief",
      );
      await expect(read('{"v":1,"asks":["x"]}')).rejects.toThrow("Not a valid request brief");
      await expect(read('{"v":1,"asks":"files"}')).rejects.toThrow("Not a valid request brief");
      await expect(read('{"v":1,"asks":["note"],"template":[1]}')).rejects.toThrow(
        "Not a valid request brief",
      );
      // Missing fields, and fields and asks a later addition brings, are left out.
      expect(await read('{"v":1,"asks":["files"],"extra":true}')).toEqual(PLAIN_BRIEF);
      expect(await read('{"v":1,"asks":["links","files"]}')).toEqual(PLAIN_BRIEF);
    });
  });

  describe("upload fragments", () => {
    it("should round-trip the key or its hash and the link secret", async () => {
      const { local } = await create(suite);
      const fragment = encodeUploadFragment(local.link);
      expect(fragment).toHaveLength(linkLength);
      expect(await decodeUploadFragment(fragment)).toEqual(local.link);
    });

    it("should reject anything but the exact format", async () => {
      const { link } = (await create(suite)).local;
      const bytes = new Uint8Array([suite, ...reference(link), ...link.linkSecret]);
      const other = suite === REQUEST_SUITE_P256 ? REQUEST_SUITE_HYBRID : REQUEST_SUITE_P256;
      const invalid = [
        toBase64url(bytes.slice(0, -1)),
        toBase64url(new Uint8Array([0x10, ...bytes.slice(1)])),
        toBase64url(new Uint8Array([0x00, ...bytes.slice(1)])),
        toBase64url(new Uint8Array([other, ...bytes.slice(1)])),
        toBase64url(new Uint8Array([...bytes, 0])),
        `${toBase64url(bytes)}==`,
        "not base64url!",
      ];
      if (suite === REQUEST_SUITE_P256) {
        // No uncompressed point, and a point off the curve.
        invalid.push(toBase64url(flipped(bytes, 1)), toBase64url(flipped(bytes, 65)));
      }
      for (const fragment of invalid) {
        await expect(decodeUploadFragment(fragment)).rejects.toThrow("Not a valid upload link");
      }
      expect(() => encodeUploadFragment(withSecret(link, link.linkSecret.slice(1)))).toThrow(
        "Link secret must be exactly 32 bytes",
      );
    });

    it("should reject a non-canonical spelling of the same bytes", async () => {
      const fragment = encodeUploadFragment((await create(suite)).local.link);
      // 98 and 65 bytes end in a 2-byte group, whose last character carries 2 unused bits.
      const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
      const last = alphabet.indexOf(fragment.at(-1)!);
      const alias = fragment.slice(0, -1) + alphabet[last ^ 0x01];
      await expect(decodeUploadFragment(alias)).rejects.toThrow("Not a valid upload link");
    });
  });
});

describe("inbox fragments", () => {
  it("should round-trip with and without a password salt", () => {
    const secret = randomBytes(32);
    const salt = randomBytes(16);
    expect(decodeInboxFragment(encodeInboxFragment(secret))).toEqual({
      secret,
      passwordSalt: null,
    });
    expect(decodeInboxFragment(encodeInboxFragment(secret, salt))).toEqual({
      secret,
      passwordSalt: salt,
    });
  });

  it("should put a password on the inbox and take it off again", async () => {
    const { local } = await create(REQUEST_SUITE_HYBRID);
    const salt = randomBytes(16);
    const fragment = encodeInboxFragment(
      await applyInboxPassword(local.inboxSecret, "correct horse", salt, fakeArgon2),
      salt,
    );
    const decoded = decodeInboxFragment(fragment);
    expect(decoded.passwordSalt).toEqual(salt);
    expect(decoded.secret).not.toEqual(local.inboxSecret);
    expect(await applyInboxPassword(decoded.secret, "correct horse", salt, fakeArgon2)).toEqual(
      local.inboxSecret,
    );
    expect(await applyInboxPassword(decoded.secret, "wrong horse", salt, fakeArgon2)).not.toEqual(
      local.inboxSecret,
    );
  });

  it("should derive the inbox password with its own frozen Argon2id parameters", async () => {
    const spy = vi.fn(fakeArgon2);
    await applyInboxPassword(randomBytes(32), "pw", randomBytes(16), spy);
    expect(spy).toHaveBeenCalledWith(encodeUtf8("pw"), expect.any(Uint8Array), {
      memory: 65_536,
      iterations: 3,
      parallelism: 1,
      hashLength: 32,
    });
    expect(INBOX_PASSWORD_ARGON2).toEqual({ memory: 65_536, iterations: 3, parallelism: 1 });
  });

  it("should refuse an inbox password on anything but the exact secret and salt", async () => {
    await expect(
      applyInboxPassword(randomBytes(31), "pw", randomBytes(16), fakeArgon2),
    ).rejects.toThrow("Inbox secret must be exactly 32 bytes");
    await expect(
      applyInboxPassword(randomBytes(32), "pw", randomBytes(8), fakeArgon2),
    ).rejects.toThrow("Password salt must be exactly 16 bytes");
    await expect(
      applyInboxPassword(randomBytes(32), "", randomBytes(16), fakeArgon2),
    ).rejects.toThrow("Password must not be empty");
  });

  it("should reject anything but the exact format", () => {
    const secret = randomBytes(32);
    const invalid = [
      toBase64url(new Uint8Array([0x02, ...secret])),
      toBase64url(new Uint8Array([0x01, ...secret.slice(1)])),
      toBase64url(new Uint8Array([0x01, ...secret, ...randomBytes(8)])),
      `${encodeInboxFragment(secret)}=`,
      "!",
    ];
    for (const fragment of invalid) {
      expect(() => decodeInboxFragment(fragment)).toThrow("Not a valid inbox link");
    }
    expect(() => encodeInboxFragment(secret.slice(1))).toThrow(
      "Inbox secret must be exactly 32 bytes",
    );
    expect(() => encodeInboxFragment(secret, randomBytes(8))).toThrow(
      "Password salt must be exactly 16 bytes",
    );
  });
});
