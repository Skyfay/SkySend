import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { join } from "node:path";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import {
  calculatePlaintextSize,
  createDecryptStream,
  createFileRequest,
  encodeInboxFragment,
  encodeUploadFragment,
  expectedBaseNonce,
  generateSalt,
  generateSecret,
  toBase64url,
  REQUEST_BRIEF_MAX_CIPHERTEXT_LENGTH,
  REQUEST_SUITE_HYBRID,
  REQUEST_SUITE_P256,
  type RequestSuite,
} from "@skysend/crypto";
import {
  createApiClient,
  loadRequestKem,
  openInbox,
  openInboxLink,
  openRequestLink,
  uploadEncrypted,
  type ApiClient,
  type RequestAccess,
} from "@skysend/transfer";
import { createTestDb, createTestStorage } from "./helpers.js";
import { createFakeWs, createMockUpgrade, msgEvent } from "./ws-helpers.js";
import type { Config } from "../src/lib/config.js";

// Requests of both encryption suites from end to end: the real routes, read and written by the
// shared client the web app and the CLI use, and what FILE_REQUEST_P256 changes.

vi.mock("../src/db/index.js", () => ({
  getDb: vi.fn(),
  initDatabase: vi.fn(),
  checkpointDatabase: vi.fn(),
}));
vi.mock("../src/lib/config.js", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/config.js")>()),
  getConfig: vi.fn(),
}));

import { getDb } from "../src/db/index.js";
import { getConfig, loadConfig } from "../src/lib/config.js";
import { fileRequests, requestUploads } from "../src/db/schema.js";
import { createConfigRoute } from "../src/routes/config.js";
import { createRequestRoute } from "../src/routes/request.js";
import { createInboxRoute } from "../src/routes/inbox.js";
import { createNoteQuota } from "../src/middleware/note-quota.js";
import { createUploadQuota } from "../src/middleware/quota.js";
import { createPasswordLockout } from "../src/lib/password-lockout.js";
import { createRequestLimiter } from "../src/lib/request-limit.js";
import { WsBufferMemory } from "../src/lib/ws-upload.js";

const SUITES: Array<[string, RequestSuite]> = [
  ["P-256", REQUEST_SUITE_P256],
  ["hybrid", REQUEST_SUITE_HYBRID],
];

describe("request suites", () => {
  let dbCtx: ReturnType<typeof createTestDb>;
  let storageCtx: Awaited<ReturnType<typeof createTestStorage>>;
  let app: Hono;
  let api: ApiClient;
  let ws: ReturnType<typeof createMockUpgrade>;
  let base: Config;

  const setP256 = (FILE_REQUEST_P256: Config["FILE_REQUEST_P256"]) =>
    vi.mocked(getConfig).mockReturnValue({ ...base, FILE_REQUEST_P256 });

  beforeEach(async () => {
    dbCtx = createTestDb();
    storageCtx = await createTestStorage();
    vi.mocked(getDb).mockReturnValue(dbCtx.db);
    vi.stubEnv("DATA_DIR", storageCtx.tempDir);
    vi.stubEnv("BASE_URL", "http://localhost:3000");
    vi.stubEnv("ENABLED_SERVICES", "file,note,request");
    base = loadConfig() as Config;
    vi.mocked(getConfig).mockReturnValue(base);
    const storage = storageCtx.storage;
    ws = createMockUpgrade();
    app = new Hono();
    app.route(
      "/api/config",
      createConfigRoute({ quota: createUploadQuota(base), noteQuota: createNoteQuota(base) }),
    );
    app.route(
      "/api/request",
      createRequestRoute({
        storage,
        limiter: createRequestLimiter(0),
        chunkDir: join(storageCtx.tempDir, "request-chunks"),
        upgradeWebSocket: ws.upgrade,
        wsMemory: new WsBufferMemory(1 << 28),
      }),
    );
    app.route(
      "/api/inbox",
      createInboxRoute({ storage, lockout: createPasswordLockout(10, 60_000) }),
    );
    api = createApiClient({
      baseUrl: "http://localhost",
      fetch: (input, init) => Promise.resolve(app.request(input as string, init)),
    });
  });

  afterEach(() => {
    dbCtx.cleanup();
    storageCtx.cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** The body for the create route and both fragments, for any suite. */
  async function prepared(suite: RequestSuite) {
    const { local, server } = await createFileRequest(
      { title: "Tax documents" },
      loadRequestKem,
      suite,
    );
    const text = (sealed: { ciphertext: Uint8Array; nonce: Uint8Array }) => ({
      ciphertext: toBase64url(sealed.ciphertext),
      nonce: toBase64url(sealed.nonce),
    });
    return {
      body: {
        suite: server.suite as number,
        vault: toBase64url(server.vault),
        vaultNonce: toBase64url(server.vaultNonce),
        inboxAuthToken: toBase64url(server.inboxAuthToken),
        inboxOwnerToken: toBase64url(server.inboxOwnerToken),
        uploadToken: toBase64url(server.uploadToken),
        brief: text(server.brief),
        ...(server.sealedKey && { sealedKey: text(server.sealedKey) }),
        hasPassword: false,
        expireSec: 86400,
        maxUploads: 3,
        maxSize: 1 << 20,
        downloads: 5,
      },
      uploadFragment: encodeUploadFragment(local.link),
      inboxFragment: encodeInboxFragment(local.inboxSecret),
    };
  }

  const create = (body: unknown) =>
    app.request("/api/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  async function created(suite: RequestSuite) {
    const request = await prepared(suite);
    const res = await create(request.body);
    expect(res.status).toBe(201);
    return { ...request, id: ((await res.json()) as { id: string }).id };
  }

  async function accessOf(id: string, fragment: string): Promise<RequestAccess> {
    const opened = await openRequestLink(api, id, fragment);
    if (opened.state !== "ready") throw new Error(opened.state);
    return opened.access;
  }

  function send(id: string, access: RequestAccess, data: Uint8Array) {
    return uploadEncrypted({
      api,
      secret: generateSecret(),
      salt: generateSalt(),
      password: "",
      argon2id: () => Promise.reject(new Error("no password expected")),
      maxDownloads: 1,
      expireSec: 86400,
      fileCount: 1,
      metadata: {
        type: "single",
        name: "a.bin",
        size: data.length,
        mimeType: "application/octet-stream",
      },
      plaintext: {
        stream: new Blob([new Uint8Array(data)]).stream() as ReadableStream<Uint8Array>,
        size: data.length,
      },
      request: { id, ...access },
    });
  }

  const inboxOf = async (id: string, fragment: string) => {
    const access = await openInboxLink(fragment);
    return {
      access,
      opened: await openInbox(id, await api.fetchInbox(id, access.inboxToken), access.keys),
    };
  };

  it.each(SUITES)("takes a file into a %s request and gives it back", async (_name, suite) => {
    const request = await created(suite);
    const data = crypto.getRandomValues(new Uint8Array(200_000).subarray(0, 60_000));
    const access = await accessOf(request.id, request.uploadFragment);
    expect(access.recipient.suite).toBe(suite);
    expect(await send(request.id, access, data)).toMatchObject({ kind: "delivered" });

    const { access: inbox, opened } = await inboxOf(request.id, request.inboxFragment);
    expect(opened).toMatchObject({
      title: "Tax documents",
      uploadFragment: request.uploadFragment,
    });
    const { upload, file } = opened.uploads[0]!;
    expect(file!.metadata).toMatchObject({ name: "a.bin", size: data.length });
    const res = await app.request(`/api/inbox/${request.id}/file/${upload.id}`, {
      headers: { "X-Inbox-Token": inbox.inboxToken },
    });
    const plain = res.body!.pipeThrough(
      createDecryptStream(
        file!.keys.fileKey,
        calculatePlaintextSize(upload.size),
        expectedBaseNonce(file!.metadata),
      ),
    );
    expect(new Uint8Array(await new Response(plain).arrayBuffer())).toEqual(data);
  });

  it("stores the suite, and the public key only encrypted", async () => {
    const old = await created(REQUEST_SUITE_P256);
    const current = await created(REQUEST_SUITE_HYBRID);
    const row = (id: string) =>
      dbCtx.db.select().from(fileRequests).where(eq(fileRequests.id, id)).get()!;
    expect(row(old.id)).toMatchObject({ suite: 1, sealedKey: null, sealedKeyNonce: null });
    expect(row(current.id)).toMatchObject({ suite: 2 });
    expect(row(current.id).sealedKey).toHaveLength(1681);
    const { recipient } = await accessOf(current.id, current.uploadFragment);
    // A whole dump of the row holds no part of the key that would name it.
    const key = Buffer.from(recipient.publicKey);
    for (const at of [0, 800, 1600]) {
      expect(row(current.id).sealedKey!.includes(key.subarray(at, at + 16))).toBe(false);
    }
  });

  it("takes a request without a suite as P-256, from a page loaded before the update", async () => {
    const { body, uploadFragment } = await prepared(REQUEST_SUITE_P256);
    const { suite: _suite, ...before } = body;
    const res = await create(before);
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect((await accessOf(id, uploadFragment)).recipient.suite).toBe(REQUEST_SUITE_P256);
  });

  it("refuses a body that mixes the suites or names another one", async () => {
    const old = (await prepared(REQUEST_SUITE_P256)).body;
    const current = (await prepared(REQUEST_SUITE_HYBRID)).body;
    const { sealedKey, ...withoutKey } = current;
    const { suite: _suite, ...withoutSuite } = current;
    const refused = [
      withoutKey,
      withoutSuite,
      { ...old, suite: 2 },
      { ...old, sealedKey },
      { ...current, suite: 1 },
      { ...current, suite: 3 },
      { ...current, suite: "2" },
      { ...current, vault: old.vault },
      { ...current, sealedKey: null },
      { ...current, sealedKey: { ...sealedKey!, extra: 1 } },
      { ...current, sealedKey: { ...sealedKey!, nonce: toBase64url(new Uint8Array(11)) } },
      { ...current, sealedKey: { ...sealedKey!, ciphertext: toBase64url(new Uint8Array(1680)) } },
      { ...current, sealedKey: { ...sealedKey!, ciphertext: toBase64url(new Uint8Array(1682)) } },
      [],
      null,
      "x",
    ];
    for (const body of refused) expect((await create(body)).status).toBe(400);
    expect(dbCtx.db.select().from(fileRequests).all()).toHaveLength(0);
  });

  it("has room for the largest brief beside the encrypted public key", async () => {
    const { body } = await prepared(REQUEST_SUITE_HYBRID);
    const ciphertext = toBase64url(new Uint8Array(REQUEST_BRIEF_MAX_CIPHERTEXT_LENGTH));
    const res = await create({ ...body, brief: { ...body.brief, ciphertext } });
    expect(res.status).toBe(201);
  });

  it("refuses a wrapped key of the length of the other suite, over HTTP and the WebSocket", async () => {
    for (const [own, other, suite] of [
      [65, 1665, REQUEST_SUITE_P256],
      [1665, 65, REQUEST_SUITE_HYBRID],
    ] as const) {
      const request = await created(suite);
      const { uploadToken } = request.body;
      const finalize = (enc: number) => ({
        wrapEnc: toBase64url(new Uint8Array(enc)),
        wrapCiphertext: toBase64url(new Uint8Array(48)),
        // The largest metadata a client may send has to fit beside it.
        encryptedMeta: toBase64url(new Uint8Array(75_000)),
        metaNonce: toBase64url(new Uint8Array(12)),
      });
      const opened = await app.request(`/api/request/${request.id}/upload/init`, {
        method: "POST",
        headers: {
          "X-Upload-Token": uploadToken,
          "X-Salt": toBase64url(generateSalt()),
          "X-Content-Length": "10",
        },
      });
      const { id: uid } = (await opened.json()) as { id: string };
      const path = `/api/request/${request.id}/upload/${uid}`;
      await app.request(`${path}/chunk?index=0`, { method: "POST", body: new Uint8Array(10) });
      const over = (enc: number) =>
        app.request(`${path}/finalize`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(finalize(enc)),
        });
      expect((await over(other)).status).toBe(400);
      expect((await over(own)).status).toBe(200);

      const overWs = async (enc: number) => {
        await app.request(`/api/request/${request.id}/upload/ws`);
        const events = ws.getEvents()!;
        const fake = createFakeWs();
        const init = {
          uploadToken,
          salt: toBase64url(generateSalt()),
          contentLength: 10,
          fileCount: 1,
        };
        await events.onMessage!(msgEvent(JSON.stringify({ type: "init", request: init })), fake.ws);
        await events.onMessage!(msgEvent(new Uint8Array(10).buffer), fake.ws);
        await events.onMessage!(
          msgEvent(JSON.stringify({ type: "finalize", ...finalize(enc) })),
          fake.ws,
        );
        return fake.lastJson();
      };
      expect(await overWs(other)).toMatchObject({ type: "error" });
      expect(await overWs(own)).toMatchObject({ type: "done" });
      const stored = dbCtx.db
        .select()
        .from(requestUploads)
        .where(eq(requestUploads.requestId, request.id))
        .all();
      expect(stored.map((row) => row.wrapEnc.length)).toEqual([own, own]);
    }
  });

  it("lets a sender send nothing when the server swapped the public key", async () => {
    const request = await created(REQUEST_SUITE_HYBRID);
    const evil = await created(REQUEST_SUITE_HYBRID);
    const key = dbCtx.db.select().from(fileRequests).where(eq(fileRequests.id, evil.id)).get()!;
    dbCtx.db
      .update(fileRequests)
      .set({ sealedKey: key.sealedKey, sealedKeyNonce: key.sealedKeyNonce })
      .where(eq(fileRequests.id, request.id))
      .run();
    expect(await openRequestLink(api, request.id, request.uploadFragment)).toEqual({
      state: "broken",
    });
    dbCtx.db
      .update(fileRequests)
      .set({ sealedKey: null })
      .where(eq(fileRequests.id, request.id))
      .run();
    expect(await openRequestLink(api, request.id, request.uploadFragment)).toEqual({
      state: "broken",
    });
  });

  describe("FILE_REQUEST_P256", () => {
    it("existing opens what is there and refuses new requests with P-256 only", async () => {
      const old = await created(REQUEST_SUITE_P256);
      setP256("existing");
      const body = (await prepared(REQUEST_SUITE_P256)).body;
      const { suite: _suite, ...before } = body;
      for (const refused of [body, before]) {
        const res = await create(refused);
        expect(res.status).toBe(400);
        expect(((await res.json()) as { error: string }).error).toContain("Reload the page");
      }
      await created(REQUEST_SUITE_HYBRID);

      const data = new Uint8Array(100);
      await send(old.id, await accessOf(old.id, old.uploadFragment), data);
      const { opened } = await inboxOf(old.id, old.inboxFragment);
      expect(opened.uploads[0]!.file).not.toBeNull();
    });

    it("off opens no P-256 request any more, and leaves the hybrid ones alone", async () => {
      const old = await created(REQUEST_SUITE_P256);
      const current = await created(REQUEST_SUITE_HYBRID);
      const oldAccess = await accessOf(old.id, old.uploadFragment);
      await send(old.id, oldAccess, new Uint8Array(100));
      const { access, opened } = await inboxOf(old.id, old.inboxFragment);
      const uid = opened.uploads[0]!.upload.id;

      setP256("off");
      expect((await create((await prepared(REQUEST_SUITE_P256)).body)).status).toBe(400);
      expect(await openRequestLink(api, old.id, old.uploadFragment)).toEqual({ state: "retired" });
      await expect(send(old.id, oldAccess, new Uint8Array(100))).rejects.toThrow("closed");
      await expect(api.fetchInbox(old.id, access.inboxToken)).rejects.toMatchObject({
        status: 410,
      });
      const file = await app.request(`/api/inbox/${old.id}/file/${uid}`, {
        headers: { "X-Inbox-Token": access.inboxToken },
      });
      expect(file.status).toBe(410);

      await app.request(`/api/request/${old.id}/upload/ws`);
      const fake = createFakeWs();
      const init = {
        uploadToken: oldAccess.uploadToken,
        salt: toBase64url(generateSalt()),
        contentLength: 10,
        fileCount: 1,
      };
      await ws.getEvents()!.onMessage!(
        msgEvent(JSON.stringify({ type: "init", request: init })),
        fake.ws,
      );
      expect(fake.lastJson()).toMatchObject({ type: "error", status: 410 });

      // Without the token it is still only "not found", so the 410 tells nobody else anything.
      const stranger = await app.request(`/api/request/${old.id}`, {
        headers: { "X-Upload-Token": toBase64url(new Uint8Array(32)) },
      });
      expect(stranger.status).toBe(404);

      await send(
        current.id,
        await accessOf(current.id, current.uploadFragment),
        new Uint8Array(100),
      );
      expect((await inboxOf(current.id, current.inboxFragment)).opened.uploads).toHaveLength(1);

      // The requester can still get rid of the old one and of everything in it.
      await api.deleteRequest(old.id, access.ownerToken);
      expect(
        dbCtx.db
          .select()
          .from(fileRequests)
          .all()
          .map((r) => r.id),
      ).toEqual([current.id]);
      expect(await storageCtx.storage.exists(uid)).toBe(false);
    });
  });
});

describe("the migration to the suite column", () => {
  it("keeps the requests and uploads of an older database as P-256", async () => {
    const ctx = createTestDb();
    try {
      const all = join(import.meta.dirname, "../src/db/migrations");
      const before = join(ctx.tempDir, "before");
      mkdirSync(join(before, "meta"), { recursive: true });
      const journal = JSON.parse(readFileSync(join(all, "meta/_journal.json"), "utf8")) as {
        entries: Array<{ idx: number; tag: string }>;
      };
      const entries = journal.entries.filter((entry) => entry.idx < 9);
      for (const { tag } of entries)
        copyFileSync(join(all, `${tag}.sql`), join(before, `${tag}.sql`));
      writeFileSync(join(before, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));

      const sqlite = new Database(join(ctx.tempDir, "old.db"));
      const db = drizzle(sqlite);
      migrate(db, { migrationsFolder: before });
      const columns = sqlite.prepare("PRAGMA table_info(file_requests)").all() as Array<{
        name: string;
        type: string;
        notnull: number;
        dflt_value: string | null;
      }>;
      expect(columns.map((column) => column.name)).not.toContain("suite");
      const needed = columns.filter((column) => column.notnull && column.dflt_value === null);
      sqlite
        .prepare(
          `INSERT INTO file_requests (${needed.map((c) => c.name).join(",")})
           VALUES (${needed.map(() => "?").join(",")})`,
        )
        .run(
          ...needed.map((c) =>
            c.type === "integer" ? 1 : c.type === "blob" ? Buffer.from("x") : c.name,
          ),
        );

      migrate(db, { migrationsFolder: all });
      expect(
        sqlite.prepare("SELECT id, suite, sealed_key, sealed_key_nonce FROM file_requests").all(),
      ).toEqual([{ id: "id", suite: 1, sealed_key: null, sealed_key_nonce: null }]);
      sqlite.close();
    } finally {
      ctx.cleanup();
    }
  });
});
