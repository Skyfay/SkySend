import { describe, expect, it, vi } from "vitest";
import {
  concatBytes,
  createFileRequest,
  decodeUploadFragment,
  decryptRequestBrief,
  deriveInboxKeys,
  deriveLinkKeys,
  encodeUploadFragment,
  encodeUtf8,
  generateSecret,
  openRecipient,
  openRequestKey,
  randomBytes,
  toBase64url,
  unwrapFileSecret,
  wrapFileSecret,
  NEW_REQUEST_SUITE,
  READABLE_REQUEST_SUITES,
  REQUEST_SEALED_KEY_LENGTH,
  REQUEST_SUITE_HYBRID,
  REQUEST_SUITE_P256,
  type NewFileRequest,
  type RequestLink,
} from "../src/index.js";
import { readableSuite } from "../src/request-suites.js";
import { asBytes } from "../src/util.js";
import { flipped, fromHex, hybridKem, noKem, toHex } from "./helpers.js";
import fixture from "./fixtures/file-request-hybrid.json";

const loadKem = () => hybridKem;
const hybrid = () => createFileRequest({}, loadKem, REQUEST_SUITE_HYBRID);

function hybridLink(request: NewFileRequest) {
  const { link } = request.local;
  if (link.suite !== REQUEST_SUITE_HYBRID) throw new Error("Not a hybrid request");
  return link;
}

/** Seals bytes with a key of the link the way the public key is sealed. */
async function seal(key: CryptoKey, plaintext: Uint8Array, aad: string | Uint8Array) {
  const nonce = randomBytes(12);
  const additionalData = asBytes(typeof aad === "string" ? encodeUtf8(aad) : aad);
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: asBytes(nonce), additionalData },
    key,
    asBytes(plaintext),
  );
  return { ciphertext: new Uint8Array(sealed), nonce };
}

describe("which suites are in use", () => {
  it("should make new requests with the suite of the switch", async () => {
    const request = await createFileRequest({}, loadKem);
    expect(request.server.suite).toBe(NEW_REQUEST_SUITE);
    expect(request.local.link.suite).toBe(NEW_REQUEST_SUITE);
    expect(READABLE_REQUEST_SUITES).toContain(NEW_REQUEST_SUITE);
  });

  it("should never fall back to P-256 when the hybrid KEM does not load", async () => {
    await expect(createFileRequest({}, noKem, REQUEST_SUITE_HYBRID)).rejects.toThrow(
      "The hybrid KEM was loaded",
    );
  });

  it("should tell a later suite, a retired one and none at all apart", () => {
    expect(readableSuite(1)).toBe(REQUEST_SUITE_P256);
    expect(readableSuite(2)).toBe(REQUEST_SUITE_HYBRID);
    expect(() => readableSuite(3)).toThrow(expect.objectContaining({ reason: "newer" }));
    expect(() => readableSuite(0x0f)).toThrow(expect.objectContaining({ reason: "newer" }));
    for (const byte of [undefined, 0, 0x10, 0xff]) {
      expect(() => readableSuite(byte)).toThrow("Not a request suite");
    }
    const withoutP256 = [REQUEST_SUITE_HYBRID] as const;
    expect(readableSuite(2, withoutP256)).toBe(REQUEST_SUITE_HYBRID);
    expect(() => readableSuite(1, withoutP256)).toThrow(
      expect.objectContaining({ reason: "retired" }),
    );
    expect(() => readableSuite(2, [REQUEST_SUITE_P256])).toThrow(
      expect.objectContaining({ reason: "retired" }),
    );
  });

  it("should say that a link of a later suite needs an update", async () => {
    const later = toBase64url(concatBytes(new Uint8Array([0x03]), randomBytes(64)));
    await expect(decodeUploadFragment(later)).rejects.toMatchObject({ reason: "newer" });
    const longer = toBase64url(concatBytes(new Uint8Array([0x0f]), randomBytes(200)));
    await expect(decodeUploadFragment(longer)).rejects.toMatchObject({ reason: "newer" });
    // Too short to hold a secret and a key, so this is a broken link.
    const short = toBase64url(concatBytes(new Uint8Array([0x03]), randomBytes(63)));
    await expect(decodeUploadFragment(short)).rejects.toThrow("Not a valid upload link");
  });

  it("should open no P-256 link and no P-256 vault once the suite is retired", async () => {
    vi.resetModules();
    vi.doMock("../src/request-suites.js", async (original) => {
      const actual = await original<typeof import("../src/request-suites.js")>();
      return {
        ...actual,
        readableSuite: (byte: number | undefined) =>
          actual.readableSuite(byte, [REQUEST_SUITE_HYBRID]),
      };
    });
    try {
      const later = await import("../src/request.js");
      const open = async (request: NewFileRequest) => {
        const { inboxKey } = await deriveInboxKeys(request.local.inboxSecret);
        const { vault, vaultNonce, brief } = request.server;
        return later.openRequestKey(vault, vaultNonce, inboxKey, brief, loadKem);
      };
      const old = await createFileRequest({}, noKem, REQUEST_SUITE_P256);
      await expect(
        later.decodeUploadFragment(encodeUploadFragment(old.local.link)),
      ).rejects.toMatchObject({ reason: "retired" });
      await expect(open(old)).rejects.toMatchObject({ reason: "retired" });
      const current = await hybrid();
      await expect(
        later.decodeUploadFragment(encodeUploadFragment(current.local.link)),
      ).resolves.toEqual(current.local.link);
      await expect(open(current)).resolves.toMatchObject({ suite: REQUEST_SUITE_HYBRID });
    } finally {
      vi.doUnmock("../src/request-suites.js");
      vi.resetModules();
    }
  });
});

describe("openRecipient", () => {
  it("should hand out the key that belongs to the link", async () => {
    const request = await hybrid();
    const link = hybridLink(request);
    const { sealKey } = await deriveLinkKeys(link);
    const sealed = request.server.sealedKey!;
    expect(sealed.ciphertext.length).toBe(REQUEST_SEALED_KEY_LENGTH);
    const recipient = await openRecipient(link, sealKey, sealed);
    expect(recipient.suite).toBe(REQUEST_SUITE_HYBRID);
    expect(recipient.publicKey.length).toBe(1665);
  });

  it("should refuse a key of the server, also one sealed with the right key", async () => {
    // Everyone with the link can seal a key, so a server that works with one of them gets this far.
    const request = await hybrid();
    const link = hybridLink(request);
    const { sealKey } = await deriveLinkKeys(link);
    const evil = await seal(
      sealKey,
      hybridKem.publicKey(randomBytes(32)),
      "skysend-request-key-v2",
    );
    await expect(openRecipient(link, sealKey, evil)).rejects.toThrow(
      "The public key does not belong to this link",
    );
  });

  it("should refuse a missing, changed or foreign key", async () => {
    const request = await hybrid();
    const other = await hybrid();
    const link = hybridLink(request);
    const { sealKey } = await deriveLinkKeys(link);
    const { ciphertext, nonce } = request.server.sealedKey!;
    await expect(openRecipient(link, sealKey, null)).rejects.toThrow(
      "The request has no public key",
    );
    await expect(openRecipient(link, sealKey, other.server.sealedKey)).rejects.toThrow();
    await expect(
      openRecipient(link, sealKey, { ciphertext: flipped(ciphertext, 1000), nonce }),
    ).rejects.toThrow();
    await expect(
      openRecipient(link, sealKey, { ciphertext, nonce: flipped(nonce) }),
    ).rejects.toThrow();
    await expect(
      openRecipient(link, sealKey, { ciphertext: ciphertext.slice(1), nonce }),
    ).rejects.toThrow("Sealed key must be exactly 1681 bytes");
    await expect(
      openRecipient(link, sealKey, { ciphertext, nonce: nonce.slice(1) }),
    ).rejects.toThrow("Key nonce must be exactly 12 bytes");
  });

  it("should compare the whole hash", async () => {
    const request = await hybrid();
    const link = hybridLink(request);
    const { sealKey } = await deriveLinkKeys(link);
    for (const index of [0, 15, 31]) {
      const changed: RequestLink = { ...link, keyHash: flipped(link.keyHash, index) };
      await expect(openRecipient(changed, sealKey, request.server.sealedKey)).rejects.toThrow(
        "The public key does not belong to this link",
      );
    }
  });

  it("should take the key of a P-256 request from the link, whatever the server says", async () => {
    const request = await createFileRequest({}, noKem, REQUEST_SUITE_P256);
    const { link } = request.local;
    if (link.suite !== REQUEST_SUITE_P256) throw new Error("Not a P-256 request");
    expect(request.server.sealedKey).toBeNull();
    const { sealKey } = await deriveLinkKeys(link);
    const fromServer = (await hybrid()).server.sealedKey;
    expect(await openRecipient(link, sealKey, fromServer)).toEqual({
      suite: REQUEST_SUITE_P256,
      publicKey: link.publicKey,
    });
  });
});

describe("vaults of both suites", () => {
  /** Seals any vault plaintext for the brief of a request and opens it. */
  async function openSealed(request: NewFileRequest, plaintext: Uint8Array) {
    const { inboxKey } = await deriveInboxKeys(request.local.inboxSecret);
    const { brief } = request.server;
    const digest = await crypto.subtle.digest(
      "SHA-256",
      asBytes(concatBytes(brief.nonce, brief.ciphertext)),
    );
    // The AAD as the vault documents it.
    const aad = concatBytes(encodeUtf8("skysend-inbox-privkey-v1"), new Uint8Array(digest));
    const { ciphertext, nonce } = await seal(inboxKey, plaintext, aad);
    return openRequestKey(ciphertext, nonce, inboxKey, brief, loadKem);
  }

  it("should refuse a P-256 vault with a broken key", async () => {
    const request = await createFileRequest({}, noKem, REQUEST_SUITE_P256);
    const { link } = request.local;
    if (link.suite !== REQUEST_SUITE_P256) throw new Error("Not a P-256 request");
    const body = [...link.publicKey, ...link.linkSecret, ...randomBytes(32)];
    const brokenPoint = new Uint8Array([0x01, 0x05, ...body.slice(1)]);
    await expect(openSealed(request, brokenPoint)).rejects.toThrow("uncompressed P-256 point");
    // A scalar that does not belong to the public key.
    await expect(openSealed(request, new Uint8Array([0x01, ...body]))).rejects.toThrow();
    // The suite byte decides the length, so neither suite reads the vault of the other.
    await expect(openSealed(request, new Uint8Array([0x02, ...body]))).rejects.toThrow(
      "Vault must be exactly 113 bytes",
    );
  });

  it("should refuse a hybrid vault whose seed does not belong to its link", async () => {
    const request = await hybrid();
    const link = hybridLink(request);
    const body = [...link.keyHash, ...link.linkSecret, ...randomBytes(32)];
    await expect(openSealed(request, new Uint8Array([0x02, ...body]))).rejects.toThrow(
      "The vault holds another key than its link",
    );
    await expect(openSealed(request, new Uint8Array([0x01, ...body]))).rejects.toThrow(
      "Vault must be exactly 146 bytes",
    );
    await expect(openSealed(request, new Uint8Array([0x03, ...body]))).rejects.toMatchObject({
      reason: "newer",
    });
    await expect(openSealed(request, new Uint8Array(0))).rejects.toThrow("Not a request suite");
  });

  it("should not open a wrap of the other suite", async () => {
    const requestId = crypto.randomUUID();
    const uploadId = crypto.randomUUID();
    const request = await hybrid();
    const link = hybridLink(request);
    const { inboxKey } = await deriveInboxKeys(request.local.inboxSecret);
    const { vault, vaultNonce, brief } = request.server;
    const key = await openRequestKey(vault, vaultNonce, inboxKey, brief, loadKem);
    const old = await createFileRequest({}, noKem, REQUEST_SUITE_P256);
    const oldKeys = await deriveLinkKeys(old.local.link);
    const wrapped = await wrapFileSecret(
      await openRecipient(old.local.link, oldKeys.sealKey, null),
      requestId,
      uploadId,
      generateSecret(),
      noKem,
    );
    await expect(unwrapFileSecret(key, requestId, uploadId, wrapped)).rejects.toThrow(
      "Wrapped key enc must be exactly 1665 bytes",
    );
    expect(link.suite).toBe(REQUEST_SUITE_HYBRID);
  });
});

describe("the frozen hybrid request fixture", () => {
  const { inputs, outputs } = fixture;
  const link: RequestLink = {
    suite: REQUEST_SUITE_HYBRID,
    keyHash: fromHex(outputs.keyHash),
    linkSecret: fromHex(inputs.linkSecret),
  };
  const brief = { ciphertext: fromHex(outputs.briefCiphertext), nonce: fromHex(inputs.briefNonce) };

  it("should derive the frozen token, link and key hash", async () => {
    expect(encodeUploadFragment(link)).toBe(outputs.uploadFragment);
    expect(await decodeUploadFragment(outputs.uploadFragment)).toEqual(link);
    expect(toHex((await deriveLinkKeys(link)).uploadToken)).toBe(outputs.uploadToken);
  });

  it("should open the frozen public key and brief", async () => {
    const { sealKey, briefKey } = await deriveLinkKeys(link);
    const recipient = await openRecipient(link, sealKey, {
      ciphertext: fromHex(outputs.sealedKey),
      nonce: fromHex(inputs.sealedKeyNonce),
    });
    expect(recipient.publicKey).toEqual(hybridKem.publicKey(fromHex(inputs.seed)));
    expect(await decryptRequestBrief(brief, briefKey)).toEqual(inputs.brief);
  });

  it("should open the frozen vault and unwrap the frozen file secret", async () => {
    const { inboxKey } = await deriveInboxKeys(fromHex(inputs.inboxSecret));
    const key = await openRequestKey(
      fromHex(outputs.vault),
      fromHex(inputs.vaultNonce),
      inboxKey,
      brief,
      loadKem,
    );
    expect(key.link).toEqual(link);
    const secret = await unwrapFileSecret(key, inputs.requestId, inputs.uploadId, {
      enc: fromHex(outputs.wrapEnc),
      ciphertext: fromHex(outputs.wrapCiphertext),
    });
    expect(toHex(secret)).toBe(inputs.fileSecret);
  });
});
