import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Hono, type MiddlewareHandler } from "hono";
import type { UpgradeWebSocket, WSEvents } from "hono/ws";
import { DrizzleQueryError, eq } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import {
  createFileRequest,
  deriveInboxKeys,
  deriveLinkKeys,
  fromBase64url,
  generateSalt,
  generateSecret,
  openRecipient,
  openRequestKey,
  toBase64url,
  unwrapFileSecret,
  wrapFileSecret,
  REQUEST_SUITE_HYBRID,
  REQUEST_SUITE_P256,
  WRAP_ENC_LENGTH,
  type NewFileRequest,
  type RequestBrief,
  type RequestRecipient,
  type RequestSuite,
} from "@skysend/crypto";
import { loadRequestKem } from "@skysend/transfer";
import { createTestDb, createTestStorage, fakeBase64urlToken } from "./helpers.js";
import { createFakeWs, createMockUpgrade, msgEvent } from "./ws-helpers.js";
import { fileRequests, pendingBlobDeletes, requestUploads } from "../src/db/schema.js";
import type { FileStorage } from "../src/storage/filesystem.js";

vi.mock("../src/db/index.js", () => ({
  getDb: vi.fn(),
  checkpointDatabase: vi.fn(),
  initDatabase: vi.fn(),
}));

vi.mock("../src/lib/config.js", () => ({
  getConfig: vi.fn(),
  loadConfig: vi.fn(),
}));

import { getDb } from "../src/db/index.js";
import { getConfig, type Config } from "../src/lib/config.js";
import { createRequestRoute } from "../src/routes/request.js";
import { createInboxRoute, MAX_METADATA_PER_ANSWER } from "../src/routes/inbox.js";
import { createDownloadRoute } from "../src/routes/download.js";
import { infoRoute } from "../src/routes/info.js";
import { existsRoute } from "../src/routes/exists.js";
import { createRequestLimiter, type RequestLimiter } from "../src/lib/request-limit.js";
import { createPasswordLockout, type PasswordLockout } from "../src/lib/password-lockout.js";
import { runCleanup } from "../src/lib/cleanup.js";
import { hashToken } from "../src/lib/request-validation.js";
import { MIN_FRAME_BYTES, WsBufferMemory } from "../src/lib/ws-upload.js";

const DEFAULT_CONFIG = {
  FILE_MAX_SIZE: 1024 * 1024,
  FILE_MAX_FILES_PER_UPLOAD: 32,
  FILE_UPLOAD_CONCURRENT_CHUNKS: 3,
  FILE_UPLOAD_SPEED_LIMIT: 0,
  FILE_REQUEST_EXPIRE_OPTIONS_SEC: [86400, 259200, 604800],
  FILE_REQUEST_DEFAULT_EXPIRE_SEC: 259200,
  FILE_REQUEST_UPLOAD_OPTIONS: [1, 2, 3, 5, 10],
  FILE_REQUEST_DEFAULT_UPLOADS: 10,
  FILE_REQUEST_MAX_SIZE: 10 * 1024 * 1024,
  FILE_REQUEST_RETENTION_SEC: 604800,
  FILE_REQUEST_DOWNLOAD_OPTIONS: [1, 2, 5],
  FILE_REQUEST_DEFAULT_DOWNLOADS: 5,
  FILE_REQUEST_DAILY_LIMIT: 10,
  FILE_REQUEST_P256: "accept",
  FORCE_FILE_PASSWORD: false,
  FORCE_REQUEST_PASSWORD: false,
  TRUST_PROXY: false,
  ENABLED_SERVICES: ["file", "note", "request"],
  BASE_URL: "http://localhost:3000",
  CORS_ORIGINS: [],
  FILE_UPLOAD_WS_MAX_BUFFER: 16 * 1024 * 1024,
} as unknown as Config;

const json = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** The body a browser sends to create a request. */
function createBody(request: NewFileRequest, overrides: Record<string, unknown> = {}) {
  const { server } = request;
  return {
    suite: server.suite,
    ...(server.sealedKey && {
      sealedKey: {
        ciphertext: toBase64url(server.sealedKey.ciphertext),
        nonce: toBase64url(server.sealedKey.nonce),
      },
    }),
    vault: toBase64url(server.vault),
    vaultNonce: toBase64url(server.vaultNonce),
    inboxAuthToken: toBase64url(server.inboxAuthToken),
    inboxOwnerToken: toBase64url(server.inboxOwnerToken),
    uploadToken: toBase64url(server.uploadToken),
    brief: {
      ciphertext: toBase64url(server.brief.ciphertext),
      nonce: toBase64url(server.brief.nonce),
    },
    expireSec: 86400,
    maxUploads: 3,
    maxSize: 4096,
    downloads: 5,
    ...overrides,
  };
}

// Everything holds for the links that exist and for the new ones.
const SUITES: Array<[string, RequestSuite]> = [
  ["P-256", REQUEST_SUITE_P256],
  ["hybrid", REQUEST_SUITE_HYBRID],
];

/** What a client asks an inbox for since the hybrid suite, the uploads without their keys. */
const APART = "metadata=omit&wraps=omit";

describe.each(SUITES)("file requests (%s)", (_name, suite) => {
  const newRequest = (brief: Partial<RequestBrief> = {}) =>
    createFileRequest(brief, loadRequestKem, suite);

  let dbCtx: ReturnType<typeof createTestDb>;
  let storageCtx: Awaited<ReturnType<typeof createTestStorage>>;
  let storage: FileStorage;
  let limiter: RequestLimiter;
  let lockout: PasswordLockout;
  let recorded: Array<[string, number]>;
  /** How often the quota middleware ran and how many reservations went back. */
  let quotaCalls: number;
  let released: number;

  /**
   * A reservation of the quota that records what it commits. Every release call counts, also
   * one after the reservation ended, so a test sees when two owners give it back.
   */
  const reservation = () => {
    let open = true;
    return {
      commit: (bytes: number) => {
        if (!open) return;
        open = false;
        recorded.push(["hashed-ip", bytes]);
      },
      release: () => {
        released++;
        open = false;
      },
    };
  };

  /** The two request routes the way src/index.ts mounts them, plus the routes of normal uploads. */
  function createApp(
    options: {
      createGuard?: MiddlewareHandler;
      quota?: boolean;
      upgradeWebSocket?: UpgradeWebSocket;
      quotaRefusal?: string;
    } = {},
  ) {
    const app = new Hono();
    app.route(
      "/api/request",
      createRequestRoute({
        storage,
        limiter,
        chunkDir: join(storageCtx.tempDir, "request-chunks"),
        createGuard: options.createGuard,
        quota: options.quota
          ? {
              middleware: async (c, next) => {
                quotaCalls++;
                c.set("quotaReservation", reservation());
                await next();
              },
              reserve: () =>
                options.quotaRefusal
                  ? { ok: false as const, status: 429 as const, reason: options.quotaRefusal }
                  : { ok: true as const, reservation: reservation() },
            }
          : undefined,
        upgradeWebSocket: options.upgradeWebSocket,
        wsMemory: new WsBufferMemory(256 * 1024 * 1024),
      }),
    );
    app.route("/api/inbox", createInboxRoute({ storage, lockout }));
    app.route("/api/download", createDownloadRoute(storage, lockout));
    app.route("/api/info", infoRoute);
    app.route("/api/exists", existsRoute);
    return app;
  }

  /** Creates a request through the API and returns its ID with everything a link carries. */
  async function createRequest(app: Hono, overrides: Record<string, unknown> = {}) {
    const request = await newRequest({ title: "Tax documents 2026" });
    const res = await app.request("/api/request", json(createBody(request, overrides)));
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const upload = { "X-Upload-Token": toBase64url(request.server.uploadToken) };
    const inbox = { "X-Inbox-Token": toBase64url(request.server.inboxAuthToken) };
    const owner = { "X-Inbox-Owner-Token": toBase64url(request.server.inboxOwnerToken) };
    const { link } = request.local;
    const { sealKey } = await deriveLinkKeys(link);
    const recipient = await openRecipient(link, sealKey, request.server.sealedKey);
    return { id, request, recipient, headers: { upload, inbox, owner } };
  }

  /** Opens an upload session into a request. */
  function init(app: Hono, id: string, uploadHeaders: Record<string, string>, size: number) {
    return app.request(`/api/request/${id}/upload/init`, {
      method: "POST",
      headers: {
        ...uploadHeaders,
        "X-Salt": toBase64url(generateSalt()),
        "X-Content-Length": String(size),
      },
    });
  }

  /** What a sender sends at finalize: a wrapped file secret and encrypted metadata. */
  async function finalizeBody(
    recipient: RequestRecipient,
    requestId: string,
    uploadId: string,
    fileSecret: Uint8Array,
  ) {
    const wrapped = await wrapFileSecret(
      recipient,
      requestId,
      uploadId,
      fileSecret,
      loadRequestKem,
    );
    return {
      wrapEnc: toBase64url(wrapped.enc),
      wrapCiphertext: toBase64url(wrapped.ciphertext),
      encryptedMeta: toBase64url(crypto.getRandomValues(new Uint8Array(40))),
      metaNonce: toBase64url(crypto.getRandomValues(new Uint8Array(12))),
    };
  }

  /** Uploads `data` into a request from start to finish and returns the upload ID. */
  async function uploadInto(
    app: Hono,
    created: Awaited<ReturnType<typeof createRequest>>,
    data: Uint8Array,
    fileSecret = generateSecret(),
  ) {
    const opened = await init(app, created.id, created.headers.upload, data.byteLength);
    expect(opened.status).toBe(201);
    const { id: uid } = (await opened.json()) as { id: string };
    const chunk = await app.request(`/api/request/${created.id}/upload/${uid}/chunk?index=0`, {
      method: "POST",
      headers: { ...created.headers.upload, "Content-Length": String(data.byteLength) },
      body: data,
    });
    expect(chunk.status).toBe(200);
    const body = await finalizeBody(created.recipient, created.id, uid, fileSecret);
    const done = await app.request(`/api/request/${created.id}/upload/${uid}/finalize`, json(body));
    expect(done.status).toBe(200);
    return uid;
  }

  function requestRow(id: string) {
    return dbCtx.db.select().from(fileRequests).where(eq(fileRequests.id, id)).get()!;
  }

  beforeEach(async () => {
    dbCtx = createTestDb();
    storageCtx = await createTestStorage();
    storage = storageCtx.storage;
    limiter = createRequestLimiter(10);
    lockout = createPasswordLockout(3, 60_000);
    recorded = [];
    quotaCalls = 0;
    released = 0;
    vi.mocked(getDb).mockReturnValue(dbCtx.db);
    vi.mocked(getConfig).mockReturnValue(DEFAULT_CONFIG);
  });

  afterEach(() => {
    dbCtx.cleanup();
    storageCtx.cleanup();
    vi.restoreAllMocks();
  });

  // ── Creating a request ──────────────────────────────

  describe("POST /api/request", () => {
    it("stores the request without any secret of the links", async () => {
      const app = createApp();
      const { id, request, recipient } = await createRequest(app);
      const row = requestRow(id);
      expect(row.suite).toBe(suite);
      expect(row.maxUploads).toBe(3);
      expect(row.maxSize).toBe(4096);
      expect(row.reservedUploads).toBe(0);
      // The database keeps the hashes of the tokens, never the tokens themselves.
      expect(row.uploadToken).toBe(hashToken(request.server.uploadToken));
      const stored = JSON.stringify(row);
      for (const value of [
        request.local.inboxSecret,
        request.local.link.linkSecret,
        recipient.publicKey,
        request.server.uploadToken,
        request.server.inboxAuthToken,
        request.server.inboxOwnerToken,
      ]) {
        expect(stored).not.toContain(toBase64url(value));
      }
    });

    it("requires a brief of a sound length", async () => {
      const app = createApp();
      const request = await newRequest();
      const nonce = toBase64url(request.server.brief.nonce);
      for (const brief of [
        undefined,
        null,
        { ciphertext: toBase64url(new Uint8Array(1024 + 15)), nonce },
        { ciphertext: toBase64url(new Uint8Array(1024 + 17)), nonce },
        { ciphertext: toBase64url(new Uint8Array(8 * 1024 + 17)), nonce },
        { ciphertext: toBase64url(request.server.brief.ciphertext), nonce: "x" },
        { ciphertext: toBase64url(request.server.brief.ciphertext), nonce, extra: 1 },
      ]) {
        const res = await app.request("/api/request", json(createBody(request, { brief })));
        expect(res.status).toBe(400);
      }
      const largest = { ciphertext: toBase64url(new Uint8Array(8 * 1024 + 16)), nonce };
      expect(
        (await app.request("/api/request", json(createBody(request, { brief: largest })))).status,
      ).toBe(201);
    });

    it("rejects a vault of the wrong length", async () => {
      const app = createApp();
      const request = await newRequest();
      const res = await app.request(
        "/api/request",
        json(createBody(request, { vault: toBase64url(new Uint8Array(145)) })),
      );
      expect(res.status).toBe(400);
    });

    it("rejects a token that is not canonical base64url", async () => {
      const app = createApp();
      const request = await newRequest();
      const token = toBase64url(request.server.uploadToken);
      const res = await app.request(
        "/api/request",
        json(createBody(request, { uploadToken: `${token}=` })),
      );
      expect(res.status).toBe(400);
    });

    it("rejects unknown fields", async () => {
      const app = createApp();
      const request = await newRequest();
      const res = await app.request("/api/request", json(createBody(request, { publicKey: "x" })));
      expect(res.status).toBe(400);
    });

    it("rejects a body that is no JSON and stores nothing", async () => {
      const app = createApp();
      const res = await app.request("/api/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not json",
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Invalid JSON body" });
      expect(dbCtx.db.select().from(fileRequests).all()).toHaveLength(0);
    });

    it("rejects a body above 16 KiB before it reads it as a request", async () => {
      const app = createApp();
      const request = await newRequest();
      const res = await app.request(
        "/api/request",
        json(createBody(request, { padding: "x".repeat(16 * 1024) })),
      );
      expect(res.status).toBe(413);
      expect(await res.json()).toEqual({ error: "Request body too large" });
      expect(dbCtx.db.select().from(fileRequests).all()).toHaveLength(0);
    });

    it("counts the daily limit per signed-in user, not per IP", async () => {
      limiter = createRequestLimiter(1);
      // What the OIDC guard puts on the context once a session is valid.
      const guard: MiddlewareHandler = async (c, next) => {
        const sub = c.req.header("X-Test-User");
        if (!sub) return c.json({ error: "Authentication required" }, 401);
        c.set("oidcUser", { sub, name: sub, email: "" });
        await next();
      };
      const app = createApp({ createGuard: guard });
      const request = await newRequest();
      const create = (sub: string) => {
        const body = json(createBody(request));
        return app.request("/api/request", {
          ...body,
          headers: { ...body.headers, "X-Test-User": sub },
        });
      };
      const left = async (sub: string) =>
        (
          (await (
            await app.request("/api/request/limit", { headers: { "X-Test-User": sub } })
          ).json()) as { remaining: number }
        ).remaining;

      // Everyone here shares one IP, and each user still has a request of their own.
      expect((await create("alice")).status).toBe(201);
      expect((await create("alice")).status).toBe(429);
      expect(await left("alice")).toBe(0);
      expect(await left("bob")).toBe(1);
      expect((await create("bob")).status).toBe(201);
      expect(dbCtx.db.select().from(fileRequests).all()).toHaveLength(2);
    });

    it("rejects an expiry that is not one of the options", async () => {
      const app = createApp();
      const request = await newRequest();
      const res = await app.request("/api/request", json(createBody(request, { expireSec: 3600 })));
      expect(res.status).toBe(400);
    });

    it("takes only the uploads and downloads the server offers, and refuses more bytes", async () => {
      const app = createApp();
      const request = await newRequest();
      const create = (overrides: Record<string, unknown>) =>
        app.request("/api/request", json(createBody(request, overrides)));
      for (const maxUploads of [11, 4 + 3, 0]) {
        expect((await create({ maxUploads })).status).toBe(400);
      }
      // An option counts twice as well: the submissions of a request for files and a note.
      expect((await create({ maxUploads: 20 })).status).toBe(201);
      expect((await create({ maxUploads: 6 })).status).toBe(201);
      expect((await create({ downloads: 3 })).status).toBe(400);
      expect((await create({ downloads: undefined })).status).toBe(400);
      const tooLarge = await app.request(
        "/api/request",
        json(createBody(request, { maxSize: DEFAULT_CONFIG.FILE_REQUEST_MAX_SIZE + 1 })),
      );
      expect(tooLarge.status).toBe(400);
    });

    it("requires a password when FORCE_REQUEST_PASSWORD is set, not FORCE_FILE_PASSWORD", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, FORCE_FILE_PASSWORD: true });
      const app = createApp();
      const request = await newRequest();
      expect((await app.request("/api/request", json(createBody(request)))).status).toBe(201);
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, FORCE_REQUEST_PASSWORD: true });
      const without = await app.request("/api/request", json(createBody(request)));
      expect(without.status).toBe(400);
      const withPassword = await app.request(
        "/api/request",
        json(createBody(request, { hasPassword: true })),
      );
      expect(withPassword.status).toBe(201);
    });

    it("stops at the daily limit", async () => {
      limiter = createRequestLimiter(2);
      const app = createApp();
      const request = await newRequest();
      expect((await app.request("/api/request", json(createBody(request)))).status).toBe(201);
      expect((await app.request("/api/request", json(createBody(request)))).status).toBe(201);
      expect((await app.request("/api/request", json(createBody(request)))).status).toBe(429);
    });

    it("refuses a body that is not JSON before it counts against the daily limit", async () => {
      limiter = createRequestLimiter(1);
      const app = createApp();
      const request = await newRequest();
      // The simple request another site can send without a CORS preflight.
      const plain = await app.request("/api/request", {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify(createBody(request)),
      });
      expect(plain.status).toBe(415);
      expect((await app.request("/api/request", json(createBody(request)))).status).toBe(201);
    });

    it("tells the caller how many new requests are left today", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, FILE_REQUEST_DAILY_LIMIT: 2 });
      limiter = createRequestLimiter(2);
      const app = createApp();
      const left = async () => (await (await app.request("/api/request/limit")).json()) as object;
      expect(await left()).toEqual({ dailyLimit: 2, remaining: 2, resetsAt: null });
      const request = await newRequest();
      await app.request("/api/request", json(createBody(request)));
      // The end of the day stays hidden while some are left, so it tells nobody behind the
      // same IP when another made a request.
      expect(await left()).toEqual({ dailyLimit: 2, remaining: 1, resetsAt: null });
      // Asking counts nothing.
      expect(await left()).toMatchObject({ remaining: 1 });
      await app.request("/api/request", json(createBody(request)));
      expect(await left()).toMatchObject({
        remaining: 0,
        resetsAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      });
    });

    it("needs the login for the daily limit too, when creating needs it", async () => {
      const guard: MiddlewareHandler = async (c, next) => {
        if (c.req.header("Authorization") !== "Bearer ok")
          return c.json({ error: "Authentication required" }, 401);
        await next();
      };
      const app = createApp({ createGuard: guard });
      expect((await app.request("/api/request/limit")).status).toBe(401);
      const res = await app.request("/api/request/limit", {
        headers: { Authorization: "Bearer ok" },
      });
      expect(res.status).toBe(200);
    });

    it("tells the caller there is no limit when it is off", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, FILE_REQUEST_DAILY_LIMIT: 0 });
      limiter = createRequestLimiter(0);
      const res = await createApp().request("/api/request/limit");
      expect(await res.json()).toEqual({ dailyLimit: 0, remaining: null, resetsAt: null });
    });

    it("needs the login only for creating, when a guard is set", async () => {
      const guard: MiddlewareHandler = async (c, next) => {
        if (c.req.header("Authorization") !== "Bearer ok")
          return c.json({ error: "Authentication required" }, 401);
        await next();
      };
      const app = createApp({ createGuard: guard });
      const request = await newRequest();
      const body = json(createBody(request));

      expect((await app.request("/api/request", body)).status).toBe(401);
      // Other spellings of the path must not reach the handler without the guard.
      expect((await app.request("/api/request/", body)).status).not.toBe(201);
      expect((await app.request("/api/request//", body)).status).not.toBe(201);
      expect((await app.request("/api/request?x=1", body)).status).toBe(401);

      const res = await app.request("/api/request", {
        ...body,
        headers: { ...body.headers, Authorization: "Bearer ok" },
      });
      expect(res.status).toBe(201);
      const { id } = (await res.json()) as { id: string };

      // A sender uploads without any login.
      const upload = { "X-Upload-Token": toBase64url(request.server.uploadToken) };
      expect((await app.request(`/api/request/${id}`, { headers: upload })).status).toBe(200);
      expect((await init(app, id, upload, 10)).status).toBe(201);
    });

    it("is off when ENABLED_SERVICES leaves out request", async () => {
      vi.mocked(getConfig).mockReturnValue({
        ...DEFAULT_CONFIG,
        ENABLED_SERVICES: ["file", "note"],
      });
      const app = createApp();
      const request = await newRequest();
      expect((await app.request("/api/request", json(createBody(request)))).status).toBe(403);
      expect((await app.request(`/api/request/${crypto.randomUUID()}`)).status).toBe(403);
      expect((await app.request(`/api/inbox/${crypto.randomUUID()}`)).status).toBe(403);
    });
  });

  // ── What a sender sees ──────────────────────────────

  describe("GET /api/request/:id", () => {
    it("returns the brief and the limits of an upload", async () => {
      const app = createApp();
      const { id, request, headers } = await createRequest(app);
      const res = await app.request(`/api/request/${id}`, { headers: headers.upload });
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({
        open: true,
        uploadsLeft: 3,
        maxUploadSize: 4096,
        maxFilesPerUpload: 32,
      });
      expect(body.brief).toEqual({
        ciphertext: toBase64url(request.server.brief.ciphertext),
        nonce: toBase64url(request.server.brief.nonce),
      });
      expect(JSON.stringify(body)).not.toContain(toBase64url(request.server.vault));
    });

    it("looks like a missing request without the right upload token", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app);
      expect((await app.request(`/api/request/${id}`)).status).toBe(404);
      expect(
        (
          await app.request(`/api/request/${id}`, {
            headers: { "X-Upload-Token": fakeBase64urlToken() },
          })
        ).status,
      ).toBe(404);
      // The inbox token opens nothing on the sender side.
      expect(
        (
          await app.request(`/api/request/${id}`, {
            headers: { "X-Upload-Token": headers.inbox["X-Inbox-Token"] },
          })
        ).status,
      ).toBe(404);
      expect(
        (await app.request("/api/request/not-a-uuid", { headers: headers.upload })).status,
      ).toBe(404);
    });

    it("answers no brief for a row a development build wrote before briefs", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app);
      dbCtx.db
        .update(fileRequests)
        .set({ briefCiphertext: null, briefNonce: null })
        .where(eq(fileRequests.id, id))
        .run();
      const view = await app.request(`/api/request/${id}`, { headers: headers.upload });
      expect(((await view.json()) as { brief: unknown }).brief).toBeNull();
    });

    it("looks like a missing request once it was deleted", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app);
      await app.request(`/api/inbox/${id}`, { method: "DELETE", headers: headers.owner });
      expect((await app.request(`/api/request/${id}`, { headers: headers.upload })).status).toBe(
        404,
      );
    });

    it("reports a closed request", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app);
      await app.request(`/api/inbox/${id}/close`, { method: "POST", headers: headers.owner });
      const body = (await (
        await app.request(`/api/request/${id}`, { headers: headers.upload })
      ).json()) as Record<string, unknown>;
      expect(body).toMatchObject({ open: false, uploadsLeft: 0, maxUploadSize: 0 });
    });
  });

  // ── Uploading into a request ────────────────────────

  describe("uploads", () => {
    it("goes from the sender to the inbox and only the requester can unwrap it", async () => {
      const app = createApp({ quota: true });
      const created = await createRequest(app);
      const data = crypto.getRandomValues(new Uint8Array(1000));
      const fileSecret = generateSecret();
      const uid = await uploadInto(app, created, data, fileSecret);

      const listed = await app.request(`/api/inbox/${created.id}?${APART}`, {
        headers: created.headers.inbox,
      });
      expect(listed.status).toBe(200);
      const inbox = (await listed.json()) as {
        vault: string;
        vaultNonce: string;
        usedUploads: number;
        usedBytes: number;
        uploads: Array<Record<string, string | number>>;
      };
      expect(inbox.usedUploads).toBe(1);
      expect(inbox.usedBytes).toBe(1000);
      expect(inbox.uploads).toHaveLength(1);
      const entry = inbox.uploads[0]!;
      expect(entry).toMatchObject({
        id: uid,
        size: 1000,
        fileCount: 1,
        downloadCount: 0,
        maxDownloads: 5,
      });

      const { inboxKey } = await deriveInboxKeys(created.request.local.inboxSecret);
      const { fromBase64url } = await import("@skysend/crypto");
      const key = await openRequestKey(
        fromBase64url(inbox.vault),
        fromBase64url(inbox.vaultNonce),
        inboxKey,
        created.request.server.brief,
        loadRequestKem,
      );
      const page = await app.request(`/api/inbox/${created.id}/metadata?ids=${uid}`, {
        headers: created.headers.inbox,
      });
      const [wrap] = ((await page.json()) as { uploads: Record<string, string>[] }).uploads;
      const unwrapped = await unwrapFileSecret(key, created.id, uid, {
        enc: fromBase64url(wrap!.wrapEnc!),
        ciphertext: fromBase64url(wrap!.wrapCiphertext!),
      });
      expect(unwrapped).toEqual(fileSecret);

      const file = await app.request(`/api/inbox/${created.id}/file/${uid}`, {
        headers: created.headers.inbox,
      });
      expect(file.status).toBe(200);
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(data);
      expect(recorded).toEqual([["hashed-ip", 1000]]);
      // The quota is reserved once, at init. Chunks and finalize run on that reservation.
      expect(quotaCalls).toBe(1);
      expect(released).toBe(0);
    });

    it("gives the quota reservation back when the sender cancels", async () => {
      const app = createApp({ quota: true });
      const { id, headers } = await createRequest(app);
      const opened = await init(app, id, headers.upload, 10);
      const { id: uid } = (await opened.json()) as { id: string };
      expect(
        (await app.request(`/api/request/${id}/upload/${uid}`, { method: "DELETE" })).status,
      ).toBe(200);
      expect(released).toBe(1);
      expect(recorded).toEqual([]);
    });

    it("counts downloads as the request set them, but never a listing", async () => {
      const app = createApp();
      const created = await createRequest(app, { downloads: 1 });
      const uid = await uploadInto(app, created, new Uint8Array(10));

      for (let i = 0; i < 3; i++) {
        await app.request(`/api/inbox/${created.id}`, { headers: created.headers.inbox });
      }
      const file = `/api/inbox/${created.id}/file/${uid}`;
      // Hono runs the GET handler for HEAD, which would count the download.
      const head = await app.request(file, { method: "HEAD", headers: created.headers.inbox });
      expect(head.status).toBe(405);
      expect((await app.request(file, { headers: created.headers.inbox })).status).toBe(200);
      expect((await app.request(file, { headers: created.headers.inbox })).status).toBe(410);
      const inbox = (await (
        await app.request(`/api/inbox/${created.id}?${APART}`, { headers: created.headers.inbox })
      ).json()) as {
        uploads: unknown[];
      };
      expect(inbox.uploads).toHaveLength(0);
    });

    it("never lets parallel senders take more slots than the request has", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app, { maxUploads: 2 });
      const results = await Promise.all([1, 2, 3, 4].map(() => init(app, id, headers.upload, 10)));
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 201, 409, 409]);
      expect(requestRow(id).reservedUploads).toBe(2);
    });

    describe("submissions", () => {
      /** Uploads one part of a submission and returns what finalize answered. */
      async function sendPart(
        app: Hono,
        created: Awaited<ReturnType<typeof createRequest>>,
        extra: Record<string, string>,
      ) {
        const opened = await init(app, created.id, { ...created.headers.upload, ...extra }, 10);
        expect(opened.status).toBe(201);
        const { id: uid } = (await opened.json()) as { id: string };
        await app.request(`/api/request/${created.id}/upload/${uid}/chunk?index=0`, {
          method: "POST",
          headers: { ...created.headers.upload, "Content-Length": "10" },
          body: new Uint8Array(10),
        });
        const body = await finalizeBody(created.recipient, created.id, uid, generateSecret());
        const done = await app.request(
          `/api/request/${created.id}/upload/${uid}/finalize`,
          json(body),
        );
        expect(done.status).toBe(200);
        return (await done.json()) as { id: string; hold?: string };
      }

      it("reserves both slots of a submission and holds the second for its note", async () => {
        const app = createApp();
        const created = await createRequest(app, { maxUploads: 2 });
        const files = await sendPart(app, created, { "X-Reserve-Next": "1" });
        expect(files.hold).toMatch(/^[A-Za-z0-9_-]{22}$/);
        expect(requestRow(created.id).reservedUploads).toBe(2);
        // Another sender finds the request full, and the note still finds its slot.
        expect((await init(app, created.id, created.headers.upload, 10)).status).toBe(409);
        const note = await sendPart(app, created, { "X-Slot-Hold": files.hold! });
        expect(note.hold).toBeUndefined();
        expect(requestRow(created.id)).toMatchObject({ reservedUploads: 2, finishedUploads: 2 });
      });

      it("refuses the first part when the request has no room for its second", async () => {
        const app = createApp();
        const created = await createRequest(app, { maxUploads: 2 });
        expect((await init(app, created.id, created.headers.upload, 10)).status).toBe(201);
        const both = { ...created.headers.upload, "X-Reserve-Next": "1" };
        expect((await init(app, created.id, both, 10)).status).toBe(409);
        expect(requestRow(created.id).reservedUploads).toBe(1);
      });

      it("takes a hold once and only for its own request", async () => {
        const app = createApp();
        const created = await createRequest(app, { maxUploads: 2 });
        const other = await createRequest(app, { maxUploads: 2 });
        const { hold } = await sendPart(app, created, { "X-Reserve-Next": "1" });
        // Another request does not know the hold, so it takes a slot of its own.
        const foreign = { ...other.headers.upload, "X-Slot-Hold": hold! };
        expect((await init(app, other.id, foreign, 10)).status).toBe(201);
        expect(requestRow(other.id).reservedUploads).toBe(1);
        const withHold = { ...created.headers.upload, "X-Slot-Hold": hold! };
        expect((await init(app, created.id, withHold, 10)).status).toBe(201);
        expect((await init(app, created.id, withHold, 10)).status).toBe(409);
        expect(requestRow(created.id).reservedUploads).toBe(2);
      });

      it("gives the held slot back to its hold when the note is cancelled", async () => {
        const app = createApp();
        const created = await createRequest(app, { maxUploads: 2 });
        const { hold } = await sendPart(app, created, { "X-Reserve-Next": "1" });
        const withHold = { ...created.headers.upload, "X-Slot-Hold": hold! };
        const opened = await init(app, created.id, withHold, 10);
        const { id: uid } = (await opened.json()) as { id: string };
        await app.request(`/api/request/${created.id}/upload/${uid}`, { method: "DELETE" });
        expect(requestRow(created.id).reservedUploads).toBe(2);
        await sendPart(app, created, { "X-Slot-Hold": hold! });
        expect(requestRow(created.id)).toMatchObject({ reservedUploads: 2, finishedUploads: 2 });
      });

      it("gives both slots back when the first part is cancelled", async () => {
        const app = createApp();
        const created = await createRequest(app, { maxUploads: 2 });
        const both = { ...created.headers.upload, "X-Reserve-Next": "1" };
        const opened = await init(app, created.id, both, 10);
        const { id: uid } = (await opened.json()) as { id: string };
        expect(requestRow(created.id).reservedUploads).toBe(2);
        await app.request(`/api/request/${created.id}/upload/${uid}`, { method: "DELETE" });
        expect(requestRow(created.id).reservedUploads).toBe(0);
      });

      it("refuses a note too large for its held slot and keeps the hold for it", async () => {
        const app = createApp();
        const created = await createRequest(app, { maxUploads: 2, maxSize: 100 });
        const { hold } = await sendPart(app, created, { "X-Reserve-Next": "1" });
        const withHold = { ...created.headers.upload, "X-Slot-Hold": hold! };
        expect((await init(app, created.id, withHold, 101)).status).toBe(413);
        expect(requestRow(created.id).reservedUploads).toBe(2);
        // The request is full, so only the hold that went back can take this one.
        expect((await init(app, created.id, withHold, 100)).status).toBe(201);
        expect(requestRow(created.id).reservedUploads).toBe(2);
      });

      it("refuses the held slot of a closed request and still lets the hold run out", async () => {
        vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
        try {
          const app = createApp();
          const created = await createRequest(app, { maxUploads: 2 });
          const { hold } = await sendPart(app, created, { "X-Reserve-Next": "1" });
          await app.request(`/api/inbox/${created.id}/close`, {
            method: "POST",
            headers: created.headers.owner,
          });
          const withHold = { ...created.headers.upload, "X-Slot-Hold": hold! };
          expect((await init(app, created.id, withHold, 10)).status).toBe(410);
          expect(requestRow(created.id).reservedUploads).toBe(2);
          // The hold went back, so it runs out after 30 minutes and frees its slot.
          await vi.advanceTimersByTimeAsync(31 * 60 * 1000);
          expect(requestRow(created.id).reservedUploads).toBe(1);
        } finally {
          vi.useRealTimers();
        }
      });

      it("refuses a malformed hold or reservation header", async () => {
        const app = createApp();
        const created = await createRequest(app);
        for (const extra of [{ "X-Slot-Hold": "short" }, { "X-Reserve-Next": "2" }]) {
          const res = await init(app, created.id, { ...created.headers.upload, ...extra }, 10);
          expect(res.status).toBe(400);
        }
        expect(requestRow(created.id).reservedUploads).toBe(0);
      });
    });

    it("lets every upload take the size the request allows", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app, { maxSize: 100 });
      expect((await init(app, id, headers.upload, 100)).status).toBe(201);
      expect((await init(app, id, headers.upload, 101)).status).toBe(413);
      expect((await init(app, id, headers.upload, 100)).status).toBe(201);
      expect(requestRow(id).reservedUploads).toBe(2);
      const res = await app.request(`/api/request/${id}`, { headers: headers.upload });
      expect(await res.json()).toMatchObject({ uploadsLeft: 1, maxUploadSize: 100 });
    });

    it("refuses an upload larger than FILE_MAX_SIZE", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, FILE_MAX_SIZE: 50 });
      const app = createApp();
      const { id, headers } = await createRequest(app, { maxSize: 4096 });
      expect((await init(app, id, headers.upload, 51)).status).toBe(413);
      expect(requestRow(id).reservedUploads).toBe(0);
    });

    it("refuses uploads into a closed or expired request", async () => {
      const app = createApp();
      const closed = await createRequest(app);
      await app.request(`/api/inbox/${closed.id}/close`, {
        method: "POST",
        headers: closed.headers.owner,
      });
      expect((await init(app, closed.id, closed.headers.upload, 10)).status).toBe(410);

      const expired = await createRequest(app);
      dbCtx.db
        .update(fileRequests)
        .set({ closesAt: new Date(Date.now() - 1000) })
        .where(eq(fileRequests.id, expired.id))
        .run();
      expect((await init(app, expired.id, expired.headers.upload, 10)).status).toBe(410);
    });

    it("needs the upload token to open a session", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app);
      expect((await init(app, id, {}, 10)).status).toBe(404);
      expect((await init(app, id, headers.inbox, 10)).status).toBe(404);
      expect(requestRow(id).reservedUploads).toBe(0);
    });

    it("gives the slot back when the bytes do not match at finalize", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const opened = await init(app, created.id, created.headers.upload, 100);
      const { id: uid } = (await opened.json()) as { id: string };
      await app.request(`/api/request/${created.id}/upload/${uid}/chunk?index=0`, {
        method: "POST",
        body: new Uint8Array(50),
      });
      const body = await finalizeBody(created.recipient, created.id, uid, generateSecret());
      const res = await app.request(
        `/api/request/${created.id}/upload/${uid}/finalize`,
        json(body),
      );
      expect(res.status).toBe(400);
      expect(requestRow(created.id).reservedUploads).toBe(0);
    });

    it("keeps the session when the finalize body is broken", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const opened = await init(app, created.id, created.headers.upload, 10);
      const { id: uid } = (await opened.json()) as { id: string };
      await app.request(`/api/request/${created.id}/upload/${uid}/chunk?index=0`, {
        method: "POST",
        body: new Uint8Array(10),
      });
      const finalize = `/api/request/${created.id}/upload/${uid}/finalize`;
      expect((await app.request(finalize, json({ wrapEnc: "x" }))).status).toBe(400);
      const body = await finalizeBody(created.recipient, created.id, uid, generateSecret());
      expect((await app.request(finalize, json(body))).status).toBe(200);
    });

    /** Opens a session and sends all its bytes, so only the finalize is left. */
    async function openFilled(
      app: Hono,
      created: Awaited<ReturnType<typeof createRequest>>,
      size: number,
    ) {
      const opened = await init(app, created.id, created.headers.upload, size);
      expect(opened.status).toBe(201);
      const { id: uid } = (await opened.json()) as { id: string };
      const chunk = await app.request(`/api/request/${created.id}/upload/${uid}/chunk?index=0`, {
        method: "POST",
        body: new Uint8Array(size),
      });
      expect(chunk.status).toBe(200);
      const body = await finalizeBody(created.recipient, created.id, uid, generateSecret());
      return { uid, finalize: `/api/request/${created.id}/upload/${uid}/finalize`, body };
    }

    function uploadRows() {
      return dbCtx.db.select().from(requestUploads).all();
    }

    it("keeps the session when the finalize body is no JSON", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const { finalize, body } = await openFilled(app, created, 10);
      const res = await app.request(finalize, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not json",
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Invalid JSON body" });
      expect((await app.request(finalize, json(body))).status).toBe(200);
    });

    it("refuses a finalize body above 128 KiB and keeps the session", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const { finalize, body } = await openFilled(app, created, 10);
      const res = await app.request(finalize, json({ ...body, padding: "x".repeat(128 * 1024) }));
      expect(res.status).toBe(413);
      expect(await res.json()).toEqual({ error: "Request body too large" });
      expect((await app.request(finalize, json(body))).status).toBe(200);
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 1, finishedUploads: 1 });
    });

    it("stores an upload once when the sender finalizes it twice at the same time", async () => {
      const app = createApp({ quota: true });
      const created = await createRequest(app);
      const { uid, finalize, body } = await openFilled(app, created, 10);
      const results = await Promise.all([
        app.request(finalize, json(body)),
        app.request(finalize, json(body)),
      ]);
      expect(results.map((res) => res.status).sort()).toEqual([200, 404]);
      expect(uploadRows()).toHaveLength(1);
      expect(requestRow(created.id)).toMatchObject({
        reservedUploads: 1,
        finishedUploads: 1,
        finishedBytes: 10,
      });
      expect(await storage.exists(uid)).toBe(true);
      expect(recorded).toEqual([["hashed-ip", 10]]);
      expect(released).toBe(0);
    });

    it("gives the slots and the quota back when storage cannot open the upload", async () => {
      const app = createApp({ quota: true });
      const created = await createRequest(app, { maxUploads: 2 });
      const both = { ...created.headers.upload, "X-Reserve-Next": "1" };
      vi.spyOn(storage, "createEmpty").mockRejectedValueOnce(new Error("disk full"));
      expect((await init(app, created.id, both, 10)).status).toBe(500);
      expect(requestRow(created.id).reservedUploads).toBe(0);
      expect(released).toBe(1);
      // Both slots are free again for the next try.
      expect((await init(app, created.id, both, 10)).status).toBe(201);
      expect(requestRow(created.id).reservedUploads).toBe(2);
    });

    it("aborts the upload and gives the slot and the quota back when storage cannot finish it", async () => {
      const app = createApp({ quota: true });
      const created = await createRequest(app);
      const { uid, finalize, body } = await openFilled(app, created, 10);
      vi.spyOn(storage, "finalizeChunkedUpload").mockRejectedValueOnce(
        new Error("multipart upload failed"),
      );
      const abort = vi.spyOn(storage, "abortChunkedUpload");
      expect((await app.request(finalize, json(body))).status).toBe(500);
      expect(abort).toHaveBeenCalledWith(uid);
      expect(await storage.exists(uid)).toBe(false);
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 0, finishedUploads: 0 });
      expect(uploadRows()).toHaveLength(0);
      expect(released).toBe(1);
      expect(recorded).toEqual([]);
    });

    it("drops the blob and gives the slot and the quota back when the row cannot be stored", async () => {
      const app = createApp({ quota: true });
      const created = await createRequest(app);
      const { uid, finalize, body } = await openFilled(app, created, 10);
      vi.spyOn(dbCtx.db, "transaction").mockImplementationOnce(() => {
        throw new Error("disk I/O error");
      });
      expect((await app.request(finalize, json(body))).status).toBe(500);
      expect(await storage.exists(uid)).toBe(false);
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 0, finishedUploads: 0 });
      expect(uploadRows()).toHaveLength(0);
      expect(released).toBe(1);
      expect(recorded).toEqual([]);
    });

    it("knows a deleted request by its foreign key error when Drizzle wraps it", async () => {
      const app = createApp({ quota: true });
      const created = await createRequest(app);
      const { uid, finalize, body } = await openFilled(app, created, 10);
      await app.request(`/api/inbox/${created.id}`, {
        method: "DELETE",
        headers: created.headers.owner,
      });
      // An async driver wraps the error of SQLite, so its code sits on the cause.
      const transaction = dbCtx.db.transaction.bind(dbCtx.db);
      vi.spyOn(dbCtx.db, "transaction").mockImplementationOnce((run) => {
        try {
          return transaction(run);
        } catch (err) {
          throw new DrizzleQueryError("insert into request_uploads", [], err as Error);
        }
      });
      const res = await app.request(finalize, json(body));
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "File request not found" });
      expect(await storage.exists(uid)).toBe(false);
      expect(uploadRows()).toHaveLength(0);
      expect(released).toBe(1);
      expect(recorded).toEqual([]);
    });

    it("keeps sessions of one request away from another", async () => {
      const app = createApp();
      const first = await createRequest(app);
      const second = await createRequest(app);
      const opened = await init(app, first.id, first.headers.upload, 10);
      const { id: uid } = (await opened.json()) as { id: string };
      const chunk = await app.request(`/api/request/${second.id}/upload/${uid}/chunk?index=0`, {
        method: "POST",
        body: new Uint8Array(10),
      });
      expect(chunk.status).toBe(404);
      const body = await finalizeBody(second.recipient, second.id, uid, generateSecret());
      expect(
        (await app.request(`/api/request/${second.id}/upload/${uid}/finalize`, json(body))).status,
      ).toBe(404);
    });

    it("refuses a finalize after the request was deleted and drops the blob", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const opened = await init(app, created.id, created.headers.upload, 10);
      const { id: uid } = (await opened.json()) as { id: string };
      await app.request(`/api/request/${created.id}/upload/${uid}/chunk?index=0`, {
        method: "POST",
        body: new Uint8Array(10),
      });
      await app.request(`/api/inbox/${created.id}`, {
        method: "DELETE",
        headers: created.headers.owner,
      });
      const body = await finalizeBody(created.recipient, created.id, uid, generateSecret());
      expect(
        (await app.request(`/api/request/${created.id}/upload/${uid}/finalize`, json(body))).status,
      ).toBe(404);
      expect(await storage.exists(uid)).toBe(false);
    });

    it("gives reservations back at startup, since no session survives a restart", async () => {
      const app = createApp();
      const created = await createRequest(app, { maxUploads: 2 });
      await uploadInto(app, created, new Uint8Array(10));
      expect((await init(app, created.id, created.headers.upload, 30)).status).toBe(201);
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 2 });

      // A new route is what a restart creates.
      const restarted = createApp();
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 1 });
      expect((await init(restarted, created.id, created.headers.upload, 30)).status).toBe(201);
    });

    it("gives the slot back when a chunk fails", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const opened = await init(app, created.id, created.headers.upload, 10);
      const { id: uid } = (await opened.json()) as { id: string };
      vi.spyOn(storage, "appendChunk").mockRejectedValueOnce(new Error("disk full"));
      const chunk = await app.request(`/api/request/${created.id}/upload/${uid}/chunk?index=0`, {
        method: "POST",
        body: new Uint8Array(10),
      });
      expect(chunk.status).toBe(500);
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 0 });
    });

    it("gives the slot back at once when the sender cancels", async () => {
      const app = createApp();
      const created = await createRequest(app, { maxUploads: 1 });
      const other = await createRequest(app);
      const opened = await init(app, created.id, created.headers.upload, 10);
      const { id: uid } = (await opened.json()) as { id: string };
      // Only the request the session belongs to can end it.
      expect(
        (await app.request(`/api/request/${other.id}/upload/${uid}`, { method: "DELETE" })).status,
      ).toBe(404);
      expect(
        (await app.request(`/api/request/${created.id}/upload/${uid}`, { method: "DELETE" }))
          .status,
      ).toBe(200);
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 0 });
      expect(
        (await app.request(`/api/request/${created.id}/upload/${uid}`, { method: "DELETE" }))
          .status,
      ).toBe(404);
      expect((await init(app, created.id, created.headers.upload, 10)).status).toBe(201);
    });

    it("lets a sender cancel even with the upload quota used up", async () => {
      let quotaUsedUp = false;
      const quotaApp = new Hono();
      quotaApp.route(
        "/api/request",
        createRequestRoute({
          storage,
          limiter,
          chunkDir: join(storageCtx.tempDir, "request-chunks"),
          quota: {
            middleware: async (c, next) => {
              if (quotaUsedUp)
                return c.json({ error: "Upload quota exceeded. Try again later." }, 429);
              await next();
            },
            reserve: () => ({ ok: true, reservation: null }),
          },
        }),
      );
      const { id, headers } = await createRequest(quotaApp);
      const opened = await init(quotaApp, id, headers.upload, 10);
      const { id: uid } = (await opened.json()) as { id: string };
      quotaUsedUp = true;
      expect(
        (await quotaApp.request(`/api/request/${id}/upload/${uid}`, { method: "DELETE" })).status,
      ).toBe(200);
      expect(requestRow(id).reservedUploads).toBe(0);
    });

    it("refuses an empty chunk", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const opened = await init(app, created.id, created.headers.upload, 10);
      const { id: uid } = (await opened.json()) as { id: string };
      const chunk = await app.request(`/api/request/${created.id}/upload/${uid}/chunk?index=5`, {
        method: "POST",
        body: new Uint8Array(0),
      });
      expect(chunk.status).toBe(400);
    });

    it("counts the upload against the sender's quota", async () => {
      const quotaApp = new Hono();
      quotaApp.route(
        "/api/request",
        createRequestRoute({
          storage,
          limiter,
          chunkDir: join(storageCtx.tempDir, "request-chunks"),
          quota: {
            middleware: async (c) =>
              c.json({ error: "Upload quota exceeded. Try again later." }, 429),
            reserve: () => ({ ok: true, reservation: null }),
          },
        }),
      );
      const { id, headers } = await createRequest(quotaApp);
      expect((await init(quotaApp, id, headers.upload, 10)).status).toBe(429);
      expect(requestRow(id).reservedUploads).toBe(0);
    });

    it("is not reachable through the routes of normal uploads", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const uid = await uploadInto(app, created, new Uint8Array(10));
      expect((await app.request(`/api/info/${uid}`)).status).toBe(404);
      expect((await app.request(`/api/exists/${uid}`)).status).not.toBe(200);
      expect(
        (
          await app.request(`/api/download/${uid}`, {
            headers: { "X-Auth-Token": created.headers.inbox["X-Inbox-Token"] },
          })
        ).status,
      ).toBe(404);
    });
  });

  // ── The inbox ───────────────────────────────────────

  describe("inbox", () => {
    it("looks like a missing request without the right token", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app);
      expect((await app.request(`/api/inbox/${id}`)).status).toBe(404);
      expect(
        (
          await app.request(`/api/inbox/${id}`, {
            headers: { "X-Inbox-Token": headers.upload["X-Upload-Token"] },
          })
        ).status,
      ).toBe(404);
      expect(
        (await app.request(`/api/inbox/${crypto.randomUUID()}`, { headers: headers.inbox })).status,
      ).toBe(404);
    });

    it("locks a request with a password for an IP after too many wrong tokens", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app, { hasPassword: true });
      for (let i = 0; i < 3; i++) {
        await app.request(`/api/inbox/${id}`, {
          headers: { "X-Inbox-Token": fakeBase64urlToken() },
        });
      }
      const locked = await app.request(`/api/inbox/${id}`, { headers: headers.inbox });
      expect(locked.status).toBe(429);
      expect(locked.headers.get("Retry-After")).toBeTruthy();
      // Owner endpoints count against the same lock.
      expect(
        (await app.request(`/api/inbox/${id}`, { method: "DELETE", headers: headers.owner }))
          .status,
      ).toBe(429);
    });

    it("evaluates no more guesses than the lockout allows when they arrive together", async () => {
      const app = createApp();
      const { id } = await createRequest(app, { hasPassword: true });
      // Requests that arrive together, like ones pipelined on one connection, all passed the
      // first check while the lookup was pending, so every guess was evaluated.
      const statuses = (
        await Promise.all(
          Array.from({ length: 10 }, () =>
            app.request(`/api/inbox/${id}`, { headers: { "X-Inbox-Token": fakeBase64urlToken() } }),
          ),
        )
      ).map((res) => res.status);
      expect(statuses.filter((s) => s === 404)).toHaveLength(3);
      expect(statuses.filter((s) => s === 429)).toHaveLength(7);
    });

    it("does not count a request without a well-formed token, which a foreign page can send", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app);
      for (let i = 0; i < 5; i++) {
        expect((await app.request(`/api/inbox/${id}`)).status).toBe(404);
        expect(
          (await app.request(`/api/inbox/${id}`, { headers: { "X-Inbox-Token": "junk" } })).status,
        ).toBe(404);
      }
      expect(
        (await app.request(`/api/inbox/${id}?${APART}`, { headers: headers.inbox })).status,
      ).toBe(200);
    });

    it("never locks a request without a password, whose tokens nobody can guess", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app);
      for (let i = 0; i < 5; i++) {
        await app.request(`/api/inbox/${id}`, {
          headers: { "X-Inbox-Token": fakeBase64urlToken() },
        });
      }
      expect(
        (await app.request(`/api/inbox/${id}?${APART}`, { headers: headers.inbox })).status,
      ).toBe(200);
    });

    it("looks like a missing request for an ID that is no lower-case UUID", async () => {
      const app = createApp();
      const { id, headers } = await createRequest(app);
      for (const other of ["not-a-uuid", id.toUpperCase()]) {
        expect((await app.request(`/api/inbox/${other}`, { headers: headers.inbox })).status).toBe(
          404,
        );
        expect(
          (await app.request(`/api/inbox/${other}`, { method: "DELETE", headers: headers.owner }))
            .status,
        ).toBe(404);
      }
      expect(requestRow(id)).toBeDefined();
    });

    it("never locks a request ID that does not exist", async () => {
      const app = createApp();
      const id = crypto.randomUUID();
      for (let i = 0; i < 5; i++) {
        expect(
          (
            await app.request(`/api/inbox/${id}`, {
              headers: { "X-Inbox-Token": fakeBase64urlToken() },
            })
          ).status,
        ).toBe(404);
      }
    });

    it("counts finished uploads as used, deleted ones included", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const uid = await uploadInto(app, created, new Uint8Array(10));
      await app.request(`/api/inbox/${created.id}/file/${uid}`, {
        method: "DELETE",
        headers: created.headers.owner,
      });
      expect((await init(app, created.id, created.headers.upload, 5)).status).toBe(201);
      const inbox = (await (
        await app.request(`/api/inbox/${created.id}?${APART}`, { headers: created.headers.inbox })
      ).json()) as Record<string, unknown>;
      expect(inbox).toMatchObject({ open: true, usedUploads: 1, usedBytes: 10, uploads: [] });
      expect(typeof inbox.createdAt).toBe("string");
    });

    describe("metadata of the uploads", () => {
      /** The most metadata one upload may bring. */
      const LARGE = 75_000;

      /** Adds `count` uploads with metadata of `bytes` to a request, straight into the table. */
      function fill(requestId: string, count: number, bytes: number) {
        const ids = Array.from({ length: count }, () => crypto.randomUUID());
        for (const [i, id] of ids.entries()) {
          dbCtx.db
            .insert(requestUploads)
            .values({
              id,
              requestId,
              size: 10,
              fileCount: 1,
              salt: Buffer.alloc(16),
              wrapEnc: Buffer.alloc(WRAP_ENC_LENGTH[suite]),
              wrapCiphertext: Buffer.alloc(48),
              encryptedMeta: Buffer.alloc(bytes, i),
              metaNonce: Buffer.alloc(12, i),
              storagePath: `${id}.bin`,
              maxDownloads: 5,
              expiresAt: new Date(Date.now() + 86_400_000),
              createdAt: new Date(),
            })
            .run();
        }
        return ids;
      }

      type Page = {
        uploads: {
          id: string;
          encryptedMeta: string | null;
          metaNonce: string | null;
          wrapEnc: string | null;
          wrapCiphertext: string | null;
        }[];
      };

      it("lists many uploads in a small answer", async () => {
        const app = createApp();
        const { id, headers } = await createRequest(app);
        const ids = fill(id, 100, LARGE);
        const res = await app.request(`/api/inbox/${id}?${APART}`, { headers: headers.inbox });
        expect(res.status).toBe(200);
        const text = await res.text();
        expect(text.length).toBeLessThan(100 * 1024);
        const { uploads } = JSON.parse(text) as { uploads: Record<string, unknown>[] };
        expect(uploads.map((upload) => upload.id).sort()).toEqual([...ids].sort());
        expect(uploads[0]).not.toHaveProperty("encryptedMeta");
        expect(uploads[0]).not.toHaveProperty("metaNonce");
        expect(uploads[0]).not.toHaveProperty("wrapEnc");
        expect(uploads[0]).not.toHaveProperty("wrapCiphertext");
      });

      it("keeps the wraps of P-256 in the listing of 3.8.0 and sends others to an update", async () => {
        const app = createApp();
        const { id, headers } = await createRequest(app);
        fill(id, 2, 40);
        const res = await app.request(`/api/inbox/${id}?metadata=omit`, { headers: headers.inbox });
        const body = (await res.json()) as { error?: string; uploads?: { wrapEnc: string }[] };
        if (suite === REQUEST_SUITE_P256) {
          expect(res.status).toBe(200);
          expect(body.uploads!.map((upload) => fromBase64url(upload.wrapEnc).length)).toEqual([
            WRAP_ENC_LENGTH[suite],
            WRAP_ENC_LENGTH[suite],
          ]);
        } else {
          expect(res.status).toBe(400);
          expect(body).toEqual({ error: expect.stringContaining("Update the SkySend CLI") });
        }
      });

      it("counts the wraps towards the size of one answer", async () => {
        const app = createApp();
        const { id, headers } = await createRequest(app);
        // With the metadata alone, all of them would fit exactly.
        const ids = fill(id, 30, MAX_METADATA_PER_ANSWER / 30);
        const res = await app.request(`/api/inbox/${id}/metadata?ids=${ids.join(",")}`, {
          headers: headers.inbox,
        });
        const { uploads } = (await res.json()) as Page;
        expect(uploads).toHaveLength(29);
        expect(fromBase64url(uploads[0]!.wrapEnc!)).toHaveLength(WRAP_ENC_LENGTH[suite]);
        expect(fromBase64url(uploads[0]!.wrapCiphertext!)).toHaveLength(48);
      });

      it("keeps the metadata in the listing for a client that does not ask without", async () => {
        const app = createApp();
        const { id, headers } = await createRequest(app);
        fill(id, Math.floor(MAX_METADATA_PER_ANSWER / LARGE), LARGE);
        const fits = await app.request(`/api/inbox/${id}?wraps=omit`, { headers: headers.inbox });
        expect(fits.status).toBe(200);
        const { uploads } = (await fits.json()) as { uploads: { encryptedMeta: string }[] };
        expect(fromBase64url(uploads[0]!.encryptedMeta).byteLength).toBe(LARGE);

        fill(id, 1, LARGE);
        const tooLarge = await app.request(`/api/inbox/${id}?wraps=omit`, {
          headers: headers.inbox,
        });
        expect(tooLarge.status).toBe(413);
        expect(((await tooLarge.json()) as { error: string }).error).toContain(
          "Update the SkySend CLI",
        );
      });

      it("answers the metadata in pages, in the order asked for", async () => {
        const app = createApp();
        const { id, headers } = await createRequest(app);
        const ids = fill(id, 30, LARGE);
        const res = await app.request(`/api/inbox/${id}/metadata?ids=${ids.join(",")}`, {
          headers: headers.inbox,
        });
        expect(res.status).toBe(200);
        const { uploads } = (await res.json()) as Page;
        expect(uploads.map((upload) => upload.id)).toEqual(
          ids.slice(0, Math.floor(MAX_METADATA_PER_ANSWER / LARGE)),
        );
        expect(fromBase64url(uploads[1]!.encryptedMeta!)).toEqual(new Uint8Array(LARGE).fill(1));
        expect(fromBase64url(uploads[1]!.metaNonce!)).toEqual(new Uint8Array(12).fill(1));
      });

      it("answers null for an upload that is gone, unknown or of another request", async () => {
        const app = createApp();
        const { id, headers } = await createRequest(app);
        const other = await createRequest(app);
        const [mine, expired] = fill(id, 2, 40) as [string, string];
        const [foreign] = fill(other.id, 1, 40) as [string];
        dbCtx.db
          .update(requestUploads)
          .set({ expiresAt: new Date(Date.now() - 1000) })
          .where(eq(requestUploads.id, expired))
          .run();
        const asked = [expired, foreign, crypto.randomUUID(), mine];
        const res = await app.request(`/api/inbox/${id}/metadata?ids=${asked.join(",")}`, {
          headers: headers.inbox,
        });
        const { uploads } = (await res.json()) as Page;
        expect(uploads.map((upload) => upload.id)).toEqual(asked);
        expect(uploads.map((upload) => upload.encryptedMeta !== null)).toEqual([
          false,
          false,
          false,
          true,
        ]);
      });

      it("needs the inbox token and one to 50 upload IDs", async () => {
        const app = createApp();
        const { id, headers } = await createRequest(app);
        const ids = (count: number) =>
          Array.from({ length: count }, () => crypto.randomUUID()).join(",");
        const status = async (query: string, init: Record<string, string> = headers.inbox) =>
          (await app.request(`/api/inbox/${id}/metadata${query}`, { headers: init })).status;
        expect(await status(`?ids=${ids(1)}`, {})).toBe(404);
        expect(
          await status(`?ids=${ids(1)}`, { "X-Inbox-Token": headers.upload["X-Upload-Token"] }),
        ).toBe(404);
        expect(await status(`?ids=${ids(50)}`)).toBe(200);
        expect(await status(`?ids=${ids(51)}`)).toBe(400);
        expect(await status("?ids=")).toBe(400);
        expect(await status("")).toBe(400);
        expect(await status("?ids=abc")).toBe(400);
      });
    });

    it("keeps reading and managing apart", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const uid = await uploadInto(app, created, new Uint8Array(10));
      const asReader = { "X-Inbox-Owner-Token": created.headers.inbox["X-Inbox-Token"] };
      expect(
        (await app.request(`/api/inbox/${created.id}/close`, { method: "POST", headers: asReader }))
          .status,
      ).toBe(404);
      expect(
        (
          await app.request(`/api/inbox/${created.id}/file/${uid}`, {
            method: "DELETE",
            headers: asReader,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await app.request(`/api/inbox/${created.id}`, {
            headers: { "X-Inbox-Token": created.headers.owner["X-Inbox-Owner-Token"] },
          })
        ).status,
      ).toBe(404);
    });

    it("deletes one upload but keeps its slot used", async () => {
      const app = createApp();
      const created = await createRequest(app, { maxUploads: 1 });
      const uid = await uploadInto(app, created, new Uint8Array(10));
      const res = await app.request(`/api/inbox/${created.id}/file/${uid}`, {
        method: "DELETE",
        headers: created.headers.owner,
      });
      expect(res.status).toBe(200);
      expect(await storage.exists(uid)).toBe(false);
      expect(dbCtx.db.select().from(requestUploads).all()).toHaveLength(0);
      expect((await init(app, created.id, created.headers.upload, 10)).status).toBe(409);
    });

    it("never touches an upload of another request", async () => {
      const app = createApp();
      const first = await createRequest(app);
      const second = await createRequest(app);
      const uid = await uploadInto(app, first, new Uint8Array(10));
      expect(
        (
          await app.request(`/api/inbox/${second.id}/file/${uid}`, {
            headers: second.headers.inbox,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await app.request(`/api/inbox/${second.id}/file/${uid}`, {
            method: "DELETE",
            headers: second.headers.owner,
          })
        ).status,
      ).toBe(404);
      expect(await storage.exists(uid)).toBe(true);
    });

    function downloadCount(uid: string) {
      return dbCtx.db.select().from(requestUploads).where(eq(requestUploads.id, uid)).get()!
        .downloadCount;
    }

    it("needs the inbox token to download an upload and counts nothing without it", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const uid = await uploadInto(app, created, new Uint8Array(10));
      const file = `/api/inbox/${created.id}/file/${uid}`;
      for (const token of [
        undefined,
        fakeBase64urlToken(),
        created.headers.owner["X-Inbox-Owner-Token"],
        created.headers.upload["X-Upload-Token"],
      ]) {
        const res = await app.request(file, { headers: token ? { "X-Inbox-Token": token } : {} });
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "File request not found" });
      }
      expect(downloadCount(uid)).toBe(0);
    });

    it("answers an upload ID that is no lower-case UUID like a missing upload", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const uid = await uploadInto(app, created, new Uint8Array(10));
      for (const other of ["not-a-uuid", uid.toUpperCase()]) {
        const file = `/api/inbox/${created.id}/file/${other}`;
        const download = await app.request(file, { headers: created.headers.inbox });
        expect(download.status).toBe(404);
        expect(await download.json()).toEqual({ error: "Upload not found" });
        const deleted = await app.request(file, {
          method: "DELETE",
          headers: created.headers.owner,
        });
        expect(deleted.status).toBe(404);
      }
      expect(await storage.exists(uid)).toBe(true);
      expect(downloadCount(uid)).toBe(0);
    });

    it("reports a blob missing from storage and counts no download", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const uid = await uploadInto(app, created, new Uint8Array(10));
      await storage.delete(uid);
      const res = await app.request(`/api/inbox/${created.id}/file/${uid}`, {
        headers: created.headers.inbox,
      });
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "File not found on disk" });
      expect(downloadCount(uid)).toBe(0);
    });

    it("never counts past the limit when a parallel download took the last one", async () => {
      const app = createApp();
      const created = await createRequest(app, { downloads: 1 });
      const data = crypto.getRandomValues(new Uint8Array(10));
      const uid = await uploadInto(app, created, data);
      const file = `/api/inbox/${created.id}/file/${uid}`;
      // The other download runs to its end while this one looks for the blob, after both
      // found a download left.
      const exists = storage.exists.bind(storage);
      let parallel: Response | undefined;
      vi.spyOn(storage, "exists").mockImplementationOnce(async (id) => {
        parallel = await app.request(file, { headers: created.headers.inbox });
        return exists(id);
      });
      const res = await app.request(file, { headers: created.headers.inbox });
      expect(res.status).toBe(410);
      expect(await res.json()).toEqual({ error: "Upload is no longer available" });
      expect(parallel?.status).toBe(200);
      expect(new Uint8Array(await parallel!.arrayBuffer())).toEqual(data);
      expect(downloadCount(uid)).toBe(1);
    });

    it("hands out a presigned URL when the storage has one, and counts the download", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const uid = await uploadInto(app, created, new Uint8Array(10));
      const url = `https://bucket.example.com/${uid}.bin?X-Amz-Signature=abc`;
      vi.spyOn(storage, "supportsPresignedUrls").mockReturnValue(true);
      const presign = vi.spyOn(storage, "getPresignedDownloadUrl").mockResolvedValue(url);
      const res = await app.request(`/api/inbox/${created.id}/file/${uid}`, {
        headers: created.headers.inbox,
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ url, size: 10, fileCount: 1 });
      expect(presign).toHaveBeenCalledWith(uid, expect.any(Date));
      expect(downloadCount(uid)).toBe(1);
    });

    it("deletes the request with every upload in it", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const uids = [
        await uploadInto(app, created, new Uint8Array(10)),
        await uploadInto(app, created, new Uint8Array(20)),
      ];
      const res = await app.request(`/api/inbox/${created.id}`, {
        method: "DELETE",
        headers: created.headers.owner,
      });
      expect(res.status).toBe(200);
      for (const uid of uids) expect(await storage.exists(uid)).toBe(false);
      expect(dbCtx.db.select().from(fileRequests).all()).toHaveLength(0);
      expect(dbCtx.db.select().from(requestUploads).all()).toHaveLength(0);
    });

    it("kills every link of a deleted request while the storage refuses, and retries the blobs", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const uid = await uploadInto(app, created, new Uint8Array(10));
      // A second upload is complete but not finalized yet.
      const opened = await init(app, created.id, created.headers.upload, 20);
      const { id: late } = (await opened.json()) as { id: string };
      await app.request(`/api/request/${created.id}/upload/${late}/chunk?index=0`, {
        method: "POST",
        body: new Uint8Array(20),
      });
      const refuse = vi.spyOn(storage, "delete").mockRejectedValue(new Error("503"));
      vi.spyOn(console, "warn").mockImplementation(() => {});

      const { inbox, owner, upload } = created.headers;
      const remove = await app.request(`/api/inbox/${created.id}`, {
        method: "DELETE",
        headers: owner,
      });
      expect(remove.status).toBe(200);

      const statuses = await Promise.all([
        app.request(`/api/inbox/${created.id}`, { headers: inbox }),
        app.request(`/api/inbox/${created.id}/file/${uid}`, { headers: inbox }),
        app.request(`/api/request/${created.id}`, { headers: upload }),
        init(app, created.id, upload, 10),
        app.request(
          `/api/request/${created.id}/upload/${late}/finalize`,
          json(await finalizeBody(created.recipient, created.id, late, generateSecret())),
        ),
      ]);
      expect(statuses.map((res) => res.status)).toEqual([404, 404, 404, 404, 404]);
      expect(dbCtx.db.select().from(requestUploads).all()).toHaveLength(0);
      const queued = () => dbCtx.db.select().from(pendingBlobDeletes).all();
      expect(new Set(queued().map((row) => row.id))).toEqual(new Set([uid, late]));

      refuse.mockRestore();
      await runCleanup(storage);
      expect(await storage.exists(uid)).toBe(false);
      expect(await storage.exists(late)).toBe(false);
      expect(queued()).toHaveLength(0);
    });

    it("deletes one upload at once while the storage refuses, and retries its blob", async () => {
      const app = createApp();
      const created = await createRequest(app);
      const uid = await uploadInto(app, created, new Uint8Array(10));
      vi.spyOn(storage, "delete").mockRejectedValueOnce(new Error("503"));
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const file = `/api/inbox/${created.id}/file/${uid}`;
      const res = await app.request(file, { method: "DELETE", headers: created.headers.owner });
      expect(res.status).toBe(200);
      expect((await app.request(file, { headers: created.headers.inbox })).status).toBe(404);
      expect(await storage.exists(uid)).toBe(true);
      await runCleanup(storage);
      expect(await storage.exists(uid)).toBe(false);
    });
  });

  // ── Cleanup ─────────────────────────────────────────

  describe("cleanup", () => {
    it("removes expired request uploads and requests that are over and empty", async () => {
      const app = createApp();
      const kept = await createRequest(app);
      const keptUpload = await uploadInto(app, kept, new Uint8Array(10));
      const expired = await createRequest(app);
      const expiredUpload = await uploadInto(app, expired, new Uint8Array(10));
      const empty = await createRequest(app);
      const recent = await createRequest(app);

      const past = (ms: number) => new Date(Date.now() - ms);
      dbCtx.db
        .update(requestUploads)
        .set({ expiresAt: past(1000) })
        .where(eq(requestUploads.id, expiredUpload))
        .run();
      // Over for two hours, so past the grace for running sessions.
      for (const id of [kept.id, expired.id, empty.id]) {
        dbCtx.db
          .update(fileRequests)
          .set({ closesAt: past(2 * 3600_000) })
          .where(eq(fileRequests.id, id))
          .run();
      }
      // Over for a minute only, a session may still finish.
      dbCtx.db
        .update(fileRequests)
        .set({ closesAt: past(60_000) })
        .where(eq(fileRequests.id, recent.id))
        .run();

      expect(await runCleanup(storage)).toBe(3);
      expect(await storage.exists(expiredUpload)).toBe(false);
      expect(await storage.exists(keptUpload)).toBe(true);
      const left = dbCtx.db
        .select({ id: fileRequests.id })
        .from(fileRequests)
        .all()
        .map((r) => r.id)
        .sort();
      expect(left).toEqual([kept.id, recent.id].sort());
    });
  });

  // ── WebSocket uploads into a request ───────────────

  describe("websocket uploads", () => {
    /** Opens the WebSocket of a request the way a browser would and returns its handlers. */
    async function connect(app: Hono, id: string, mock: ReturnType<typeof createMockUpgrade>) {
      await app.request(`/api/request/${id}/upload/ws`);
      return mock.getEvents() as WSEvents;
    }

    function wsInit(token: string, size: number) {
      return JSON.stringify({
        type: "init",
        request: {
          uploadToken: token,
          salt: toBase64url(generateSalt()),
          contentLength: size,
          fileCount: 1,
        },
      });
    }

    async function wsFinalize(
      recipient: RequestRecipient,
      requestId: string,
      uploadId: string,
      secret: Uint8Array,
    ) {
      return JSON.stringify({
        type: "finalize",
        ...(await finalizeBody(recipient, requestId, uploadId, secret)),
      });
    }

    it("refuses to start the WebSocket transport without the budget it shares with normal uploads", () => {
      // GHSA-rmc2-p8pp-4vmh: a budget of its own would let both transports fill twice the limit.
      expect(() =>
        createRequestRoute({
          storage,
          limiter,
          chunkDir: join(storageCtx.tempDir, "request-chunks"),
          upgradeWebSocket: createMockUpgrade().upgrade,
        }),
      ).toThrow("The WebSocket transport needs the shared buffer memory");
    });

    it("uploads into a request the same way as a normal upload and the requester unwraps it", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade, quota: true });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      const data = crypto.getRandomValues(new Uint8Array(64));
      const secret = generateSecret();

      await events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 64)),
        fake.ws,
      );
      const ready = fake.allJson().find((m) => m.type === "ready") as { id: string };
      expect(ready.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(requestRow(created.id).reservedUploads).toBe(1);

      await events.onMessage!(msgEvent(data.buffer), fake.ws);
      await events.onMessage!(
        msgEvent(await wsFinalize(created.recipient, created.id, ready.id, secret)),
        fake.ws,
      );
      expect(fake.lastJson()).toMatchObject({ type: "done", id: ready.id });
      expect(fake.closed).toMatchObject({ code: 1000 });
      expect(requestRow(created.id)).toMatchObject({
        reservedUploads: 1,
        finishedUploads: 1,
        finishedBytes: 64,
      });
      expect(recorded).toEqual([["hashed-ip", 64]]);

      const row = dbCtx.db
        .select()
        .from(requestUploads)
        .where(eq(requestUploads.id, ready.id))
        .get()!;
      const { inboxKey } = await deriveInboxKeys(created.request.local.inboxSecret);
      const key = await openRequestKey(
        created.request.server.vault,
        created.request.server.vaultNonce,
        inboxKey,
        created.request.server.brief,
        loadRequestKem,
      );
      const unwrapped = await unwrapFileSecret(key, created.id, ready.id, {
        enc: new Uint8Array(row.wrapEnc),
        ciphertext: new Uint8Array(row.wrapCiphertext),
      });
      expect(unwrapped).toEqual(secret);

      const file = await app.request(`/api/inbox/${created.id}/file/${ready.id}`, {
        headers: created.headers.inbox,
      });
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(data);
    });

    it("stores an upload with the downloads of its request", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app, { downloads: 2 });
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      await events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 8)),
        fake.ws,
      );
      const ready = fake.allJson().find((m) => m.type === "ready") as { id: string };
      await events.onMessage!(msgEvent(new Uint8Array(8).buffer), fake.ws);
      await events.onMessage!(
        msgEvent(await wsFinalize(created.recipient, created.id, ready.id, generateSecret())),
        fake.ws,
      );
      const row = dbCtx.db
        .select()
        .from(requestUploads)
        .where(eq(requestUploads.id, ready.id))
        .get()!;
      expect(row.maxDownloads).toBe(2);
    });

    it("holds the second slot of a submission and hands it over in the done frame", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app, { maxUploads: 2 });
      const token = created.headers.upload["X-Upload-Token"];
      const send = async (extra: Record<string, unknown>) => {
        const events = await connect(app, created.id, mock);
        const fake = createFakeWs();
        const frame = JSON.parse(wsInit(token, 8)) as { request: Record<string, unknown> };
        Object.assign(frame.request, extra);
        await events.onMessage!(msgEvent(JSON.stringify(frame)), fake.ws);
        const ready = fake.allJson().find((m) => m.type === "ready") as { id: string };
        await events.onMessage!(msgEvent(new Uint8Array(8).buffer), fake.ws);
        await events.onMessage!(
          msgEvent(await wsFinalize(created.recipient, created.id, ready.id, generateSecret())),
          fake.ws,
        );
        return fake.lastJson() as { type: string; hold?: string };
      };

      const files = await send({ reserveNext: true });
      expect(files).toMatchObject({ type: "done", hold: expect.stringMatching(/^[\w-]{22}$/) });
      expect(requestRow(created.id).reservedUploads).toBe(2);
      const note = await send({ hold: files.hold });
      expect(note.type).toBe("done");
      expect(note.hold).toBeUndefined();
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 2, finishedUploads: 2 });
    });

    it("refuses a wrong upload token like the HTTP init and reserves nothing", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      await events.onMessage!(msgEvent(wsInit(fakeBase64urlToken(), 10)), fake.ws);
      expect(fake.lastJson()).toMatchObject({ type: "error", status: 404 });
      expect(requestRow(created.id).reservedUploads).toBe(0);
    });

    /** Sends one init frame on a new socket and returns what the server answered. */
    async function sendInit(
      app: Hono,
      id: string,
      mock: ReturnType<typeof createMockUpgrade>,
      frame: unknown,
    ) {
      const events = await connect(app, id, mock);
      const fake = createFakeWs();
      await events.onMessage!(msgEvent(JSON.stringify(frame)), fake.ws);
      return { reply: fake.lastJson(), closed: fake.closed };
    }

    it("refuses an init frame that does not hold a request upload, and reserves nothing", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade, quota: true });
      const created = await createRequest(app);
      const valid = JSON.parse(wsInit(created.headers.upload["X-Upload-Token"], 10)) as {
        type: string;
        request: Record<string, unknown>;
      };
      for (const frame of [
        { type: "init" },
        { ...valid, headers: {} },
        { type: "init", request: { ...valid.request, salt: "short" } },
        { type: "init", request: { ...valid.request, contentLength: 0 } },
        { type: "init", request: { ...valid.request, fileCount: 1.5 } },
        { type: "init", request: { ...valid.request, hold: "short" } },
        { type: "init", request: { ...valid.request, publicKey: "x" } },
      ]) {
        const { reply, closed } = await sendInit(app, created.id, mock, frame);
        expect(reply).toEqual({ type: "error", message: "Invalid upload headers", status: 400 });
        expect(closed).toMatchObject({ code: 1008 });
      }
      expect(requestRow(created.id).reservedUploads).toBe(0);
      expect(released).toBe(0);
    });

    it("refuses an ID that is no lower-case UUID like a missing request", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app);
      const frame = JSON.parse(wsInit(created.headers.upload["X-Upload-Token"], 10)) as unknown;
      for (const id of ["not-a-uuid", created.id.toUpperCase()]) {
        const { reply } = await sendInit(app, id, mock, frame);
        expect(reply).toEqual({ type: "error", message: "File request not found", status: 404 });
      }
      expect(requestRow(created.id).reservedUploads).toBe(0);
    });

    it("refuses an upload above FILE_MAX_SIZE or with too many files like the HTTP init", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, FILE_MAX_SIZE: 50 });
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade, quota: true });
      const created = await createRequest(app);
      const frame = (request: Record<string, unknown>) => {
        const parsed = JSON.parse(wsInit(created.headers.upload["X-Upload-Token"], 10)) as {
          request: Record<string, unknown>;
        };
        Object.assign(parsed.request, request);
        return parsed;
      };
      const tooLarge = await sendInit(app, created.id, mock, frame({ contentLength: 51 }));
      expect(tooLarge.reply).toMatchObject({ type: "error", status: 413 });
      const tooMany = await sendInit(app, created.id, mock, frame({ fileCount: 33 }));
      expect(tooMany.reply).toEqual({
        type: "error",
        message: "Maximum 32 files per upload",
        status: 400,
      });
      expect(requestRow(created.id).reservedUploads).toBe(0);
      expect(released).toBe(0);
      await sendInit(app, created.id, mock, frame({ contentLength: 50, fileCount: 32 }));
      expect(requestRow(created.id).reservedUploads).toBe(1);
    });

    it("names a full request with the status of the HTTP init", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app, { maxUploads: 1 });
      expect((await init(app, created.id, created.headers.upload, 10)).status).toBe(201);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      await events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)),
        fake.ws,
      );
      expect(fake.lastJson()).toMatchObject({
        type: "error",
        message: "File request is full",
        status: 409,
      });
    });

    it("checks the sender's quota before it reserves", async () => {
      const mock = createMockUpgrade();
      const app = createApp({
        upgradeWebSocket: mock.upgrade,
        quota: true,
        quotaRefusal: "Upload quota exceeded. Try again later.",
      });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      await events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)),
        fake.ws,
      );
      expect(fake.lastJson()).toMatchObject({ type: "error", status: 429 });
      expect(requestRow(created.id).reservedUploads).toBe(0);
    });

    it("gives the quota reservation back exactly once when the socket closes", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade, quota: true });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      await events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)),
        fake.ws,
      );
      await events.onClose!(new CloseEvent("close"), fake.ws);
      expect(released).toBe(1);
      expect(recorded).toEqual([]);
    });

    it("gives the quota reservation back when the request refuses the upload", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade, quota: true });
      const created = await createRequest(app, { maxSize: 5 });
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      await events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)),
        fake.ws,
      );
      expect(fake.lastJson()).toMatchObject({ type: "error" });
      expect(released).toBe(1);
      expect(requestRow(created.id).reservedUploads).toBe(0);
    });

    it("gives the slot back when the socket closes before finalize", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      await events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)),
        fake.ws,
      );
      expect(requestRow(created.id).reservedUploads).toBe(1);
      await events.onClose!(new CloseEvent("close"), fake.ws);
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 0 });
    });

    it("refuses a broken finalize, drops the blob and gives the slot back", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      await events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)),
        fake.ws,
      );
      const ready = fake.allJson().find((m) => m.type === "ready") as { id: string };
      await events.onMessage!(msgEvent(new Uint8Array(10).buffer), fake.ws);
      await events.onMessage!(
        msgEvent(JSON.stringify({ type: "finalize", wrapEnc: "x" })),
        fake.ws,
      );
      expect(fake.lastJson()).toMatchObject({ type: "error", status: 400 });
      expect(await storage.exists(ready.id)).toBe(false);
      expect(requestRow(created.id).reservedUploads).toBe(0);
      expect(dbCtx.db.select().from(requestUploads).all()).toHaveLength(0);
    });

    it("refuses a finalize after the request was deleted and drops the blob", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      await events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)),
        fake.ws,
      );
      const ready = fake.allJson().find((m) => m.type === "ready") as { id: string };
      await events.onMessage!(msgEvent(new Uint8Array(10).buffer), fake.ws);
      await app.request(`/api/inbox/${created.id}`, {
        method: "DELETE",
        headers: created.headers.owner,
      });
      await events.onMessage!(
        msgEvent(await wsFinalize(created.recipient, created.id, ready.id, generateSecret())),
        fake.ws,
      );
      expect(fake.lastJson()).toMatchObject({ type: "error", status: 404 });
      expect(await storage.exists(ready.id)).toBe(false);
    });

    it("closes with 1011 and gives everything back when the row cannot be stored", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade, quota: true });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      await events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)),
        fake.ws,
      );
      const ready = fake.allJson().find((m) => m.type === "ready") as { id: string };
      await events.onMessage!(msgEvent(new Uint8Array(10).buffer), fake.ws);
      const finalize = await wsFinalize(created.recipient, created.id, ready.id, generateSecret());
      vi.spyOn(dbCtx.db, "transaction").mockImplementationOnce(() => {
        throw new Error("disk I/O error");
      });
      await events.onMessage!(msgEvent(finalize), fake.ws);

      expect(fake.lastJson()).toEqual({ type: "error", message: "Upload could not be stored" });
      expect(fake.closed).toMatchObject({ code: 1011 });
      expect(await storage.exists(ready.id)).toBe(false);
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 0, finishedUploads: 0 });
      expect(dbCtx.db.select().from(requestUploads).all()).toHaveLength(0);
      expect(released).toBe(1);
      expect(recorded).toEqual([]);
    });

    it("fails only the upload, not the server, when the database errs during the init", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade, quota: true });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      // The adapter does not await onMessage, so a rejection here would end the process.
      vi.spyOn(dbCtx.db.query.fileRequests, "findFirst").mockRejectedValueOnce(
        new Error("database is locked"),
      );
      await expect(
        events.onMessage!(msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)), fake.ws),
      ).resolves.toBeUndefined();

      expect(fake.lastJson()).toEqual({ type: "error", message: "Upload init failed" });
      expect(fake.closed).toMatchObject({ code: 1011 });
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 0 });
      expect(released).toBe(0);
    });

    it("gives the quota back once when claiming the slot fails during the init", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade, quota: true });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      vi.spyOn(dbCtx.db, "update").mockImplementationOnce(() => {
        throw new Error("database is locked");
      });
      await expect(
        events.onMessage!(msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)), fake.ws),
      ).resolves.toBeUndefined();

      expect(fake.lastJson()).toEqual({ type: "error", message: "Upload init failed" });
      expect(fake.closed).toMatchObject({ code: 1011 });
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 0 });
      expect(released).toBe(1);
      expect(recorded).toEqual([]);
    });

    /** Blobs in storage, finished or not. */
    function blobs() {
      return readdirSync(storageCtx.tempDir).filter((name) => name.endsWith(".bin"));
    }

    it("never stores an upload whose slot it gave back when the socket closes during finalize", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app, { maxUploads: 1 });
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      await events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)),
        fake.ws,
      );
      const ready = fake.allJson().find((m) => m.type === "ready") as { id: string };
      await events.onMessage!(msgEvent(new Uint8Array(10).buffer), fake.ws);
      const finalize = await wsFinalize(created.recipient, created.id, ready.id, generateSecret());

      // The close lands while finalize writes the last bytes to storage.
      const append = storage.appendChunk.bind(storage);
      vi.spyOn(storage, "appendChunk").mockImplementationOnce(async (id, stream) => {
        await events.onClose!(new CloseEvent("close"), fake.ws);
        return append(id, stream);
      });
      await events.onMessage!(msgEvent(finalize), fake.ws);

      expect(dbCtx.db.select().from(requestUploads).all()).toHaveLength(0);
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 0, finishedUploads: 0 });
      expect(blobs()).toHaveLength(0);
    });

    it("gives the claim back when the socket closes while the init is checked", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      const opening = events.onMessage!(
        msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 4000)),
        fake.ws,
      );
      await events.onClose!(new CloseEvent("close"), fake.ws);
      await opening;
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 0 });
      expect(blobs()).toHaveLength(0);
    });

    it("refuses a second init on the same socket and leaves nothing behind", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app);
      const events = await connect(app, created.id, mock);
      const fake = createFakeWs();
      const token = created.headers.upload["X-Upload-Token"];
      const first = events.onMessage!(msgEvent(wsInit(token, 10)), fake.ws);
      const second = events.onMessage!(msgEvent(wsInit(token, 10)), fake.ws);
      await Promise.all([first, second]);
      await events.onClose!(new CloseEvent("close"), fake.ws);
      expect(fake.allJson()).toContainEqual({
        type: "error",
        message: "Unexpected message before ready",
      });
      expect(requestRow(created.id)).toMatchObject({ reservedUploads: 0 });
      expect(blobs()).toHaveLength(0);
    });

    it("ends a session that sends nothing for ten minutes and gives its slot back", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      try {
        const mock = createMockUpgrade();
        const app = createApp({ upgradeWebSocket: mock.upgrade });
        const created = await createRequest(app);
        const events = await connect(app, created.id, mock);
        const fake = createFakeWs();
        await events.onMessage!(
          msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 10)),
          fake.ws,
        );
        expect(requestRow(created.id).reservedUploads).toBe(1);
        await vi.advanceTimersByTimeAsync(11 * 60 * 1000);
        expect(fake.lastJson()).toMatchObject({ type: "error", message: "Upload timed out" });
        expect(requestRow(created.id).reservedUploads).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("ends a session that only trickles bytes and gives its slot back", async () => {
      vi.useFakeTimers({
        toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"],
      });
      try {
        const mock = createMockUpgrade();
        const app = createApp({ upgradeWebSocket: mock.upgrade });
        const created = await createRequest(app, { maxSize: 256 * 1024 });
        const events = await connect(app, created.id, mock);
        const fake = createFakeWs();
        await events.onMessage!(
          msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 256 * 1024)),
          fake.ws,
        );
        // The smallest frame every nine minutes never lets ten minutes pass in silence.
        for (let minute = 0; minute < 27; minute += 9) {
          await events.onMessage!(msgEvent(new Uint8Array(MIN_FRAME_BYTES).buffer), fake.ws);
          await vi.advanceTimersByTimeAsync(9 * 60 * 1000);
        }
        expect(fake.lastJson()).toMatchObject({ type: "error", message: "Upload timed out" });
        expect(requestRow(created.id).reservedUploads).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps a slow upload that makes progress, and ends one that never finalizes", async () => {
      const MiB = 1024 * 1024;
      vi.mocked(getConfig).mockReturnValue({
        ...DEFAULT_CONFIG,
        FILE_MAX_SIZE: 8 * MiB,
        FILE_REQUEST_MAX_SIZE: 8 * MiB,
      } as unknown as ReturnType<typeof getConfig>);
      vi.useFakeTimers({
        toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"],
      });
      try {
        const mock = createMockUpgrade();
        const app = createApp({ upgradeWebSocket: mock.upgrade });
        const created = await createRequest(app, { maxSize: 8 * MiB });
        const events = await connect(app, created.id, mock);
        const fake = createFakeWs();
        await events.onMessage!(
          msgEvent(wsInit(created.headers.upload["X-Upload-Token"], 3 * MiB)),
          fake.ws,
        );
        // One MiB every nine minutes is enough to stay, sent as the 256 KiB frames the clients
        // use. A single frame every nine minutes would hit the frame deadline instead.
        for (let i = 0; i < 12; i++) {
          await events.onMessage!(msgEvent(new Uint8Array(MiB / 4).buffer), fake.ws);
          await vi.advanceTimersByTimeAsync((9 * 60 * 1000) / 4);
        }
        expect(fake.allJson().some((m) => m.type === "error")).toBe(false);
        expect(requestRow(created.id).reservedUploads).toBe(1);

        // Every byte is in, but no finalize follows.
        await vi.advanceTimersByTimeAsync(12 * 60 * 1000);
        expect(fake.lastJson()).toMatchObject({ type: "error", message: "Upload timed out" });
        expect(requestRow(created.id).reservedUploads).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("is off with the service, and absent without FILE_UPLOAD_WS", async () => {
      const mock = createMockUpgrade();
      const app = createApp({ upgradeWebSocket: mock.upgrade });
      const created = await createRequest(app);
      vi.mocked(getConfig).mockReturnValue({
        ...DEFAULT_CONFIG,
        ENABLED_SERVICES: ["file", "note"],
      });
      expect((await app.request(`/api/request/${created.id}/upload/ws`)).status).toBe(403);
      vi.mocked(getConfig).mockReturnValue(DEFAULT_CONFIG);
      const withoutWs = createApp();
      expect((await withoutWs.request(`/api/request/${created.id}/upload/ws`)).status).toBe(404);
    });
  });

  it("puts request chunks in their own folder", () => {
    createApp();
    expect(existsSync(join(storageCtx.tempDir, "request-chunks"))).toBe(true);
  });

  it("declares the foreign key of request uploads the way the migration created it", () => {
    // A finalize knows a deleted request by this key, so the schema has to match the database.
    const [fk] = getTableConfig(requestUploads).foreignKeys;
    const reference = fk!.reference();
    expect(reference.foreignTable).toBe(fileRequests);
    expect(reference.columns.map((column) => column.name)).toEqual(["request_id"]);
    expect(reference.foreignColumns.map((column) => column.name)).toEqual(["id"]);
    expect(fk!.onDelete).toBe("cascade");
    expect(dbCtx.sqlite.prepare("PRAGMA foreign_key_list(request_uploads)").all()).toMatchObject([
      { table: "file_requests", from: "request_id", to: "id", on_delete: "CASCADE" },
    ]);
  });
});

describe("createRequestLimiter", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts each identity on its own for one day", () => {
    vi.useFakeTimers();
    const limiter = createRequestLimiter(2);
    expect(limiter.take("ip:1")).toBe(true);
    expect(limiter.take("ip:1")).toBe(true);
    expect(limiter.take("ip:1")).toBe(false);
    expect(limiter.take("ip:2")).toBe(true);
    vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    expect(limiter.take("ip:1")).toBe(true);
  });

  it("is unlimited at 0", () => {
    const limiter = createRequestLimiter(0);
    for (let i = 0; i < 100; i++) expect(limiter.take("ip:1")).toBe(true);
    expect(limiter.peek("ip:1")).toBeNull();
  });

  it("tells what is left without counting, and when the day ends", () => {
    vi.useFakeTimers();
    const limiter = createRequestLimiter(2);
    expect(limiter.peek("ip:1")).toEqual({ remaining: 2, resetsAt: null });
    limiter.take("ip:1");
    expect(limiter.peek("ip:1")).toEqual({ remaining: 1, resetsAt: Date.now() + 86_400_000 });
    limiter.take("ip:1");
    limiter.take("ip:1");
    expect(limiter.peek("ip:1")?.remaining).toBe(0);
    vi.advanceTimersByTime(86_400_000);
    expect(limiter.peek("ip:1")).toEqual({ remaining: 2, resetsAt: null });
  });
});
