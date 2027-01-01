import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFileRequest,
  deriveLinkKeys,
  fromBase64url,
  generateSalt,
  generateSecret,
  openRecipient,
  REQUEST_SUITE_HYBRID,
  REQUEST_SUITE_P256,
  type RequestSuite,
} from "@skysend/crypto";
import { createApiClient, type ServerConfig } from "../src/api.js";
import { requestKem } from "../src/request-kem-noble.js";
import { loadRequestKem } from "../src/request-kem.js";
import { uploadEncrypted } from "../src/upload.js";

vi.mock("../src/request-kem.js", () => ({ loadRequestKem: vi.fn() }));

const UPLOAD_ID = "11111111-2222-4333-8444-555555555555";

/** Uploads into a new request and returns the URLs the server saw and the finalize body. */
async function upload(suite: RequestSuite) {
  const { local, server } = await createFileRequest({}, () => requestKem, suite);
  const { sealKey } = await deriveLinkKeys(local.link);
  const recipient = await openRecipient(local.link, sealKey, server.sealedKey);
  const urls: string[] = [];
  let finalize: Record<string, string> | undefined;
  const fetch = (async (input: string, init?: RequestInit) => {
    urls.push(input);
    if (input.endsWith("/finalize")) finalize = JSON.parse(init!.body as string);
    const body = input.includes("/chunk") ? { bytesWritten: 0 } : { id: UPLOAD_ID };
    return new Response(JSON.stringify(body), {
      status: input.endsWith("/init") ? 201 : 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof globalThis.fetch;
  const data = new Uint8Array(10);
  const done = uploadEncrypted({
    api: createApiClient({ baseUrl: "https://send.example.com", fetch }),
    // All an upload reads of the config.
    config: {
      fileUploadConcurrentChunks: 3,
      fileUploadSpeedLimit: 0,
      fileUploadWs: false,
    } as ServerConfig,
    secret: generateSecret(),
    salt: generateSalt(),
    password: "",
    argon2id: () => Promise.reject(new Error("no password expected")),
    maxDownloads: 1,
    expireSec: 86400,
    fileCount: 1,
    metadata: { type: "single", name: "a", size: data.length, mimeType: "text/plain" },
    plaintext: { stream: new Blob([data]).stream(), size: data.length },
    request: { id: crypto.randomUUID(), uploadToken: "token", recipient },
  });
  return { done, urls, finalize: () => finalize! };
}

beforeEach(() => void vi.mocked(loadRequestKem).mockReset().mockResolvedValue(requestKem));

describe("uploading into a request", () => {
  it.each([
    [REQUEST_SUITE_P256, 65],
    [REQUEST_SUITE_HYBRID, 1665],
  ] as const)("wraps the secret with suite %i", async (suite, enc) => {
    const { done, finalize } = await upload(suite);
    expect(await done).toMatchObject({ kind: "delivered", id: UPLOAD_ID });
    expect(fromBase64url(finalize().wrapEnc!)).toHaveLength(enc);
  });

  it("sends nothing of a hybrid upload when its KEM does not load", async () => {
    vi.mocked(loadRequestKem).mockRejectedValue(new Error("Failed to fetch the module"));
    const { done, urls } = await upload(REQUEST_SUITE_HYBRID);
    await expect(done).rejects.toThrow("Failed to fetch the module");
    expect(urls).toEqual([]);
  });

  it("needs no KEM for a request with P-256", async () => {
    vi.mocked(loadRequestKem).mockRejectedValue(new Error("Failed to fetch the module"));
    const { done } = await upload(REQUEST_SUITE_P256);
    expect(await done).toMatchObject({ kind: "delivered" });
    expect(loadRequestKem).not.toHaveBeenCalled();
  });
});
