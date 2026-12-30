import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import type { Context, MiddlewareHandler, Next } from "hono";
import { eq } from "drizzle-orm";
import { MAX_ENCRYPTED_METADATA_BYTES } from "@skysend/crypto";
import {
  createTestDb,
  createTestStorage,
  insertTestUpload,
  TEST_UUID,
  fakeBase64urlToken,
  heldBackBodies,
} from "./helpers.js";
import { uploads } from "../src/db/schema.js";
import type { FileStorage } from "../src/storage/filesystem.js";
import type { StorageBackend } from "../src/storage/types.js";

// Mock both db and config modules
vi.mock("../src/db/index.js", () => ({
  getDb: vi.fn(),
  checkpointDatabase: vi.fn(),
  initDatabase: vi.fn(),
}));

vi.mock("../src/lib/config.js", () => ({
  getConfig: vi.fn(),
  loadConfig: vi.fn(),
}));

import { runCleanup } from "../src/lib/cleanup.js";
import { getDb } from "../src/db/index.js";
import { getConfig } from "../src/lib/config.js";
import { createConfigRoute } from "../src/routes/config.js";
import { createUploadRoute } from "../src/routes/upload.js";
import { metaRoute } from "../src/routes/meta.js";
import { infoRoute } from "../src/routes/info.js";
import { createDownloadRoute } from "../src/routes/download.js";
import { createPasswordRoute } from "../src/routes/password.js";
import { createDeleteRoute } from "../src/routes/delete.js";
import { existsRoute } from "../src/routes/exists.js";
import { healthRoute } from "../src/routes/health.js";
import { createNoteRoute } from "../src/routes/note.js";
import { createPasswordLockout } from "../src/lib/password-lockout.js";
import { validateUploadHeaders, type UploadHeaders } from "../src/lib/upload-validation.js";
import { ownerMiddleware } from "../src/middleware/auth.js";
import { createNoteQuota } from "../src/middleware/note-quota.js";
import { createUploadQuota, STORAGE_FULL_MESSAGE } from "../src/middleware/quota.js";
import type { Config } from "../src/lib/config.js";

const mockLockout = createPasswordLockout(10, 60_000);

const DEFAULT_CONFIG = {
  PORT: 3000,
  HOST: "0.0.0.0",
  BASE_URL: "http://localhost:3000",
  DATA_DIR: "./data",
  FILE_MAX_SIZE: 2 * 1024 ** 3,
  FILE_EXPIRE_OPTIONS_SEC: [300, 3600, 86400, 604800],
  FILE_DEFAULT_EXPIRE_SEC: 86400,
  FILE_DOWNLOAD_OPTIONS: [1, 2, 3, 4, 5, 10, 20, 50, 100],
  FILE_DEFAULT_DOWNLOAD: 1,
  FILE_MAX_FILES_PER_UPLOAD: 32,
  FILE_UPLOAD_QUOTA_BYTES: 0,
  FILE_UPLOAD_QUOTA_WINDOW: 86400,
  FILE_UPLOAD_CONCURRENT_CHUNKS: 3,
  NOTE_MAX_SIZE: 1024 ** 2,
  NOTE_EXPIRE_OPTIONS_SEC: [300, 3600, 86400, 604800],
  NOTE_DEFAULT_EXPIRE_SEC: 86400,
  NOTE_VIEW_OPTIONS: [1, 2, 3, 5, 10, 20, 50, 100],
  NOTE_DEFAULT_VIEWS: 1,
  CLEANUP_INTERVAL: 60,
  CUSTOM_TITLE: "SkySend",
  RATE_LIMIT_WINDOW: 60000,
  RATE_LIMIT_MAX: 60,
  TRUST_PROXY: false,
  ENABLED_SERVICES: ["file", "note"] as ("file" | "note")[],
};

describe("routes", () => {
  let dbCtx: ReturnType<typeof createTestDb>;
  let storageCtx: Awaited<ReturnType<typeof createTestStorage>>;
  let storage: FileStorage;
  /** Where the upload route keeps chunk bodies until it appends them. */
  let chunkDir: string;

  beforeEach(async () => {
    dbCtx = createTestDb();
    storageCtx = await createTestStorage();
    storage = storageCtx.storage;
    chunkDir = join(storageCtx.tempDir, "tmp-chunks");
    vi.mocked(getDb).mockReturnValue(dbCtx.db);
    vi.mocked(getConfig).mockReturnValue(DEFAULT_CONFIG);
  });

  afterEach(() => {
    dbCtx.cleanup();
    storageCtx.cleanup();
    vi.restoreAllMocks();
  });

  /** Blobs left in storage, whatever upload they belong to. */
  const storedBlobs = () => readdirSync(storageCtx.tempDir).filter((name) => name.endsWith(".bin"));

  /** Makes every insert into uploads fail the way a locked or full database would. */
  function failUploadInserts() {
    // Raw SQL: a trigger is the only way to make SQLite itself refuse the insert, no mock involved.
    dbCtx.sqlite.exec(
      "CREATE TRIGGER fail_upload_insert BEFORE INSERT ON uploads BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;",
    );
  }

  // ── Health ──────────────────────────────────────────

  describe("GET /api/health", () => {
    it("should return ok status", async () => {
      const app = new Hono();
      app.route("/api/health", healthRoute);

      const res = await app.request("/api/health");
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.status).toBe("ok");
      expect(body.timestamp).toBeTruthy();
    });
  });

  // ── Config ──────────────────────────────────────────

  describe("GET /api/config", () => {
    it("should return server configuration", async () => {
      const app = new Hono();
      app.route("/api/config", createConfigRoute());

      const res = await app.request("/api/config");
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.fileMaxSize).toBe(DEFAULT_CONFIG.FILE_MAX_SIZE);
      expect(body.fileMaxFilesPerUpload).toBe(32);
      expect(body.fileExpireOptions).toEqual([300, 3600, 86400, 604800]);
      expect(body.fileDownloadOptions).toEqual([1, 2, 3, 4, 5, 10, 20, 50, 100]);
      expect(body.customTitle).toBe("SkySend");
      expect(body.noteMaxSize).toBe(1024 ** 2);
      expect(body.noteViewOptions).toEqual([1, 2, 3, 5, 10, 20, 50, 100]);
      // CLI clients check this before they create a note made of blocks.
      expect(body.noteBlocks).toBe(true);
    });

    it("should keep request out of enabledServices for older CLI clients", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, ENABLED_SERVICES: ["file", "note", "request"] });
      const app = new Hono();
      app.route("/api/config", createConfigRoute());
      const body = await (await app.request("/api/config")).json();
      expect(body.enabledServices).toEqual(["file", "note"]);
      expect(body.fileRequestsEnabled).toBe(true);

      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, ENABLED_SERVICES: ["file", "note"] });
      const off = await (await app.request("/api/config")).json();
      expect(off.fileRequestsEnabled).toBe(false);
    });

    it("should return the file request limits", async () => {
      vi.mocked(getConfig).mockReturnValue({
        ...DEFAULT_CONFIG,
        FILE_REQUEST_EXPIRE_OPTIONS_SEC: [86400, 259200],
        FILE_REQUEST_DEFAULT_EXPIRE_SEC: 86400,
        FILE_REQUEST_UPLOAD_OPTIONS: [1, 4],
        FILE_REQUEST_DEFAULT_UPLOADS: 4,
        FILE_REQUEST_MAX_SIZE: 1024,
        FILE_REQUEST_RETENTION_SEC: 3600,
        FILE_REQUEST_DOWNLOAD_OPTIONS: [2, 3],
        FILE_REQUEST_DEFAULT_DOWNLOADS: 2,
        FORCE_REQUEST_PASSWORD: true,
      });
      const app = new Hono();
      app.route("/api/config", createConfigRoute());
      const body = await (await app.request("/api/config")).json();
      expect(body).toMatchObject({
        fileRequestExpireOptions: [86400, 259200],
        fileRequestDefaultExpire: 86400,
        fileRequestUploadOptions: [1, 4],
        fileRequestDefaultUploads: 4,
        fileRequestMaxSize: 1024,
        fileRequestRetention: 3600,
        fileRequestDownloadOptions: [2, 3],
        fileRequestDefaultDownloads: 2,
        forceRequestPassword: true,
      });
    });

    it("should include oidcProtectFiles=true when OIDC is enabled with file protection", async () => {
      vi.mocked(getConfig).mockReturnValueOnce({
        ...DEFAULT_CONFIG,
        OIDC_ENABLED: true,
        OIDC_PROTECT_FILES: true,
        OIDC_PROTECT_NOTES: false,
        OIDC_PROTECT_REQUESTS: true,
      });
      const app = new Hono();
      app.route("/api/config", createConfigRoute());

      const res = await app.request("/api/config");
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.oidcEnabled).toBe(true);
      expect(body.oidcProtectFiles).toBe(true);
      expect(body.oidcProtectNotes).toBe(false);
    });

    it("should include oidcProtectNotes=true when OIDC is enabled with note protection", async () => {
      vi.mocked(getConfig).mockReturnValueOnce({
        ...DEFAULT_CONFIG,
        OIDC_ENABLED: true,
        OIDC_PROTECT_FILES: false,
        OIDC_PROTECT_NOTES: true,
        OIDC_PROTECT_REQUESTS: true,
      });
      const app = new Hono();
      app.route("/api/config", createConfigRoute());

      const res = await app.request("/api/config");
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.oidcProtectNotes).toBe(true);
    });

    it("should report oidcProtectRequests apart from files and notes", async () => {
      vi.mocked(getConfig).mockReturnValueOnce({
        ...DEFAULT_CONFIG,
        OIDC_ENABLED: true,
        OIDC_PROTECT_FILES: true,
        OIDC_PROTECT_NOTES: true,
        OIDC_PROTECT_REQUESTS: false,
      });
      const app = new Hono();
      app.route("/api/config", createConfigRoute());

      const body = await (await app.request("/api/config")).json();
      expect(body.oidcProtectFiles).toBe(true);
      expect(body.oidcProtectNotes).toBe(true);
      expect(body.oidcProtectRequests).toBe(false);
    });

    it("should report oidcProtectRequests=false while OIDC is off", async () => {
      vi.mocked(getConfig).mockReturnValueOnce({
        ...DEFAULT_CONFIG,
        OIDC_ENABLED: false,
        OIDC_PROTECT_REQUESTS: true,
      });
      const app = new Hono();
      app.route("/api/config", createConfigRoute());

      const body = await (await app.request("/api/config")).json();
      expect(body.oidcProtectRequests).toBe(false);
    });

    it("should report storageLow=false without a storage limit, however much is stored", async () => {
      insertTestUpload(dbCtx.db, { id: crypto.randomUUID(), size: 10 * 1024 ** 3 });
      const app = new Hono();
      const config = { ...DEFAULT_CONFIG, STORAGE_MAX_SIZE: 0 } as unknown as Config;
      app.route("/api/config", createConfigRoute({ quota: createUploadQuota(config) }));
      const body = await (await app.request("/api/config")).json();
      expect(body.storageLow).toBe(false);
    });

    it("should report storageLow while the storage limit has less room than fileMaxSize, and nothing more", async () => {
      const config = {
        ...DEFAULT_CONFIG,
        FILE_MAX_SIZE: 1000,
        STORAGE_MAX_SIZE: 5000,
      } as unknown as Config;
      vi.mocked(getConfig).mockReturnValue(config);
      const quota = createUploadQuota(config);
      const app = new Hono();
      app.route("/api/config", createConfigRoute({ quota }));
      const read = async () => (await app.request("/api/config")).json();

      insertTestUpload(dbCtx.db, { id: crypto.randomUUID(), size: 3500 });
      expect((await read()).storageLow).toBe(false);

      // A running upload holds its size, so 900 bytes are left beside it.
      const running = quota.reserve("10.0.0.1", 600);
      if (!running.ok || !running.reservation) throw new Error("expected a reservation");
      const body = await read();
      expect(body.storageLow).toBe(true);
      // One bit: no field of the config holds the used or free space.
      for (const value of Object.values(body)) {
        expect([900, 3500, 4100, 5000]).not.toContain(value);
      }

      running.reservation.release();
      expect((await read()).storageLow).toBe(false);
    });
  });

  // ── Exists ──────────────────────────────────────────

  describe("GET /api/exists/:id", () => {
    it("should return false for non-existent upload", async () => {
      const app = new Hono();
      app.route("/api/exists", existsRoute);

      const res = await app.request(`/api/exists/${TEST_UUID}`);
      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body.exists).toBe(false);
    });

    it("should return true for active upload", async () => {
      insertTestUpload(dbCtx.db);
      const app = new Hono();
      app.route("/api/exists", existsRoute);

      const res = await app.request(`/api/exists/${TEST_UUID}`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.exists).toBe(true);
    });

    it("should return 410 for expired upload", async () => {
      insertTestUpload(dbCtx.db, {
        expiresAt: new Date(Date.now() - 1000),
      });
      const app = new Hono();
      app.route("/api/exists", existsRoute);

      const res = await app.request(`/api/exists/${TEST_UUID}`);
      expect(res.status).toBe(410);
      const body = await res.json();
      expect(body.exists).toBe(false);
      expect(body.reason).toBe("expired");
    });

    it("should return 410 for download-limited upload", async () => {
      insertTestUpload(dbCtx.db, {
        maxDownloads: 3,
        downloadCount: 3,
      });
      const app = new Hono();
      app.route("/api/exists", existsRoute);

      const res = await app.request(`/api/exists/${TEST_UUID}`);
      expect(res.status).toBe(410);
      const body = await res.json();
      expect(body.reason).toBe("limit_reached");
    });
  });

  // ── Info ────────────────────────────────────────────

  describe("GET /api/info/:id", () => {
    it("should return upload info", async () => {
      const authToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { authToken });

      const app = new Hono();
      app.route("/api/info", infoRoute);

      const res = await app.request(`/api/info/${TEST_UUID}`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.id).toBe(TEST_UUID);
      expect(body.size).toBe(1024);
      expect(body.fileCount).toBe(1);
      expect(body.hasPassword).toBe(false);
      expect(body.downloadCount).toBe(0);
      expect(body.maxDownloads).toBe(10);
      expect(body.salt).toBeTruthy();
      expect(body.expiresAt).toBeTruthy();
      expect(body.createdAt).toBeTruthy();
    });

    it("should return 404 for non-existent upload", async () => {
      const app = new Hono();
      app.route("/api/info", infoRoute);

      const res = await app.request(`/api/info/${TEST_UUID}`);
      expect(res.status).toBe(404);
    });

    it("should return 410 for expired upload", async () => {
      insertTestUpload(dbCtx.db, {
        expiresAt: new Date(Date.now() - 1000),
      });
      const app = new Hono();
      app.route("/api/info", infoRoute);

      const res = await app.request(`/api/info/${TEST_UUID}`);
      expect(res.status).toBe(410);
    });

    it("should not expose tokens or storage path", async () => {
      insertTestUpload(dbCtx.db);
      const app = new Hono();
      app.route("/api/info", infoRoute);

      const res = await app.request(`/api/info/${TEST_UUID}`);
      const body = await res.json();
      expect(body.ownerToken).toBeUndefined();
      expect(body.authToken).toBeUndefined();
      expect(body.storagePath).toBeUndefined();
    });

    it("should return 410 when download limit is reached", async () => {
      insertTestUpload(dbCtx.db, { maxDownloads: 3, downloadCount: 3 });
      const app = new Hono();
      app.route("/api/info", infoRoute);

      const res = await app.request(`/api/info/${TEST_UUID}`);
      expect(res.status).toBe(410);
      const body = await res.json();
      expect(body.error).toContain("Download limit");
    });

    it("should include passwordAlgo and passwordSalt for password-protected upload", async () => {
      const passwordSalt = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
      insertTestUpload(dbCtx.db, {
        hasPassword: true,
        passwordSalt,
        passwordAlgo: "argon2id",
      });
      const app = new Hono();
      app.route("/api/info", infoRoute);

      const res = await app.request(`/api/info/${TEST_UUID}`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.hasPassword).toBe(true);
      expect(body.passwordAlgo).toBe("argon2id");
      expect(body.passwordSalt).toBeTruthy();
    });

    it("should include encryptedMeta and nonce when set", async () => {
      insertTestUpload(dbCtx.db, {
        encryptedMeta: Buffer.from("some-meta"),
        nonce: Buffer.from(crypto.getRandomValues(new Uint8Array(12))),
      });
      const app = new Hono();
      app.route("/api/info", infoRoute);

      const res = await app.request(`/api/info/${TEST_UUID}`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.encryptedMeta).toBeTruthy();
      expect(body.nonce).toBeTruthy();
    });
  });

  // ── Meta ────────────────────────────────────────────

  describe("POST /api/meta/:id", () => {
    it("should save metadata with valid owner token", async () => {
      const ownerToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { ownerToken });

      const app = new Hono();
      app.route("/api/meta", metaRoute);

      const res = await app.request(`/api/meta/${TEST_UUID}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Owner-Token": ownerToken,
        },
        body: JSON.stringify({
          encryptedMeta: Buffer.from("test-meta").toString("base64"),
          nonce: Buffer.from("test-nonce").toString("base64"),
        }),
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);

      // Verify metadata was stored
      const upload = await dbCtx.db.query.uploads.findFirst({
        where: eq(uploads.id, TEST_UUID),
      });
      expect(upload!.encryptedMeta).toBeTruthy();
      expect(upload!.nonce).toBeTruthy();
    });

    it("stores the metadata of only one of two requests that arrive at the same time", async () => {
      const ownerToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { ownerToken });
      const app = new Hono();
      app.route("/api/meta", metaRoute);
      const post = (text: string) =>
        app.request(`/api/meta/${TEST_UUID}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Owner-Token": ownerToken },
          body: JSON.stringify({
            encryptedMeta: Buffer.from(text).toString("base64"),
            nonce: Buffer.from("test-nonce").toString("base64"),
          }),
        });

      const [first, second] = await Promise.all([post("first"), post("second")]);

      expect([first.status, second.status].sort()).toEqual([200, 409]);
      const upload = await dbCtx.db.query.uploads.findFirst({ where: eq(uploads.id, TEST_UUID) });
      const winner = first.status === 200 ? "first" : "second";
      expect(Buffer.from(upload!.encryptedMeta!).toString()).toBe(winner);
    });

    it("should reject without owner token", async () => {
      insertTestUpload(dbCtx.db);

      const app = new Hono();
      app.route("/api/meta", metaRoute);

      const res = await app.request(`/api/meta/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          encryptedMeta: "dGVzdA",
          nonce: "dGVzdA",
        }),
      });

      expect(res.status).toBe(401);
    });

    it("takes the most metadata a client checks for, and nothing beyond", async () => {
      const post = async (bytes: number) => {
        const ownerToken = fakeBase64urlToken();
        dbCtx.db.delete(uploads).where(eq(uploads.id, TEST_UUID)).run();
        insertTestUpload(dbCtx.db, { ownerToken });
        const app = new Hono();
        app.route("/api/meta", metaRoute);
        return app.request(`/api/meta/${TEST_UUID}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Owner-Token": ownerToken },
          body: JSON.stringify({
            encryptedMeta: Buffer.alloc(bytes, 7).toString("base64"),
            nonce: Buffer.from("test-nonce").toString("base64"),
          }),
        });
      };

      expect((await post(MAX_ENCRYPTED_METADATA_BYTES)).status).toBe(200);
      expect((await post(MAX_ENCRYPTED_METADATA_BYTES + 1)).status).toBe(400);
    });

    it("should reject with wrong owner token", async () => {
      insertTestUpload(dbCtx.db);

      const app = new Hono();
      app.route("/api/meta", metaRoute);

      const res = await app.request(`/api/meta/${TEST_UUID}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Owner-Token": fakeBase64urlToken(),
        },
        body: JSON.stringify({
          encryptedMeta: "dGVzdA",
          nonce: "dGVzdA",
        }),
      });

      expect(res.status).toBe(401);
    });

    it("should reject overwriting existing metadata", async () => {
      const ownerToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { ownerToken });

      // First set metadata
      dbCtx.db
        .update(uploads)
        .set({
          encryptedMeta: Buffer.from("existing"),
          nonce: Buffer.from("existing-nonce"),
        })
        .where(eq(uploads.id, TEST_UUID))
        .run();

      const app = new Hono();
      app.route("/api/meta", metaRoute);

      const res = await app.request(`/api/meta/${TEST_UUID}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Owner-Token": ownerToken,
        },
        body: JSON.stringify({
          encryptedMeta: "bmV3LW1ldGE",
          nonce: "bmV3LW5vbmNl",
        }),
      });

      expect(res.status).toBe(409);
    });

    it("should return 400 for invalid JSON body", async () => {
      const ownerToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { ownerToken });

      const app = new Hono();
      app.route("/api/meta", metaRoute);

      const res = await app.request(`/api/meta/${TEST_UUID}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Owner-Token": ownerToken,
        },
        body: "not valid json",
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("Invalid JSON");
    });

    it("should return 400 when required fields are missing", async () => {
      const ownerToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { ownerToken });

      const app = new Hono();
      app.route("/api/meta", metaRoute);

      const res = await app.request(`/api/meta/${TEST_UUID}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Owner-Token": ownerToken,
        },
        body: JSON.stringify({ encryptedMeta: "dGVzdA" }), // missing nonce
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("Invalid request body");
    });

    it("should return 400 when encryptedMeta decodes to empty bytes", async () => {
      const ownerToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { ownerToken });

      const app = new Hono();
      app.route("/api/meta", metaRoute);

      // A single base64 character decodes to 0 bytes (incomplete group)
      const res = await app.request(`/api/meta/${TEST_UUID}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Owner-Token": ownerToken,
        },
        body: JSON.stringify({
          encryptedMeta: "a",
          nonce: Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("base64"),
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("encryptedMeta");
    });

    it("should return 400 when nonce decodes to empty bytes", async () => {
      const ownerToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { ownerToken });

      const app = new Hono();
      app.route("/api/meta", metaRoute);

      // A single base64 character decodes to 0 bytes (incomplete group)
      const res = await app.request(`/api/meta/${TEST_UUID}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Owner-Token": ownerToken,
        },
        body: JSON.stringify({
          encryptedMeta: Buffer.from("test-meta").toString("base64"),
          nonce: "a",
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("nonce");
    });

    it("should return 413 when request body exceeds 256 KB limit", async () => {
      const ownerToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { ownerToken });
      const app = new Hono();
      app.route("/api/meta", metaRoute);

      const oversizedBody = "x".repeat(257 * 1024);
      const res = await app.request(`/api/meta/${TEST_UUID}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(oversizedBody.length),
          "X-Owner-Token": ownerToken,
        },
        body: oversizedBody,
      });

      expect(res.status).toBe(413);
    });
  });

  // ── Password ────────────────────────────────────────

  describe("POST /api/password/:id", () => {
    it("should verify correct auth token for password-protected upload", async () => {
      const authToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, {
        authToken,
        hasPassword: true,
        passwordSalt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
        passwordAlgo: "argon2id",
      });

      const app = new Hono();
      app.route("/api/password", createPasswordRoute(mockLockout));

      const res = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authToken }),
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
    });

    it("answers a share whose downloads are used up like the info does, without its metadata", async () => {
      const authToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, {
        authToken,
        hasPassword: true,
        passwordSalt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
        passwordAlgo: "argon2id",
        encryptedMeta: Buffer.from("encrypted-metadata"),
        nonce: Buffer.from("test-nonce"),
        downloadCount: 1,
        maxDownloads: 1,
      });

      const app = new Hono();
      app.route("/api/password", createPasswordRoute(mockLockout));

      const res = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authToken }),
      });

      expect(res.status).toBe(410);
      expect(await res.text()).not.toContain(Buffer.from("encrypted-metadata").toString("base64"));
    });

    it("should reject wrong auth token", async () => {
      insertTestUpload(dbCtx.db, {
        hasPassword: true,
        passwordSalt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
        passwordAlgo: "argon2id",
      });

      const app = new Hono();
      app.route("/api/password", createPasswordRoute(mockLockout));

      const res = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authToken: fakeBase64urlToken() }),
      });

      expect(res.status).toBe(401);
    });

    it("should reject for non-password-protected upload", async () => {
      insertTestUpload(dbCtx.db, { hasPassword: false });

      const app = new Hono();
      app.route("/api/password", createPasswordRoute(mockLockout));

      const res = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authToken: fakeBase64urlToken() }),
      });

      expect(res.status).toBe(400);
    });

    it("should return 404 for non-existent upload", async () => {
      const app = new Hono();
      app.route("/api/password", createPasswordRoute(mockLockout));

      const res = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authToken: fakeBase64urlToken() }),
      });

      expect(res.status).toBe(404);
    });

    it("should reject for expired upload", async () => {
      insertTestUpload(dbCtx.db, {
        hasPassword: true,
        passwordSalt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
        passwordAlgo: "argon2id",
        expiresAt: new Date(Date.now() - 1000),
      });

      const app = new Hono();
      app.route("/api/password", createPasswordRoute(mockLockout));

      const res = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authToken: fakeBase64urlToken() }),
      });

      expect(res.status).toBe(410);
    });

    it("should return 400 when request body is not valid JSON", async () => {
      insertTestUpload(dbCtx.db, {
        hasPassword: true,
        passwordSalt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
        passwordAlgo: "argon2id",
      });

      const app = new Hono();
      app.route("/api/password", createPasswordRoute(mockLockout));

      const res = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "not-valid-json",
      });

      expect(res.status).toBe(400);
    });

    it("should return 400 when authToken is missing from body", async () => {
      insertTestUpload(dbCtx.db, {
        hasPassword: true,
        passwordSalt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
        passwordAlgo: "argon2id",
      });

      const app = new Hono();
      app.route("/api/password", createPasswordRoute(mockLockout));

      const res = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("authToken");
    });

    it("should return 400 when authToken is not a string", async () => {
      insertTestUpload(dbCtx.db, {
        hasPassword: true,
        passwordSalt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
        passwordAlgo: "argon2id",
      });

      const app = new Hono();
      app.route("/api/password", createPasswordRoute(mockLockout));

      const res = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authToken: 12345 }),
      });

      expect(res.status).toBe(400);
    });

    it("should return 401 when authToken is not valid base64url", async () => {
      insertTestUpload(dbCtx.db, {
        hasPassword: true,
        passwordSalt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
        passwordAlgo: "argon2id",
      });

      const app = new Hono();
      app.route("/api/password", createPasswordRoute(mockLockout));

      const res = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authToken: "!!!not-valid-base64url!!!" }),
      });

      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body.error).toContain("Invalid auth token format");
    });

    it("should lock IP after repeated failed attempts and return 429 with Retry-After header", async () => {
      const authToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, {
        authToken,
        hasPassword: true,
        passwordSalt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
        passwordAlgo: "argon2id",
      });

      // Use a fresh lockout with low attempt limit to keep the test fast
      const strictLockout = createPasswordLockout(3, 60_000);
      const app = new Hono();
      app.route("/api/password", createPasswordRoute(strictLockout));

      // Send 3 requests with wrong tokens to trigger lockout
      for (let i = 0; i < 3; i++) {
        const res = await app.request(`/api/password/${TEST_UUID}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ authToken: fakeBase64urlToken() }),
        });
        expect(res.status).toBe(401);
      }

      // 4th attempt should be locked out
      const lockedRes = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authToken }),
      });

      expect(lockedRes.status).toBe(429);
      expect(lockedRes.headers.get("Retry-After")).toBeTruthy();
    });

    it("should return 413 when request body exceeds 16 KB limit", async () => {
      insertTestUpload(dbCtx.db, {
        hasPassword: true,
        passwordSalt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
        passwordAlgo: "argon2id",
      });
      const app = new Hono();
      app.route("/api/password", createPasswordRoute(mockLockout));

      const oversizedBody = "x".repeat(17 * 1024);
      const res = await app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(oversizedBody.length),
        },
        body: oversizedBody,
      });

      expect(res.status).toBe(413);
    });
  });

  // ── Delete ──────────────────────────────────────────

  describe("DELETE /api/upload/:id", () => {
    it("deletes the link at once when the blob cannot be deleted, and retries later (GHSA-q6pj-x27g-57qg)", async () => {
      const ownerToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { ownerToken });
      await storage.save(TEST_UUID, new Response(new Uint8Array([1])).body!);
      vi.spyOn(storage, "delete").mockRejectedValueOnce(new Error("EACCES"));
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const app = new Hono();
      app.route("/api/upload", createDeleteRoute(storage));
      const del = () =>
        app.request(`/api/upload/${TEST_UUID}`, {
          method: "DELETE",
          headers: { "X-Owner-Token": ownerToken },
        });

      expect((await del()).status).toBe(200);
      expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
      expect((await del()).status).toBe(404);
      expect(await storage.exists(TEST_UUID)).toBe(true);

      await runCleanup(storage);
      expect(await storage.exists(TEST_UUID)).toBe(false);
    });

    it("should delete upload with valid owner token", async () => {
      const ownerToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { ownerToken });

      // Create file on disk
      const stream = new ReadableStream({
        start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.close(); },
      });
      await storage.save(TEST_UUID, stream);

      const app = new Hono();
      app.route("/api/upload", createDeleteRoute(storage));

      const res = await app.request(`/api/upload/${TEST_UUID}`, {
        method: "DELETE",
        headers: { "X-Owner-Token": ownerToken },
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);

      // Verify DB record removed
      const upload = await dbCtx.db.query.uploads.findFirst({
        where: eq(uploads.id, TEST_UUID),
      });
      expect(upload).toBeUndefined();

      // Verify file removed
      expect(await storage.exists(TEST_UUID)).toBe(false);
    });

    it("should reject without owner token", async () => {
      insertTestUpload(dbCtx.db);

      const app = new Hono();
      app.route("/api/upload", createDeleteRoute(storage));

      const res = await app.request(`/api/upload/${TEST_UUID}`, {
        method: "DELETE",
      });

      expect(res.status).toBe(401);
    });

    it("should reject with wrong owner token", async () => {
      insertTestUpload(dbCtx.db);

      const app = new Hono();
      app.route("/api/upload", createDeleteRoute(storage));

      const res = await app.request(`/api/upload/${TEST_UUID}`, {
        method: "DELETE",
        headers: { "X-Owner-Token": fakeBase64urlToken() },
      });

      expect(res.status).toBe(401);
    });
  });

  // ── Download ────────────────────────────────────────

  describe("GET /api/download/:id", () => {
    it("should stream file with valid auth token", async () => {
      const authToken = fakeBase64urlToken();
      const fileData = new Uint8Array([10, 20, 30, 40, 50]);
      insertTestUpload(dbCtx.db, {
        authToken,
        size: fileData.length,
      });

      await storage.save(TEST_UUID, new ReadableStream({
        start(c) { c.enqueue(fileData); c.close(); },
      }));

      const app = new Hono();
      app.route("/api/download", createDownloadRoute(storage, createPasswordLockout(10, 60_000)));

      const res = await app.request(`/api/download/${TEST_UUID}`, {
        headers: { "X-Auth-Token": authToken },
      });

      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
      expect(res.headers.get("Cache-Control")).toBe("no-store");

      const body = new Uint8Array(await res.arrayBuffer());
      expect(body).toEqual(fileData);

      // Download count should be incremented
      const upload = await dbCtx.db.query.uploads.findFirst({
        where: eq(uploads.id, TEST_UUID),
      });
      expect(upload!.downloadCount).toBe(1);
    });

    it("should reject without auth token", async () => {
      insertTestUpload(dbCtx.db);

      const app = new Hono();
      app.route("/api/download", createDownloadRoute(storage, createPasswordLockout(10, 60_000)));

      const res = await app.request(`/api/download/${TEST_UUID}`);
      expect(res.status).toBe(401);
    });

    it("answers HEAD with 405 and neither counts a download nor opens the file", async () => {
      const authToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, { authToken, size: 3 });
      await storage.save(TEST_UUID, new ReadableStream({
        start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.close(); },
      }));
      const opened = vi.spyOn(storage, "createReadStream");

      const app = new Hono();
      app.route("/api/download", createDownloadRoute(storage, createPasswordLockout(10, 60_000)));

      const res = await app.request(`/api/download/${TEST_UUID}`, {
        method: "HEAD",
        headers: { "X-Auth-Token": authToken },
      });
      expect(res.status).toBe(405);
      expect(res.headers.get("Allow")).toBe("GET");
      expect(opened).not.toHaveBeenCalled();
      const upload = await dbCtx.db.query.uploads.findFirst({
        where: eq(uploads.id, TEST_UUID),
      });
      expect(upload!.downloadCount).toBe(0);
    });

    it("should reject expired upload", async () => {
      const authToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, {
        authToken,
        expiresAt: new Date(Date.now() - 1000),
      });

      const app = new Hono();
      app.route("/api/download", createDownloadRoute(storage, createPasswordLockout(10, 60_000)));

      const res = await app.request(`/api/download/${TEST_UUID}`, {
        headers: { "X-Auth-Token": authToken },
      });

      expect(res.status).toBe(410);
    });

    it("should reject when download limit reached", async () => {
      const authToken = fakeBase64urlToken();
      insertTestUpload(dbCtx.db, {
        authToken,
        maxDownloads: 5,
        downloadCount: 5,
      });

      const app = new Hono();
      app.route("/api/download", createDownloadRoute(storage, createPasswordLockout(10, 60_000)));

      const res = await app.request(`/api/download/${TEST_UUID}`, {
        headers: { "X-Auth-Token": authToken },
      });

      expect(res.status).toBe(410);
    });
  });

  // ── Upload ──────────────────────────────────────────

  describe("POST /api/upload", () => {
    // SALT_LENGTH = 32 bytes (crypto package requirement for HKDF salt)
    const validSalt = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

    function makeUploadHeaders(overrides: Record<string, string> = {}) {
      return {
        "X-Auth-Token": fakeBase64urlToken(),
        "X-Owner-Token": fakeBase64urlToken(),
        "X-Salt": validSalt,
        "X-Max-Downloads": "1",
        "X-Expire-Sec": "86400",
        "X-File-Count": "1",
        "X-Content-Length": "5",
        ...overrides,
      };
    }

    it("should upload a file successfully", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const body = new Uint8Array([1, 2, 3, 4, 5]);
      const res = await app.request("/api/upload", {
        method: "POST",
        headers: makeUploadHeaders(),
        body,
      });

      expect(res.status).toBe(201);
      const json = await res.json();
      expect(json.id).toBeTruthy();
      expect(json.url).toContain(json.id);

      // Verify DB record
      const upload = await dbCtx.db.query.uploads.findFirst({
        where: eq(uploads.id, json.id),
      });
      expect(upload).toBeDefined();
      expect(upload!.size).toBe(5);
    });

    it("should reject missing auth token header", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const headers = makeUploadHeaders();
      delete (headers as Record<string, string>)["X-Auth-Token"];

      const res = await app.request("/api/upload", {
        method: "POST",
        headers,
        body: new Uint8Array([1]),
      });

      expect(res.status).toBe(400);
    });

    it("should reject invalid expiry time", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: makeUploadHeaders({ "X-Expire-Sec": "999" }),
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("expiry");
    });

    it("should reject invalid download limit", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: makeUploadHeaders({ "X-Max-Downloads": "999" }),
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("download limit");
    });

    it("should reject file exceeding FILE_MAX_SIZE", async () => {
      vi.mocked(getConfig).mockReturnValue({
        ...DEFAULT_CONFIG,
        FILE_MAX_SIZE: 3, // 3 bytes
      });

      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: makeUploadHeaders({ "X-Content-Length": "5" }),
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      expect(res.status).toBe(413);
    });

    it("should reject too many files per upload", async () => {
      vi.mocked(getConfig).mockReturnValue({
        ...DEFAULT_CONFIG,
        FILE_MAX_FILES_PER_UPLOAD: 5,
      });

      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: makeUploadHeaders({ "X-File-Count": "10" }),
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("files per upload");
    });

    it("should reject password upload without required headers", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: makeUploadHeaders({ "X-Has-Password": "true" }),
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("Password-protected");
    });

    it("should return 400 when salt decodes to wrong number of bytes", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      // 16-byte salt is valid base64url but SALT_LENGTH requires 32 bytes
      const shortSalt = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: makeUploadHeaders({ "X-Salt": shortSalt }),
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("32 bytes");
    });

    it("should return 400 when passwordSalt decodes to wrong length", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      // 8-byte passwordSalt is valid base64url but PASSWORD_SALT_LENGTH requires 16 bytes
      const shortPwSalt = Buffer.from(crypto.getRandomValues(new Uint8Array(8))).toString("base64url");

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: makeUploadHeaders({
          "X-Has-Password": "true",
          "X-Password-Salt": shortPwSalt,
          "X-Password-Algo": "argon2id-v2",
        }),
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("16 bytes");
    });

    it("should accept password-protected upload with correct passwordSalt", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      // Exactly 16 bytes for passwordSalt (PASSWORD_SALT_LENGTH)
      const validPwSalt = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: makeUploadHeaders({
          "X-Has-Password": "true",
          "X-Password-Salt": validPwSalt,
          "X-Password-Algo": "argon2id-v2",
        }),
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      expect(res.status).toBe(201);
      const json = await res.json();
      expect(json.id).toBeTruthy();
    });

    it("should return 400 when the request has no body", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: makeUploadHeaders(),
      });

      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("Missing request body");
      expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
      expect(storedBlobs()).toEqual([]);
    });

    it("should take the size from Content-Length when X-Content-Length is missing", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      const headers: Record<string, string> = makeUploadHeaders({ "Content-Length": "5" });
      delete headers["X-Content-Length"];

      const res = await app.request("/api/upload", {
        method: "POST",
        headers,
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      expect(res.status).toBe(201);
      const { id } = (await res.json()) as { id: string };
      const row = dbCtx.db.select().from(uploads).where(eq(uploads.id, id)).get();
      expect(row?.size).toBe(5);
    });

    it("should return 400 and keep nothing when the body is shorter than declared", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: makeUploadHeaders({ "X-Content-Length": "10" }),
        body: new Uint8Array(5),
      });

      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe(
        "Body size does not match declared content length",
      );
      expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
      expect(storedBlobs()).toEqual([]);
    });
  });

  // ── Chunked Upload (init / chunk / finalize) ────────

  describe("POST /api/upload/init, /chunk, /finalize", () => {
    const validChunkSalt = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

    function makeInitHeaders(overrides: Record<string, string> = {}) {
      return {
        "X-Auth-Token": fakeBase64urlToken(),
        "X-Owner-Token": fakeBase64urlToken(),
        "X-Salt": validChunkSalt,
        "X-Max-Downloads": "1",
        "X-Expire-Sec": "86400",
        "X-File-Count": "1",
        "X-Content-Length": "10",
        ...overrides,
      };
    }

    it("should return 400 for missing required headers on /init", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const headers = makeInitHeaders();
      delete (headers as Record<string, string>)["X-Auth-Token"];

      const res = await app.request("/api/upload/init", {
        method: "POST",
        headers,
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("Invalid request headers");
    });

    it("should take the declared size from Content-Length at init when X-Content-Length is missing", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      const headers: Record<string, string> = makeInitHeaders({ "Content-Length": "10" });
      delete headers["X-Content-Length"];

      const initRes = await app.request("/api/upload/init", { method: "POST", headers });
      expect(initRes.status).toBe(201);
      const { id } = (await initRes.json()) as { id: string };

      const chunkRes = await app.request(`/api/upload/${id}/chunk?index=0`, {
        method: "POST",
        body: new Uint8Array(10),
      });
      expect(chunkRes.status).toBe(200);
      const finalizeRes = await app.request(`/api/upload/${id}/finalize`, { method: "POST" });
      expect(finalizeRes.status).toBe(200);
      const row = dbCtx.db.select().from(uploads).where(eq(uploads.id, id)).get();
      expect(row?.size).toBe(10);
    });

    it("should store the password salt and algorithm of a password-protected chunked upload", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      const passwordSalt = crypto.getRandomValues(new Uint8Array(16));

      const initRes = await app.request("/api/upload/init", {
        method: "POST",
        headers: makeInitHeaders({
          "X-Content-Length": "5",
          "X-Has-Password": "true",
          "X-Password-Salt": Buffer.from(passwordSalt).toString("base64url"),
          "X-Password-Algo": "argon2id-v2",
        }),
      });
      expect(initRes.status).toBe(201);
      const { id } = (await initRes.json()) as { id: string };
      await app.request(`/api/upload/${id}/chunk?index=0`, {
        method: "POST",
        body: new Uint8Array(5),
      });

      const finalizeRes = await app.request(`/api/upload/${id}/finalize`, { method: "POST" });
      expect(finalizeRes.status).toBe(200);
      const row = dbCtx.db.select().from(uploads).where(eq(uploads.id, id)).get();
      expect(row?.hasPassword).toBe(true);
      expect(row?.passwordAlgo).toBe("argon2id-v2");
      expect(new Uint8Array(row!.passwordSalt!)).toEqual(passwordSalt);
    });

    it("should return 400 for invalid expiry on /init", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const res = await app.request("/api/upload/init", {
        method: "POST",
        headers: makeInitHeaders({ "X-Expire-Sec": "999" }),
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("expiry");
    });

    it("should cap the chunks that wait for an earlier one", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      const initRes = await app.request("/api/upload/init", {
        method: "POST",
        headers: makeInitHeaders({ "X-Content-Length": "1000" }),
      });
      const { id } = await initRes.json();

      // Chunk 0 never arrives, so every later one has to wait.
      for (let index = 1; index <= 64; index++) {
        const res = await app.request(`/api/upload/${id}/chunk?index=${index}`, { method: "POST", body: new Uint8Array(1) });
        expect(res.status).toBe(200);
      }
      const over = await app.request(`/api/upload/${id}/chunk?index=65`, { method: "POST", body: new Uint8Array(1) });
      expect(over.status).toBe(429);
      // The chunk everything waits for is still taken.
      const first = await app.request(`/api/upload/${id}/chunk?index=0`, { method: "POST", body: new Uint8Array(1) });
      expect(first.status).toBe(200);
    });

    it("should return 404 for chunk with unknown session", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const res = await app.request("/api/upload/unknown-session-id/chunk?index=0", {
        method: "POST",
        body: new Uint8Array([1, 2, 3]),
      });

      expect(res.status).toBe(404);
    });

    it("should return 400 for chunk with missing index query param", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const initRes = await app.request("/api/upload/init", {
        method: "POST",
        headers: makeInitHeaders({ "X-Content-Length": "5" }),
      });
      expect(initRes.status).toBe(201);
      const { id } = await initRes.json();

      const res = await app.request(`/api/upload/${id}/chunk`, {
        method: "POST",
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("chunk index");
    });

    it("should return 400 for chunk with non-numeric index", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const initRes = await app.request("/api/upload/init", {
        method: "POST",
        headers: makeInitHeaders({ "X-Content-Length": "5" }),
      });
      expect(initRes.status).toBe(201);
      const { id } = await initRes.json();

      const res = await app.request(`/api/upload/${id}/chunk?index=abc`, {
        method: "POST",
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      expect(res.status).toBe(400);
    });

    it("should complete a chunked upload with in-order chunks", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const chunk1 = new Uint8Array([1, 2, 3, 4, 5]);
      const chunk2 = new Uint8Array([6, 7, 8, 9, 10]);
      const totalSize = chunk1.length + chunk2.length;

      // Init
      const initRes = await app.request("/api/upload/init", {
        method: "POST",
        headers: makeInitHeaders({ "X-Content-Length": String(totalSize) }),
      });
      expect(initRes.status).toBe(201);
      const { id } = await initRes.json();
      expect(id).toBeTruthy();

      // Chunk 0
      const chunkRes1 = await app.request(`/api/upload/${id}/chunk?index=0`, {
        method: "POST",
        body: chunk1,
      });
      expect(chunkRes1.status).toBe(200);
      expect((await chunkRes1.json()).bytesWritten).toBe(chunk1.length);

      // Chunk 1
      const chunkRes2 = await app.request(`/api/upload/${id}/chunk?index=1`, {
        method: "POST",
        body: chunk2,
      });
      expect(chunkRes2.status).toBe(200);
      expect((await chunkRes2.json()).bytesWritten).toBe(totalSize);

      // Finalize
      const finalizeRes = await app.request(`/api/upload/${id}/finalize`, {
        method: "POST",
      });
      expect(finalizeRes.status).toBe(200);
      expect((await finalizeRes.json()).id).toBe(id);

      // Verify DB record was created
      const upload = await dbCtx.db.query.uploads.findFirst({
        where: eq(uploads.id, id),
      });
      expect(upload).toBeDefined();
      expect(upload!.size).toBe(totalSize);

      // Verify file exists on disk
      expect(await storage.exists(id)).toBe(true);
    });

    it("should buffer out-of-order chunks and flush them in correct sequence", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      const chunk1 = new Uint8Array([1, 2, 3, 4, 5]);
      const chunk2 = new Uint8Array([6, 7, 8, 9, 10]);
      const totalSize = chunk1.length + chunk2.length;

      const initRes = await app.request("/api/upload/init", {
        method: "POST",
        headers: makeInitHeaders({ "X-Content-Length": String(totalSize) }),
      });
      expect(initRes.status).toBe(201);
      const { id } = await initRes.json();

      // Send chunk 1 FIRST (out of order) - should be buffered, bytesWritten stays 0
      const chunkRes2 = await app.request(`/api/upload/${id}/chunk?index=1`, {
        method: "POST",
        body: chunk2,
      });
      expect(chunkRes2.status).toBe(200);
      expect((await chunkRes2.json()).bytesWritten).toBe(0);

      // Send chunk 0 - triggers flush of both buffered chunks
      const chunkRes1 = await app.request(`/api/upload/${id}/chunk?index=0`, {
        method: "POST",
        body: chunk1,
      });
      expect(chunkRes1.status).toBe(200);
      expect((await chunkRes1.json()).bytesWritten).toBe(totalSize);

      // Finalize should succeed
      const finalizeRes = await app.request(`/api/upload/${id}/finalize`, {
        method: "POST",
      });
      expect(finalizeRes.status).toBe(200);
    });

    it("should return 400 on finalize when bytes written differ from declared size", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));

      // Declare 10 bytes but only upload 5
      const initRes = await app.request("/api/upload/init", {
        method: "POST",
        headers: makeInitHeaders({ "X-Content-Length": "10" }),
      });
      expect(initRes.status).toBe(201);
      const { id } = await initRes.json();

      await app.request(`/api/upload/${id}/chunk?index=0`, {
        method: "POST",
        body: new Uint8Array([1, 2, 3, 4, 5]),
      });

      const finalizeRes = await app.request(`/api/upload/${id}/finalize`, {
        method: "POST",
      });

      expect(finalizeRes.status).toBe(400);
      const json = await finalizeRes.json();
      expect(json.error).toContain("content length");
    });

    // ── Chunk limits (GHSA-9rmm-v3p2-c26g) ───────────
    // The old route read every chunk body into memory, however large it was,
    // before it checked anything. These tests send the bodies it accepted.

    async function openSession(app: Hono, contentLength: number): Promise<string> {
      const res = await app.request("/api/upload/init", {
        method: "POST",
        headers: makeInitHeaders({ "X-Content-Length": String(contentLength) }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { id: string }).id;
    }

    /** A body of `pieces` reads of `size` bytes, which counts how many were pulled. */
    function countedBody(pieces: number, size: number) {
      const state = { pulled: 0 };
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (state.pulled === pieces) {
            controller.close();
            return;
          }
          state.pulled++;
          controller.enqueue(new Uint8Array(size));
        },
      });
      return { stream, state };
    }

    function postChunk(app: Hono, id: string, index: number, body: BodyInit, headers = {}) {
      return app.request(`/api/upload/${id}/chunk?index=${index}`, {
        method: "POST",
        body,
        headers,
        duplex: "half",
      } as RequestInit);
    }

    it("should reject a chunk whose Content-Length is over the limit without reading it", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir, maxChunkSize: 1024 }));
      const id = await openSession(app, 10_000);

      // A body that never ends: reading it would hang the request.
      const res = await postChunk(app, id, 0, new ReadableStream<Uint8Array>(), {
        "Content-Length": "2048",
      });

      expect(res.status).toBe(413);
    });

    it("should stop reading a body without Content-Length once it is over the limit", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir, maxChunkSize: 1024 }));
      const id = await openSession(app, 10_000);
      const { stream, state } = countedBody(10, 512);

      const res = await postChunk(app, id, 0, stream);

      expect(res.status).toBe(413);
      expect(state.pulled).toBeLessThan(10);
      expect(readdirSync(chunkDir)).toEqual([]);
    });

    it("should reject a chunk larger than the declared upload", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      const id = await openSession(app, 10);

      const res = await postChunk(app, id, 0, new Uint8Array(20));

      expect(res.status).toBe(413);
    });

    it("should reject chunks that together exceed the declared upload", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      const id = await openSession(app, 30);

      expect((await postChunk(app, id, 1, new Uint8Array(20))).status).toBe(200);
      expect((await postChunk(app, id, 2, new Uint8Array(20))).status).toBe(413);
      // The rejected bytes do not count, so the rest of the upload still fits.
      expect((await postChunk(app, id, 0, new Uint8Array(10))).status).toBe(200);
    });

    it("should reject a chunk index that already arrived", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      const id = await openSession(app, 30);

      expect((await postChunk(app, id, 0, new Uint8Array(10))).status).toBe(200);
      expect((await postChunk(app, id, 0, new Uint8Array(10))).status).toBe(409);
      expect((await postChunk(app, id, 2, new Uint8Array(10))).status).toBe(200);
      expect((await postChunk(app, id, 2, new Uint8Array(10))).status).toBe(409);
    });

    it("should limit the chunk requests of one session to FILE_UPLOAD_CONCURRENT_CHUNKS", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, FILE_UPLOAD_CONCURRENT_CHUNKS: 1 });
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      const id = await openSession(app, 30);

      // The first request stays open until its body is closed.
      let release!: () => void;
      let started!: () => void;
      const reading = new Promise<void>((resolve) => (started = resolve));
      const slowBody = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(new Uint8Array(10));
          started();
          await new Promise<void>((resolve) => (release = resolve));
          controller.close();
        },
      });
      const first = postChunk(app, id, 0, slowBody);
      await reading;

      expect((await postChunk(app, id, 1, new Uint8Array(10))).status).toBe(429);

      release();
      expect((await first).status).toBe(200);
      expect((await postChunk(app, id, 1, new Uint8Array(10))).status).toBe(200);
    });

    it("should keep an out-of-order chunk in a file instead of in memory", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      const id = await openSession(app, 10);

      expect((await postChunk(app, id, 1, new Uint8Array([6, 7, 8, 9, 10]))).status).toBe(200);
      expect(readdirSync(chunkDir)).toEqual([`${id}.1`]);

      expect((await postChunk(app, id, 0, new Uint8Array([1, 2, 3, 4, 5]))).status).toBe(200);
      expect(readdirSync(chunkDir)).toEqual([]);
      expect([...readFileSync(join(storageCtx.tempDir, `${id}.bin`))]).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
      ]);
    });

    it("should remove the chunk files of a session that is finalized short", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      const id = await openSession(app, 30);

      expect((await postChunk(app, id, 1, new Uint8Array(10))).status).toBe(200);
      expect((await app.request(`/api/upload/${id}/finalize`, { method: "POST" })).status).toBe(400);

      await vi.waitFor(() => expect(readdirSync(chunkDir)).toEqual([]));
    });

    it("should empty the chunk directory left behind by a crash", () => {
      mkdirSync(chunkDir, { recursive: true });
      writeFileSync(join(chunkDir, "stale-upload.3"), new Uint8Array(10));

      createUploadRoute(storage, { chunkDir });

      expect(existsSync(chunkDir)).toBe(true);
      expect(readdirSync(chunkDir)).toEqual([]);
    });
  });

  // ── Service Guards ──────────────────────────────────

  describe("ENABLED_SERVICES guards", () => {
    function createGuardedApp() {
      const app = new Hono();
      // Replicate the service guard middleware from index.ts
      const fileGuard = async (c: Context, next: Next) => {
        const config = getConfig();
        if (!config.ENABLED_SERVICES.includes("file")) {
          return c.json({ error: "File service is disabled" }, 403);
        }
        return next();
      };
      app.use("/api/upload/*", fileGuard);
      app.use("/api/info/*", fileGuard);
      app.use("/api/download/*", fileGuard);

      const noteGuard = async (c: Context, next: Next) => {
        const config = getConfig();
        if (!config.ENABLED_SERVICES.includes("note")) {
          return c.json({ error: "Note service is disabled" }, 403);
        }
        return next();
      };
      app.use("/api/note/*", noteGuard);

      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      app.route("/api/info", infoRoute);
      app.route("/api/download", createDownloadRoute(storage, createPasswordLockout(10, 60_000)));
      app.route("/api/note", createNoteRoute(mockLockout, createNoteQuota(getConfig())));
      return app;
    }

    it("should return 403 for file upload when file service is disabled", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, ENABLED_SERVICES: ["note"] });
      const app = createGuardedApp();
      const res = await app.request("/api/upload/init", { method: "POST" });
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error).toBe("File service is disabled");
    });

    it("should return 403 for file info when file service is disabled", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, ENABLED_SERVICES: ["note"] });
      const app = createGuardedApp();
      const res = await app.request(`/api/info/${TEST_UUID}`);
      expect(res.status).toBe(403);
    });

    it("should return 403 for file download when file service is disabled", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, ENABLED_SERVICES: ["note"] });
      const app = createGuardedApp();
      const res = await app.request(`/api/download/${TEST_UUID}`, {
        headers: { "X-Auth-Token": fakeBase64urlToken() },
      });
      expect(res.status).toBe(403);
    });

    it("should return 403 for note creation when note service is disabled", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, ENABLED_SERVICES: ["file"] });
      const app = createGuardedApp();
      const res = await app.request("/api/note", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentType: "blocks" }),
      });
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error).toBe("Note service is disabled");
    });

    it("should return 403 for note info when note service is disabled", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, ENABLED_SERVICES: ["file"] });
      const app = createGuardedApp();
      const res = await app.request(`/api/note/${TEST_UUID}`);
      expect(res.status).toBe(403);
    });

    it("should allow file routes when file service is enabled", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, ENABLED_SERVICES: ["file"] });
      const app = createGuardedApp();
      // Info for non-existent upload returns 404, not 403
      const res = await app.request(`/api/info/${TEST_UUID}`);
      expect(res.status).toBe(404);
    });

    it("should allow note routes when note service is enabled", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...DEFAULT_CONFIG, ENABLED_SERVICES: ["note"] });
      const app = createGuardedApp();
      // Info for non-existent note returns 404, not 403
      const res = await app.request(`/api/note/${TEST_UUID}`);
      expect(res.status).toBe(404);
    });
  });

  // ── validateUploadHeaders direct unit tests ────────────────────────────────
  // These tests bypass Zod schema validation to reach defensive catch paths
  // that are unreachable through normal route flows.

  describe("validateUploadHeaders (unit)", () => {
    const validSalt32 = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    const validPwSalt16 = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");
    const validToken = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

    function makeHeaders(overrides: Partial<UploadHeaders> = {}): UploadHeaders {
      return {
        authToken: validToken,
        ownerToken: validToken,
        salt: validSalt32,
        maxDownloads: 1,
        expireSec: 86400,
        fileCount: 1,
        contentLength: 5,
        hasPassword: false,
        passwordSalt: undefined,
        passwordAlgo: undefined,
        ...overrides,
      };
    }

    it("should return 400 with 'Invalid salt encoding' when fromBase64url throws for salt", () => {
      // Bypass zod: inject a string with chars that fail base64url decoding
      const headers = makeHeaders({ salt: "!!!invalid-chars!!!" });
      const result = validateUploadHeaders(headers, DEFAULT_CONFIG as ReturnType<typeof getConfig>);
      expect(result?.status).toBe(400);
      expect(result?.message).toContain("Invalid salt encoding");
    });

    it("should return 400 with 'Invalid password salt encoding' when passwordSalt cannot be decoded", () => {
      const headers = makeHeaders({
        hasPassword: true,
        passwordSalt: "!!!bad!!!",
        passwordAlgo: "argon2id",
      });
      const result = validateUploadHeaders(headers, DEFAULT_CONFIG as ReturnType<typeof getConfig>);
      expect(result?.status).toBe(400);
      expect(result?.message).toContain("Invalid password salt encoding");
    });

    it.each([
      ["authToken", "abc", "Auth token must be exactly 32 bytes"],
      ["ownerToken", "abc", "Owner token must be exactly 32 bytes"],
      [
        "authToken",
        Buffer.from(new Uint8Array(33)).toString("base64url"),
        "Auth token must be exactly 32 bytes",
      ],
    ] as const)("should return 400 when %s is %s", (field, value, message) => {
      const result = validateUploadHeaders(
        makeHeaders({ [field]: value }),
        DEFAULT_CONFIG as ReturnType<typeof getConfig>,
      );
      expect(result?.status).toBe(400);
      expect(result?.message).toBe(message);
    });

    it("should return null for valid headers with correct passwordSalt length", () => {
      const headers = makeHeaders({
        hasPassword: true,
        passwordSalt: validPwSalt16,
        passwordAlgo: "argon2id",
      });
      const result = validateUploadHeaders(headers, DEFAULT_CONFIG as ReturnType<typeof getConfig>);
      expect(result).toBeNull();
    });
  });

  // ── Quota reservations and the single-request body limit ──

  describe("upload quota on the HTTP transports", () => {
    const salt = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    const headersFor = (size: number) => ({
      "X-Auth-Token": fakeBase64urlToken(),
      "X-Owner-Token": fakeBase64urlToken(),
      "X-Salt": salt,
      "X-Max-Downloads": "1",
      "X-Expire-Sec": "86400",
      "X-File-Count": "1",
      "X-Content-Length": String(size),
    });

    /** The upload routes with a real quota, mounted the way src/index.ts mounts them. */
    function appWithQuota(limit: number, overrides: Partial<Config> = {}) {
      const config = {
        ...DEFAULT_CONFIG,
        FILE_UPLOAD_QUOTA_BYTES: limit,
        ...overrides,
      } as unknown as Config;
      vi.mocked(getConfig).mockReturnValue(config);
      const app = new Hono();
      app.route(
        "/api/upload",
        createUploadRoute(storage, { chunkDir, quota: createUploadQuota(config) }),
      );
      return app;
    }

    const init = async (app: Hono, size: number) => {
      const res = await app.request("/api/upload/init", { method: "POST", headers: headersFor(size) });
      return { status: res.status, id: res.status === 201 ? ((await res.json()) as { id: string }).id : "" };
    };
    const chunk = (app: Hono, id: string, size: number) =>
      app.request(`/api/upload/${id}/chunk?index=0`, { method: "POST", body: new Uint8Array(size) });
    const finalize = (app: Hono, id: string) =>
      app.request(`/api/upload/${id}/finalize`, { method: "POST" });

    it("reserves the declared size at init, so parallel uploads cannot pass the same check", async () => {
      const app = appWithQuota(1000);
      const opened = await Promise.all([init(app, 600), init(app, 600), init(app, 600)]);
      expect(opened.map((o) => o.status).sort()).toEqual([201, 413, 413]);
    });

    it("runs chunks and finalize on the reservation of their init, even one that fills the quota", async () => {
      const app = appWithQuota(10);
      const { status, id } = await init(app, 10);
      expect(status).toBe(201);
      expect((await chunk(app, id, 10)).status).toBe(200);
      expect((await finalize(app, id)).status).toBe(200);
      // Stored, so the quota is used up now.
      expect((await init(app, 1)).status).toBe(429);
    });

    it("gives the reservation back when finalize refuses the upload", async () => {
      const app = appWithQuota(10);
      const { id } = await init(app, 10);
      expect((await chunk(app, id, 5)).status).toBe(200);
      expect((await finalize(app, id)).status).toBe(400);
      expect((await init(app, 10)).status).toBe(201);
    });

    it("gives the reservation back when the init itself fails", async () => {
      const app = appWithQuota(10);
      const res = await app.request("/api/upload/init", {
        method: "POST",
        headers: { ...headersFor(10), "X-Expire-Sec": "999" },
      });
      expect(res.status).toBe(400);
      expect((await init(app, 10)).status).toBe(201);
    });

    it("counts a single-request upload and gives a failed one back", async () => {
      const app = appWithQuota(5);
      const tooLong = await app.request("/api/upload", {
        method: "POST",
        headers: headersFor(5),
        body: new Uint8Array(6),
      });
      expect(tooLong.status).toBe(413);
      const stored = await app.request("/api/upload", {
        method: "POST",
        headers: headersFor(5),
        body: new Uint8Array(5),
      });
      expect(stored.status).toBe(201);
      const again = await app.request("/api/upload", {
        method: "POST",
        headers: headersFor(1),
        body: new Uint8Array(1),
      });
      expect(again.status).toBe(429);
    });

    it("refuses an upload the storage limit has no room for before any data is sent", async () => {
      const app = appWithQuota(0, { STORAGE_MAX_SIZE: 10 });
      const { status, id } = await init(app, 10);
      expect(status).toBe(201);

      // The running upload holds its 10 bytes, so neither transport can start another one.
      const refused = await app.request("/api/upload/init", {
        method: "POST",
        headers: headersFor(1),
      });
      expect(refused.status).toBe(507);
      expect(await refused.json()).toEqual({ error: STORAGE_FULL_MESSAGE });
      const single = await app.request("/api/upload", {
        method: "POST",
        headers: headersFor(1),
        body: new Uint8Array(1),
      });
      expect(single.status).toBe(507);

      // Stored, the upload counts through its row instead.
      expect((await chunk(app, id, 10)).status).toBe(200);
      expect((await finalize(app, id)).status).toBe(200);
      expect((await init(app, 1)).status).toBe(507);
    });

    it("gives the storage of an upload that ends without being stored back", async () => {
      const app = appWithQuota(0, { STORAGE_MAX_SIZE: 10 });
      const { id } = await init(app, 10);
      expect((await chunk(app, id, 5)).status).toBe(200);
      expect((await finalize(app, id)).status).toBe(400);
      expect((await init(app, 10)).status).toBe(201);
    });

    it("guards both ways to start an upload, and only those", async () => {
      const guard: MiddlewareHandler = async (c) => c.json({ error: "Login required" }, 401);
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir, startGuard: guard }));
      const single = await app.request("/api/upload", {
        method: "POST",
        headers: headersFor(5),
        body: new Uint8Array(5),
      });
      expect(single.status).toBe(401);
      expect((await init(app, 5)).status).toBe(401);
      expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
      // A chunk or finalize request reaches its session check, which only an init could pass.
      expect((await chunk(app, "unknown-session", 5)).status).toBe(404);
      expect((await finalize(app, "unknown-session")).status).toBe(404);
    });

    it("drops a chunked upload that stops making progress and gives its reservation back", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      try {
        const app = appWithQuota(10);
        const stalled = await init(app, 10);
        expect(stalled.status).toBe(201);
        expect((await init(app, 10)).status).toBe(429);

        await vi.advanceTimersByTimeAsync(11 * 60 * 1000);
        expect((await finalize(app, stalled.id)).status).toBe(404);
        expect((await init(app, 10)).status).toBe(201);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps a chunked upload that makes progress", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      try {
        const app = appWithQuota(10);
        const { id } = await init(app, 10);
        await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
        expect((await chunk(app, id, 10)).status).toBe(200);
        await vi.advanceTimersByTimeAsync(9 * 60 * 1000);
        expect((await finalize(app, id)).status).toBe(200);
      } finally {
        vi.useRealTimers();
      }
    });

    const MiB = 1024 * 1024;
    const SECOND = 1000;
    const MINUTE = 60 * SECOND;

    /**
     * The body of a single-request upload, fed by hand, one feed at a time. `waiting()` settles
     * once the server took everything fed so far and asks for more, so the test knows the clock
     * of the progress rule runs from there, whatever the real I/O in between took.
     */
    function handFedBody() {
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      let fed = 0;
      let asks = 0;
      let cancelled = false;
      const waiters: Array<() => void> = [];
      const body = new ReadableStream<Uint8Array>(
        {
          start(c) {
            controller = c;
          },
          // With no queue, the stream asks only when the server waits for the next part.
          pull() {
            asks++;
            if (asks >= fed) waiters.splice(0).forEach((resolve) => resolve());
          },
          cancel() {
            cancelled = true;
          },
        },
        { highWaterMark: 0 },
      );
      return {
        body,
        feed: (size: number) => {
          fed++;
          controller.enqueue(new Uint8Array(size));
        },
        end: () => controller.close(),
        breakOff: (err: Error) => controller.error(err),
        waiting: () =>
          new Promise<void>((resolve) => (asks >= fed ? resolve() : waiters.push(resolve))),
        cancelled: () => cancelled,
      };
    }

    /**
     * Storage that reads a body only while the test lets it, like an S3 part that waits for
     * memory. `hold()` takes effect after the read running now, `held()` settles once storage
     * holds, and `release()` lets it read on. Nothing is written, the route stores the row.
     */
    function holdingStorage() {
      let gate: Promise<void> | null = null;
      let open = () => {};
      let holding = false;
      const waiters: Array<() => void> = [];
      vi.spyOn(storage, "save").mockImplementationOnce(async (_id, stream) => {
        const reader = stream.getReader();
        let bytes = 0;
        for (;;) {
          if (gate) {
            holding = true;
            waiters.splice(0).forEach((resolve) => resolve());
            await gate;
            holding = false;
          }
          const { done, value } = await reader.read();
          if (done) return bytes;
          bytes += value.byteLength;
        }
      });
      return {
        hold: () => {
          gate = new Promise((resolve) => (open = resolve));
        },
        held: () => new Promise<void>((resolve) => (holding ? resolve() : waiters.push(resolve))),
        release: () => {
          gate = null;
          open();
        },
      };
    }

    const singleUpload = (app: Hono, size: number, body: ReadableStream<Uint8Array>) =>
      app.request("/api/upload", {
        method: "POST",
        headers: headersFor(size),
        body,
        duplex: "half",
      } as RequestInit);

    it("ends a single-request upload whose body stops coming, and gives its reservation back", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      try {
        const app = appWithQuota(10, { STORAGE_MAX_SIZE: 10 });
        // The headers of a 10 byte upload, 4 bytes of its body, then nothing.
        const sender = handFedBody();
        sender.feed(4);
        const pending = singleUpload(app, 10, sender.body);
        await sender.waiting();

        await vi.advanceTimersByTimeAsync(5 * MINUTE);
        // Still running, so it holds its 10 bytes in the quota and the storage limit.
        expect((await init(app, 1)).status).toBe(429);

        await vi.advanceTimersByTimeAsync(6 * MINUTE);
        const res = await pending;
        expect(res.status).toBe(408);
        expect(await res.json()).toEqual({ error: "Upload timed out" });
        expect(res.headers.get("Connection")).toBe("close");
        expect(storedBlobs()).toEqual([]);
        expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
        expect((await init(app, 10)).status).toBe(201);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps a single-request upload whose body brings 1 MiB in every 10 minutes", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      try {
        const app = appWithQuota(0, { STORAGE_MAX_SIZE: 3 * MiB });
        const sender = handFedBody();
        sender.feed(MiB);
        const pending = singleUpload(app, 3 * MiB, sender.body);
        await sender.waiting();

        // The first window ends at 10 minutes with 2 MiB in, so a new one starts there, and
        // the last MiB comes 8 minutes into it.
        await vi.advanceTimersByTimeAsync(9 * MINUTE);
        sender.feed(MiB);
        await sender.waiting();
        await vi.advanceTimersByTimeAsync(9 * MINUTE);
        sender.feed(MiB);
        sender.end();
        expect((await pending).status).toBe(201);
      } finally {
        vi.useRealTimers();
      }
    });

    it("ends a single-request upload that stalls after it made progress", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      try {
        const app = appWithQuota(0, { STORAGE_MAX_SIZE: 3 * MiB });
        const sender = handFedBody();
        sender.feed(MiB);
        const pending = singleUpload(app, 3 * MiB, sender.body);
        await sender.waiting();
        await vi.advanceTimersByTimeAsync(9 * MINUTE);
        sender.feed(MiB);
        await sender.waiting();

        // 2 MiB in the first window count for nothing in the second, which brings none.
        await vi.advanceTimersByTimeAsync(11 * MINUTE);
        expect((await pending).status).toBe(408);
        expect(storedBlobs()).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("does not count the time storage holds a single-request body back, also across a window", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      try {
        const app = appWithQuota(0, { STORAGE_MAX_SIZE: 3 * MiB });
        const store = holdingStorage();
        store.hold();
        const sender = handFedBody();
        sender.feed(MiB);
        const pending = singleUpload(app, 3 * MiB, sender.body);
        await store.held();

        // Held back for 30 seconds, then storage waits for the sender until 10:45. The 10
        // minutes of waiting are full in between two checks, and when the window ends at
        // 11:00 storage holds the second MiB back and waits for nothing.
        await vi.advanceTimersByTimeAsync(30 * SECOND);
        store.release();
        await sender.waiting();
        store.hold();
        await vi.advanceTimersByTimeAsync(10 * MINUTE + 15 * SECOND);
        sender.feed(MiB);
        await store.held();
        await vi.advanceTimersByTimeAsync(15 * SECOND);

        // Held back for 11 minutes more, which says nothing about the sender.
        await vi.advanceTimersByTimeAsync(11 * MINUTE);
        store.release();
        await sender.waiting();
        sender.feed(MiB);
        sender.end();
        expect((await pending).status).toBe(201);
      } finally {
        vi.useRealTimers();
      }
    });

    it("lets go of a single-request upload whose sender breaks off, and stops watching it", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      try {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const app = appWithQuota(10, { STORAGE_MAX_SIZE: 10 });
        const timers = vi.getTimerCount();
        const sender = handFedBody();
        sender.feed(4);
        const pending = singleUpload(app, 10, sender.body);
        await sender.waiting();
        expect(vi.getTimerCount()).toBe(timers + 1);

        sender.breakOff(new Error("connection reset"));
        expect((await pending).status).toBe(500);
        expect(vi.getTimerCount()).toBe(timers);
        expect(storedBlobs()).toEqual([]);
        expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
        expect((await init(app, 10)).status).toBe(201);
      } finally {
        vi.useRealTimers();
      }
    });

    it("lets go of the sender's body when storage gives up on a single-request upload", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      try {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const app = appWithQuota(10, { STORAGE_MAX_SIZE: 10 });
        const timers = vi.getTimerCount();
        vi.spyOn(storage, "save").mockImplementationOnce(async (_id, stream) => {
          const reader = stream.getReader();
          await reader.read();
          const full = new Error("ENOSPC: no space left on device");
          await reader.cancel(full);
          throw full;
        });
        const sender = handFedBody();
        sender.feed(4);

        expect((await singleUpload(app, 10, sender.body)).status).toBe(500);
        expect(sender.cancelled()).toBe(true);
        expect(vi.getTimerCount()).toBe(timers);
        expect((await init(app, 10)).status).toBe(201);
      } finally {
        vi.useRealTimers();
      }
    });

    it("gives the reservation back and keeps no partial file when storage fails to save a single-request upload", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const app = appWithQuota(5);
      const save = storage.save.bind(storage);
      vi.spyOn(storage, "save").mockImplementationOnce(async (id, stream) => {
        await save(id, stream);
        throw new Error("ENOSPC: no space left on device");
      });

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: headersFor(5),
        body: new Uint8Array(5),
      });

      expect(res.status).toBe(500);
      expect(storedBlobs()).toEqual([]);
      expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
      expect((await init(app, 5)).status).toBe(201);
    });

    it("gives the reservation back and removes the blob when the row of a single-request upload cannot be written", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const app = appWithQuota(5);
      failUploadInserts();

      const res = await app.request("/api/upload", {
        method: "POST",
        headers: headersFor(5),
        body: new Uint8Array(5),
      });

      expect(res.status).toBe(500);
      expect(storedBlobs()).toEqual([]);
      expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
      expect((await init(app, 5)).status).toBe(201);
    });

    it("gives the reservation back and aborts the storage upload when finalizing storage fails", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const app = appWithQuota(10);
      const { id } = await init(app, 10);
      expect((await chunk(app, id, 10)).status).toBe(200);
      vi.spyOn(storage, "finalizeChunkedUpload").mockRejectedValueOnce(
        new Error("CompleteMultipartUpload failed"),
      );

      expect((await finalize(app, id)).status).toBe(500);

      expect(await storage.exists(id)).toBe(false);
      expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
      expect((await init(app, 10)).status).toBe(201);
    });

    it("gives the reservation back and removes the blob when the row cannot be written at finalize", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const app = appWithQuota(10);
      const { id } = await init(app, 10);
      expect((await chunk(app, id, 10)).status).toBe(200);
      failUploadInserts();

      expect((await finalize(app, id)).status).toBe(500);

      expect(await storage.exists(id)).toBe(false);
      expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
      expect((await init(app, 10)).status).toBe(201);
    });

    it("stops a single-request body at its declared size and keeps nothing of it", async () => {
      const app = new Hono();
      app.route("/api/upload", createUploadRoute(storage, { chunkDir }));
      const res = await app.request("/api/upload", {
        method: "POST",
        headers: headersFor(5),
        body: new Uint8Array(64 * 1024),
      });
      expect(res.status).toBe(413);
      expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
      const left = readdirSync(storageCtx.tempDir).filter((name) => name.endsWith(".bin"));
      expect(left).toEqual([]);
    });
  });

  // ── Password-protected uploads (GHSA-rxxj-c5wr-phqp) ──

  describe("password-protected uploads", () => {
    const authToken = fakeBase64urlToken();
    const encryptedMeta = Buffer.from(crypto.getRandomValues(new Uint8Array(1040)));
    const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(12)));

    function insertProtected() {
      insertTestUpload(dbCtx.db, {
        authToken,
        hasPassword: true,
        passwordSalt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
        passwordAlgo: "argon2id-v2",
        encryptedMeta,
        nonce,
      });
    }

    /** The info, password and download routes sharing one lockout, as src/index.ts mounts them. */
    function appWithLockout(maxAttempts = 3) {
      const lockout = createPasswordLockout(maxAttempts, 60_000);
      const app = new Hono();
      app.route("/api/info", infoRoute);
      app.route("/api/password", createPasswordRoute(lockout));
      app.route("/api/download", createDownloadRoute(storage, lockout));
      return app;
    }

    const guessPassword = (app: Hono, token: string) =>
      app.request(`/api/password/${TEST_UUID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authToken: token }),
      });
    const guessDownload = (app: Hono, token: string) =>
      app.request(`/api/download/${TEST_UUID}`, { headers: { "X-Auth-Token": token } });

    it("keeps the encrypted metadata out of the public info, so no guess can be tested offline", async () => {
      insertProtected();
      const body = await (await appWithLockout().request(`/api/info/${TEST_UUID}`)).json();
      expect(body.hasPassword).toBe(true);
      expect(body.encryptedMeta).toBeNull();
      expect(body.nonce).toBeNull();
      // What a client needs to derive the keys is still there.
      expect(body.passwordSalt).toBeTruthy();
      expect(body.salt).toBeTruthy();
    });

    it("still shows the metadata of an upload without a password", async () => {
      insertTestUpload(dbCtx.db, { encryptedMeta, nonce });
      const body = await (await appWithLockout().request(`/api/info/${TEST_UUID}`)).json();
      expect(body.encryptedMeta).toBe(encryptedMeta.toString("base64"));
      expect(body.nonce).toBe(nonce.toString("base64"));
    });

    it("hands out the metadata after the password check, and only then", async () => {
      insertProtected();
      const app = appWithLockout();

      const wrong = await guessPassword(app, fakeBase64urlToken());
      expect(wrong.status).toBe(401);
      expect(await wrong.json()).not.toHaveProperty("encryptedMeta");

      const right = await guessPassword(app, authToken);
      expect(right.status).toBe(200);
      expect(await right.json()).toEqual({
        ok: true,
        encryptedMeta: encryptedMeta.toString("base64"),
        nonce: nonce.toString("base64"),
      });
    });

    it("counts wrong tokens at the download and locks it like the password check", async () => {
      insertProtected();
      const app = appWithLockout(3);
      for (let i = 0; i < 3; i++) {
        expect((await guessDownload(app, fakeBase64urlToken())).status).toBe(401);
      }
      // Locked, the right token included, so the download is no way around the lockout.
      expect((await guessDownload(app, authToken)).status).toBe(429);
      expect((await guessPassword(app, authToken)).status).toBe(429);
    });

    it("does not count a request without a token, which another site can send", async () => {
      insertProtected();
      const app = appWithLockout(3);
      for (let i = 0; i < 5; i++) {
        expect((await app.request(`/api/download/${TEST_UUID}`)).status).toBe(401);
      }
      const right = await guessPassword(app, authToken);
      expect(right.status).toBe(200);
    });

    it("forgets the wrong guesses after a download with the right token", async () => {
      insertProtected();
      await storage.save(TEST_UUID, new ReadableStream({
        start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.close(); },
      }));
      const app = appWithLockout(3);
      expect((await guessDownload(app, fakeBase64urlToken())).status).toBe(401);
      expect((await guessDownload(app, fakeBase64urlToken())).status).toBe(401);
      expect((await guessDownload(app, authToken)).status).toBe(200);
      // Two more wrong tokens would have locked it without the reset.
      expect((await guessDownload(app, fakeBase64urlToken())).status).toBe(401);
      expect((await guessDownload(app, fakeBase64urlToken())).status).toBe(401);
      expect((await guessPassword(app, authToken)).status).toBe(200);
    });

    it("evaluates no more guesses than the lockout allows when bodies are held back", async () => {
      insertProtected();
      const app = appWithLockout(3);
      const statuses = await heldBackBodies(
        (body) =>
          app.request(`/api/password/${TEST_UUID}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
            duplex: "half",
          } as RequestInit),
        Array.from({ length: 10 }, () => JSON.stringify({ authToken: fakeBase64urlToken() })),
      );
      // Every request passed the first check while no failure was recorded yet. Before the
      // second check right at the comparison, all ten guesses were evaluated.
      expect(statuses.filter((s) => s === 401)).toHaveLength(3);
      expect(statuses.filter((s) => s === 429)).toHaveLength(7);
    });

    it("evaluates no more guesses than the lockout allows when downloads arrive together", async () => {
      insertProtected();
      const app = appWithLockout(3);
      const statuses = (
        await Promise.all(Array.from({ length: 10 }, () => guessDownload(app, fakeBase64urlToken())))
      ).map((res) => res.status);
      expect(statuses.filter((s) => s === 401)).toHaveLength(3);
      expect(statuses.filter((s) => s === 429)).toHaveLength(7);
    });

    it("shares one count between the password check and the download", async () => {
      insertProtected();
      const app = appWithLockout(3);
      expect((await guessPassword(app, fakeBase64urlToken())).status).toBe(401);
      expect((await guessPassword(app, fakeBase64urlToken())).status).toBe(401);
      expect((await guessDownload(app, fakeBase64urlToken())).status).toBe(401);
      expect((await guessDownload(app, fakeBase64urlToken())).status).toBe(429);
    });
  });
});

// ── Download auth edge cases ──────────────────────────────────────────────────

describe("download auth edge cases", () => {
  let dbCtx: ReturnType<typeof createTestDb>;
  let storageCtx: Awaited<ReturnType<typeof createTestStorage>>;

  beforeEach(async () => {
    dbCtx = createTestDb();
    storageCtx = await createTestStorage();
    vi.mocked(getDb).mockReturnValue(dbCtx.db);
    vi.mocked(getConfig).mockReturnValue(DEFAULT_CONFIG);
  });

  afterEach(() => {
    dbCtx.cleanup();
    storageCtx.cleanup();
    vi.restoreAllMocks();
  });

  it("returns 404 when the upload does not exist in the database", async () => {
    // DB is empty - no upload inserted
    const app = new Hono();
    app.route("/api/download", createDownloadRoute(storageCtx.storage, createPasswordLockout(10, 60_000)));

    const res = await app.request(`/api/download/${TEST_UUID}`, {
      headers: { "X-Auth-Token": fakeBase64urlToken() },
    });

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe("Upload not found");
  });

  it("returns 401 for an auth token containing non-base64url characters", async () => {
    insertTestUpload(dbCtx.db);
    const app = new Hono();
    app.route("/api/download", createDownloadRoute(storageCtx.storage, createPasswordLockout(10, 60_000)));

    const res = await app.request(`/api/download/${TEST_UUID}`, {
      headers: { "X-Auth-Token": "!!!invalid-base64url!!!" },
    });

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe("Invalid auth token format");
  });
});

// ── ownerMiddleware edge cases ────────────────────────────────────────────────

describe("ownerMiddleware edge cases", () => {
  let dbCtx: ReturnType<typeof createTestDb>;
  let storageCtx: Awaited<ReturnType<typeof createTestStorage>>;

  beforeEach(async () => {
    dbCtx = createTestDb();
    storageCtx = await createTestStorage();
    vi.mocked(getDb).mockReturnValue(dbCtx.db);
    vi.mocked(getConfig).mockReturnValue(DEFAULT_CONFIG);
  });

  afterEach(() => {
    dbCtx.cleanup();
    storageCtx.cleanup();
    vi.restoreAllMocks();
  });

  it("returns 400 when the route has no :id param", async () => {
    const app = new Hono();
    app.delete("/test", ownerMiddleware, (c) => c.json({ ok: true }));

    const res = await app.request("/test", {
      method: "DELETE",
      headers: { "X-Owner-Token": fakeBase64urlToken() },
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("Missing upload ID");
  });

  it("returns 404 when the upload does not exist in the database", async () => {
    // DB is empty
    const app = new Hono();
    app.route("/api/upload", createDeleteRoute(storageCtx.storage));

    const res = await app.request(`/api/upload/${TEST_UUID}`, {
      method: "DELETE",
      headers: { "X-Owner-Token": fakeBase64urlToken() },
    });

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe("Upload not found");
  });

  it("returns 401 for an owner token containing non-base64url characters", async () => {
    insertTestUpload(dbCtx.db);
    const app = new Hono();
    app.route("/api/upload", createDeleteRoute(storageCtx.storage));

    const res = await app.request(`/api/upload/${TEST_UUID}`, {
      method: "DELETE",
      headers: { "X-Owner-Token": "!!!invalid-base64url!!!" },
    });

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe("Invalid owner token format");
  });

  it("returns 401 without an owner token and leaves the upload alone", async () => {
    insertTestUpload(dbCtx.db);
    const app = new Hono();
    app.route("/api/upload", createDeleteRoute(storageCtx.storage));

    const res = await app.request(`/api/upload/${TEST_UUID}`, { method: "DELETE" });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Missing X-Owner-Token header" });
    expect(dbCtx.db.select().from(uploads).all()).toHaveLength(1);
  });

  it("returns 401 for a well-formed but wrong owner token and leaves the upload alone", async () => {
    insertTestUpload(dbCtx.db);
    const app = new Hono();
    app.route("/api/upload", createDeleteRoute(storageCtx.storage));

    const res = await app.request(`/api/upload/${TEST_UUID}`, {
      method: "DELETE",
      headers: { "X-Owner-Token": fakeBase64urlToken() },
    });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Invalid owner token" });
    expect(dbCtx.db.select().from(uploads).all()).toHaveLength(1);
  });
});

// ── Download edge cases ───────────────────────────────────────────────────────

describe("download route edge cases", () => {
  let dbCtx: ReturnType<typeof createTestDb>;
  let storageCtx: Awaited<ReturnType<typeof createTestStorage>>;

  beforeEach(async () => {
    dbCtx = createTestDb();
    storageCtx = await createTestStorage();
    vi.mocked(getDb).mockReturnValue(dbCtx.db);
    vi.mocked(getConfig).mockReturnValue(DEFAULT_CONFIG);
  });

  afterEach(() => {
    dbCtx.cleanup();
    storageCtx.cleanup();
    vi.restoreAllMocks();
  });

  it("returns 500 when the file does not exist in storage", async () => {
    const authToken = fakeBase64urlToken();
    insertTestUpload(dbCtx.db, { authToken });
    // File deliberately not saved to storage

    const app = new Hono();
    app.route("/api/download", createDownloadRoute(storageCtx.storage, createPasswordLockout(10, 60_000)));

    const res = await app.request(`/api/download/${TEST_UUID}`, {
      headers: { "X-Auth-Token": authToken },
    });

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toContain("File not found on disk");
  });

  it("returns 410 when the atomic download increment is blocked by a race condition", async () => {
    const authToken = fakeBase64urlToken();
    const fileData = new Uint8Array([1, 2, 3]);
    insertTestUpload(dbCtx.db, { authToken, size: fileData.length, maxDownloads: 1 });
    await storageCtx.storage.save(TEST_UUID, new ReadableStream({
      start(c) { c.enqueue(fileData); c.close(); },
    }));

    // Simulate race: the conditional UPDATE matches 0 rows
    const updateSpy = vi.spyOn(dbCtx.db, "update").mockReturnValueOnce({
      set: () => ({
        where: () => ({
          run: () => ({ changes: 0, lastInsertRowid: 0n }),
        }),
      }),
    } as ReturnType<typeof dbCtx.db.update>);

    const app = new Hono();
    app.route("/api/download", createDownloadRoute(storageCtx.storage, createPasswordLockout(10, 60_000)));

    const res = await app.request(`/api/download/${TEST_UUID}`, {
      headers: { "X-Auth-Token": authToken },
    });

    expect(res.status).toBe(410);
    const body = await res.json();
    expect(body.error).toContain("no longer available");
    updateSpy.mockRestore();
  });

  it("returns a presigned URL JSON response when the storage backend supports it", async () => {
    const authToken = fakeBase64urlToken();
    // A whole second, since the database keeps timestamps in seconds.
    const expiresAt = new Date(Math.floor(Date.now() / 1000) * 1000 + 3600_000);
    insertTestUpload(dbCtx.db, { authToken, size: 100, fileCount: 2, expiresAt });

    const presignedUrl = "https://s3.example.com/bucket/file?sig=abc123";
    const mockStorage: StorageBackend = {
      init: async () => {},
      save: async () => {},
      exists: async () => true,
      createReadStream: storageCtx.storage.createReadStream.bind(storageCtx.storage),
      delete: async () => {},
      supportsPresignedUrls: () => true,
      getPresignedDownloadUrl: vi.fn(async () => presignedUrl),
    };

    // The DB update needs to succeed (changes=1) so the route proceeds to presign
    const updateSpy = vi.spyOn(dbCtx.db, "update").mockReturnValueOnce({
      set: () => ({
        where: () => ({
          run: () => ({ changes: 1, lastInsertRowid: 0n }),
        }),
      }),
    } as ReturnType<typeof dbCtx.db.update>);

    const app = new Hono();
    app.route("/api/download", createDownloadRoute(mockStorage, createPasswordLockout(10, 60_000)));

    const res = await app.request(`/api/download/${TEST_UUID}`, {
      headers: { "X-Auth-Token": authToken },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe(presignedUrl);
    expect(body.size).toBe(100);
    expect(body.fileCount).toBe(2);
    // The URL may never outlive the upload, so the route hands the storage its expiry.
    expect(mockStorage.getPresignedDownloadUrl).toHaveBeenCalledWith(TEST_UUID, expiresAt);
    updateSpy.mockRestore();
  });
});
