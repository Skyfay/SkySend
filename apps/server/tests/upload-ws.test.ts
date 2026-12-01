import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createTestDb, createTestStorage } from "./helpers.js";
import { createFakeWs, createMockUpgrade, msgEvent } from "./ws-helpers.js";
import type { WSContext, WSEvents } from "hono/ws";
import { uploads } from "../src/db/schema.js";
import type { FileStorage } from "../src/storage/filesystem.js";

// Mocks - order matters (hoisted before the route import).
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
import { getConfig } from "../src/lib/config.js";
import { createUploadWsRoute, type UploadWsRouteDeps } from "../src/routes/upload-ws.js";
import {
  FRAME_STALL_MS,
  MIN_FRAME_BYTES,
  WS_MAX_PAYLOAD,
  WsBufferMemory,
} from "../src/lib/ws-upload.js";
import { PROGRESS_WINDOW_MS } from "../src/lib/chunked-upload.js";
import { hashEncodedToken } from "../src/lib/request-validation.js";
import { createUploadQuota, STORAGE_FULL_MESSAGE } from "../src/middleware/quota.js";

const DEFAULT_CONFIG = {
  PORT: 3000,
  HOST: "0.0.0.0",
  BASE_URL: "http://localhost:3000",
  DATA_DIR: "./data",
  UPLOADS_DIR: "/tmp/uploads",
  FILE_MAX_SIZE: 2 * 1024 ** 3,
  FILE_EXPIRE_OPTIONS_SEC: [300, 3600, 86400, 604800],
  FILE_DEFAULT_EXPIRE_SEC: 86400,
  FILE_DOWNLOAD_OPTIONS: [1, 2, 3, 4, 5, 10, 20, 50, 100],
  FILE_DEFAULT_DOWNLOAD: 1,
  FILE_MAX_FILES_PER_UPLOAD: 32,
  FILE_UPLOAD_QUOTA_BYTES: 0,
  FILE_UPLOAD_QUOTA_WINDOW: 86400,
  FILE_UPLOAD_CONCURRENT_CHUNKS: 3,
  FILE_UPLOAD_SPEED_LIMIT: 0,
  FILE_UPLOAD_WS: true,
  FILE_UPLOAD_WS_MAX_BUFFER: 16 * 1024 * 1024,
  FILE_UPLOAD_WS_MEMORY_LIMIT: 256 * 1024 * 1024,
  NOTE_MAX_SIZE: 1024 ** 2,
  NOTE_EXPIRE_OPTIONS_SEC: [300, 3600, 86400, 604800],
  NOTE_DEFAULT_EXPIRE_SEC: 86400,
  NOTE_VIEW_OPTIONS: [1, 2, 3, 5, 10, 20, 50, 100],
  NOTE_DEFAULT_VIEWS: 1,
  CLEANUP_INTERVAL: 60,
  CUSTOM_TITLE: "SkySend",
  CORS_ORIGINS: [],
  RATE_LIMIT_WINDOW: 60000,
  RATE_LIMIT_MAX: 60,
  TRUST_PROXY: false,
  ENABLED_SERVICES: ["file", "note"] as ("file" | "note")[],
  STORAGE_BACKEND: "filesystem" as const,
  S3_FORCE_PATH_STYLE: false,
  S3_PRESIGNED_EXPIRY: 300,
  S3_PART_SIZE: 8 * 1024 * 1024,
  S3_CONCURRENCY: 8,
};

/** Build a valid upload-init payload. */
function buildHeaders(overrides: Record<string, unknown> = {}) {
  const authToken = "a".repeat(43);
  const ownerToken = "b".repeat(43);
  // SALT_LENGTH = 32 bytes (updated in crypto package - legacy 16-byte salts are only
  // accepted for decryption of old uploads, new uploads must use 32 bytes).
  const salt = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  return {
    authToken,
    ownerToken,
    salt,
    maxDownloads: "3",
    expireSec: "3600",
    fileCount: "1",
    contentLength: "64",
    hasPassword: "false",
    ...overrides,
  };
}

describe("upload-ws route", () => {
  let dbCtx: ReturnType<typeof createTestDb>;
  let storageCtx: Awaited<ReturnType<typeof createTestStorage>>;
  let storage: FileStorage;

  beforeEach(async () => {
    dbCtx = createTestDb();
    storageCtx = await createTestStorage();
    storage = storageCtx.storage;
    vi.mocked(getDb).mockReturnValue(dbCtx.db);
    vi.mocked(getConfig).mockReturnValue({
      ...DEFAULT_CONFIG,
      UPLOADS_DIR: storageCtx.tempDir,
    } as unknown as ReturnType<typeof getConfig>);
  });

  afterEach(() => {
    dbCtx.cleanup();
    storageCtx.cleanup();
    vi.restoreAllMocks();
  });

  async function bootstrap() {
    const mock = createMockUpgrade();
    const route = createUploadWsRoute({
      storage,
      upgradeWebSocket: mock.upgrade,
      memory: new WsBufferMemory(DEFAULT_CONFIG.FILE_UPLOAD_WS_MEMORY_LIMIT),
      quota: { reserve: () => ({ ok: true, reservation: null }) },
    });
    // Trigger the middleware to install the event handlers.
    await route.request("/", {
      method: "GET",
      headers: { "X-Forwarded-For": "127.0.0.1" },
    });
    return { events: mock.getEvents() };
  }

  it("completes a happy-path upload", async () => {
    const { events } = await bootstrap();
    const fake = createFakeWs();
    const headers = buildHeaders({ contentLength: "64" });

    // 1) init
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers })),
      fake.ws,
    );
    const ready = fake.allJson().find((m) => m.type === "ready") ?? null;
    expect(ready).toMatchObject({ type: "ready" });
    const uploadId = (ready as { id: string }).id;
    expect(uploadId).toMatch(/^[0-9a-f-]{36}$/);

    // 2) send 64 bytes of payload
    const payload = new Uint8Array(64);
    crypto.getRandomValues(payload);
    await events.onMessage!(msgEvent(payload.buffer), fake.ws);

    // 3) finalize
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "finalize" })),
      fake.ws,
    );

    const doneFrames = fake.allJson().filter((m) => m.type === "done");
    expect(doneFrames).toHaveLength(1);
    expect(doneFrames[0]).toMatchObject({ type: "done", id: uploadId });
    expect(fake.closed).toMatchObject({ code: 1000 });

    // DB record
    const row = dbCtx.db.select().from(uploads).where(eq(uploads.id, uploadId)).get();
    expect(row).toBeTruthy();
    expect(row!.size).toBe(64);
    // Only hashes, so a copy of the database grants nothing (GHSA-mw3x-r52w-m8fm).
    expect(row!.authToken).toBe(hashEncodedToken(String(headers.authToken)));
    expect(row!.ownerToken).toBe(hashEncodedToken(String(headers.ownerToken)));
    expect(row!.tokensHashed).toBe(true);

    // File content matches
    const written = await readFile(storageCtx.tempDir + "/" + uploadId + ".bin");
    expect(new Uint8Array(written)).toEqual(payload);
  });

  it("answers a frame that is JSON but not an object instead of crashing", async () => {
    const { events } = await bootstrap();
    const fake = createFakeWs();
    await events.onMessage!(msgEvent("null"), fake.ws);
    expect(fake.lastJson()).toMatchObject({
      type: "error",
      message: "First message must be of type 'init'",
    });
  });

  it("leaves no file behind when the socket closes while the init is checked", async () => {
    const { events } = await bootstrap();
    const fake = createFakeWs();
    const opening = events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders() })),
      fake.ws,
    );
    await events.onClose!(new CloseEvent("close"), fake.ws);
    await opening;
    const { readdirSync } = await import("node:fs");
    expect(readdirSync(storageCtx.tempDir).filter((name) => name.endsWith(".bin"))).toHaveLength(0);
  });

  it("stores nothing when the socket closes during finalize", async () => {
    const { events } = await bootstrap();
    const fake = createFakeWs();
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders({ contentLength: "64" }) })),
      fake.ws,
    );
    await events.onMessage!(msgEvent(new Uint8Array(64).buffer), fake.ws);
    // The close lands while finalize writes the last bytes to storage.
    const append = storage.appendChunk.bind(storage);
    vi.spyOn(storage, "appendChunk").mockImplementationOnce(async (id, stream) => {
      await events.onClose!(new CloseEvent("close"), fake.ws);
      return append(id, stream);
    });
    await events.onMessage!(msgEvent(JSON.stringify({ type: "finalize" })), fake.ws);
    expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
    const { readdirSync } = await import("node:fs");
    expect(readdirSync(storageCtx.tempDir).filter((name) => name.endsWith(".bin"))).toHaveLength(0);
  });

  it("ends the upload as soon as a write to storage fails, without waiting for finalize", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { events } = await bootstrap();
    const fake = createFakeWs();
    const size = 8 * 1024 * 1024;
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders({ contentLength: String(size) }) })),
      fake.ws,
    );
    vi.spyOn(storage, "appendChunk").mockRejectedValueOnce(new Error("bucket gone"));
    // Half of the upload fills the buffer past its flush threshold.
    await events.onMessage!(msgEvent(new Uint8Array(size / 2).buffer), fake.ws);

    await vi.waitFor(() => expect(fake.closed?.code).toBe(1011));
    expect(fake.lastJson()).toMatchObject({ type: "error", message: "Storage write failed" });
    expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
    const { readdirSync } = await import("node:fs");
    await vi.waitFor(() =>
      expect(readdirSync(storageCtx.tempDir).filter((name) => name.endsWith(".bin"))).toHaveLength(0),
    );
  });

  it("rejects invalid init payload", async () => {
    const { events } = await bootstrap();
    const fake = createFakeWs();
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "notinit" })),
      fake.ws,
    );
    const err = fake.allJson().find((m) => m.type === "error");
    expect(err).toBeTruthy();
    expect(fake.closed?.code).toBeDefined();
  });

  it("rejects when bytes exceed contentLength", async () => {
    const { events } = await bootstrap();
    const fake = createFakeWs();
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders({ contentLength: "10" }) })),
      fake.ws,
    );

    const tooBig = new Uint8Array(20);
    await events.onMessage!(msgEvent(tooBig.buffer), fake.ws);

    const err = fake.allJson().find((m) => m.type === "error");
    expect(err).toMatchObject({ type: "error" });
    expect(String((err as { message: string }).message)).toMatch(/more bytes/i);
  });

  it("refuses an empty frame, which costs heap but counts no bytes (GHSA-vhxm-g864-hhqr)", async () => {
    const { events } = await bootstrap();
    const fake = createFakeWs();
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders({ contentLength: "64" }) })),
      fake.ws,
    );
    await events.onMessage!(msgEvent(new Uint8Array(0).buffer), fake.ws);
    expect(fake.lastJson()).toMatchObject({ type: "error", message: "Frame too small" });
    expect(fake.closed?.code).toBe(1008);
    await vi.waitFor(() =>
      expect(readdirSync(storageCtx.tempDir).filter((f) => f.endsWith(".bin"))).toHaveLength(0),
    );
  });

  it("refuses a short frame that does not end the upload", async () => {
    const { events } = await bootstrap();
    const fake = createFakeWs();
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders({ contentLength: "1024" }) })),
      fake.ws,
    );
    await events.onMessage!(msgEvent(new Uint8Array(1).buffer), fake.ws);
    expect(fake.lastJson()).toMatchObject({ type: "error", message: "Frame too small" });
    expect(fake.closed?.code).toBe(1008);
  });

  it("rejects when finalize sees fewer bytes than declared", async () => {
    const { events } = await bootstrap();
    const fake = createFakeWs();
    await events.onMessage!(
      msgEvent(
        JSON.stringify({
          type: "init",
          headers: buildHeaders({ contentLength: String(2 * MIN_FRAME_BYTES) }),
        }),
      ),
      fake.ws,
    );
    await events.onMessage!(msgEvent(new Uint8Array(MIN_FRAME_BYTES).buffer), fake.ws);
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "finalize" })),
      fake.ws,
    );
    const err = fake.allJson().find((m) => m.type === "error");
    expect(err).toMatchObject({ type: "error" });
    expect(String((err as { message: string }).message)).toMatch(/size/i);
  });

  it("rejects handshake when quota denies", async () => {
    const mock = createMockUpgrade();
    const route = createUploadWsRoute({
      storage,
      upgradeWebSocket: mock.upgrade,
      memory: new WsBufferMemory(DEFAULT_CONFIG.FILE_UPLOAD_WS_MEMORY_LIMIT),
      quota: {
        reserve: () => ({ ok: false, status: 429, reason: "Upload quota exceeded. Try again later." }),
      },
    });
    await route.request("/", { method: "GET" });
    const events = mock.getEvents();
    const fake = createFakeWs();
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders() })),
      fake.ws,
    );
    const err = fake.allJson().find((m) => m.type === "error");
    expect(err).toMatchObject({ type: "error", message: "Upload quota exceeded. Try again later." });
  });

  it("sends keepalive messages during slow finalization", async () => {
    const { events } = await bootstrap();
    const fake = createFakeWs();
    const headers = buildHeaders({ contentLength: "16" });

    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers })),
      fake.ws,
    );
    await events.onMessage!(msgEvent(new Uint8Array(16).buffer), fake.ws);

    // Delay finalizeChunkedUpload so the keepalive timer fires before done.
    let resolveFinalize!: () => void;
    vi.spyOn(storage, "finalizeChunkedUpload").mockReturnValueOnce(
      new Promise<void>((resolve) => { resolveFinalize = resolve; }),
    );

    // Switch to fake timers before finalize so setInterval uses them.
    vi.useFakeTimers();
    try {
      const finalizePromise = events.onMessage!(
        msgEvent(JSON.stringify({ type: "finalize" })),
        fake.ws,
      );

      // Advance past the 5 s keepalive interval.
      await vi.advanceTimersByTimeAsync(5_001);

      const keepalives = fake.allJson().filter((m) => m.type === "keepalive");
      expect(keepalives.length).toBeGreaterThanOrEqual(1);

      // Let finalization complete and verify done is sent.
      resolveFinalize();
      await finalizePromise;
    } finally {
      vi.useRealTimers();
    }

    const done = fake.allJson().find((m) => m.type === "done");
    expect(done).toBeTruthy();
  });

  it("writes a buffer below the flush threshold out after a second", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { events } = await bootstrap();
      const fake = createFakeWs();
      const append = vi.spyOn(storage, "appendChunk");
      await events.onMessage!(
        msgEvent(
          JSON.stringify({
            type: "init",
            headers: buildHeaders({ contentLength: String(2 * MIN_FRAME_BYTES + 44) }),
          }),
        ),
        fake.ws,
      );
      await events.onMessage!(msgEvent(new Uint8Array(MIN_FRAME_BYTES).buffer), fake.ws);
      // A later frame does not push the deadline back.
      await vi.advanceTimersByTimeAsync(600);
      await events.onMessage!(msgEvent(new Uint8Array(MIN_FRAME_BYTES).buffer), fake.ws);
      expect(append).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(400);
      expect(append).toHaveBeenCalledTimes(1);

      await events.onMessage!(msgEvent(new Uint8Array(44).buffer), fake.ws);
      await events.onMessage!(msgEvent(JSON.stringify({ type: "finalize" })), fake.ws);
      expect(fake.lastJson()).toMatchObject({ type: "done" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a stored upload when recording the quota fails", async () => {
    const mock = createMockUpgrade();
    const route = createUploadWsRoute({
      storage,
      upgradeWebSocket: mock.upgrade,
      memory: new WsBufferMemory(DEFAULT_CONFIG.FILE_UPLOAD_WS_MEMORY_LIMIT),
      quota: {
        reserve: () => ({
          ok: true,
          reservation: {
            commit: () => {
              throw new Error("SQLITE_BUSY");
            },
            release: vi.fn(),
          },
        }),
      },
    });
    await route.request("/", { method: "GET" });
    const events = mock.getEvents();
    const fake = createFakeWs();
    vi.spyOn(console, "error").mockImplementation(() => {});

    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders({ contentLength: "16" }) })),
      fake.ws,
    );
    await events.onMessage!(msgEvent(new Uint8Array(16).buffer), fake.ws);
    await events.onMessage!(msgEvent(JSON.stringify({ type: "finalize" })), fake.ws);

    const done = fake.lastJson() as { type: string; id: string };
    expect(done.type).toBe("done");
    expect(await storage.exists(done.id)).toBe(true);
    const row = dbCtx.db.select().from(uploads).where(eq(uploads.id, done.id)).get();
    expect(row?.size).toBe(16);
  });

  it("commits the quota reservation on successful finalize", async () => {
    const mock = createMockUpgrade();
    const reservation = { commit: vi.fn(), release: vi.fn() };
    const route = createUploadWsRoute({
      storage,
      upgradeWebSocket: mock.upgrade,
      memory: new WsBufferMemory(DEFAULT_CONFIG.FILE_UPLOAD_WS_MEMORY_LIMIT),
      quota: { reserve: () => ({ ok: true, reservation }) },
    });
    await route.request("/", { method: "GET" });
    const events = mock.getEvents();
    const fake = createFakeWs();

    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders({ contentLength: "16" }) })),
      fake.ws,
    );
    await events.onMessage!(msgEvent(new Uint8Array(16).buffer), fake.ws);
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "finalize" })),
      fake.ws,
    );

    expect(reservation.commit).toHaveBeenCalledWith(16);
  });

  it("gives the quota reservation back when the socket closes before finalize", async () => {
    const mock = createMockUpgrade();
    const reservation = { commit: vi.fn(), release: vi.fn() };
    const route = createUploadWsRoute({
      storage,
      upgradeWebSocket: mock.upgrade,
      memory: new WsBufferMemory(DEFAULT_CONFIG.FILE_UPLOAD_WS_MEMORY_LIMIT),
      quota: { reserve: () => ({ ok: true, reservation }) },
    });
    await route.request("/", { method: "GET" });
    const events = mock.getEvents();
    const fake = createFakeWs();

    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders({ contentLength: "16" }) })),
      fake.ws,
    );
    await events.onMessage!(msgEvent(new Uint8Array(8).buffer), fake.ws);
    await events.onClose!(new CloseEvent("close"), fake.ws);

    expect(reservation.release).toHaveBeenCalled();
    expect(reservation.commit).not.toHaveBeenCalled();
  });

  // ── Init frame checks ───────────────────────────────

  it("refuses an init the storage limit has no room for and frees the space of a closed socket", async () => {
    const config = {
      ...DEFAULT_CONFIG,
      UPLOADS_DIR: storageCtx.tempDir,
      STORAGE_MAX_SIZE: 20,
    } as unknown as ReturnType<typeof getConfig>;
    vi.mocked(getConfig).mockReturnValue(config);
    const mock = createMockUpgrade();
    const route = createUploadWsRoute({
      storage,
      upgradeWebSocket: mock.upgrade,
      memory: new WsBufferMemory(DEFAULT_CONFIG.FILE_UPLOAD_WS_MEMORY_LIMIT),
      quota: createUploadQuota(config),
    });
    await route.request("/", { method: "GET" });
    const events = mock.getEvents();
    const init = async (size: number) => {
      const fake = createFakeWs();
      const headers = buildHeaders({ contentLength: String(size) });
      await events.onMessage!(msgEvent(JSON.stringify({ type: "init", headers })), fake.ws);
      return fake;
    };
    const frame = (fake: ReturnType<typeof createFakeWs>, type: string) =>
      fake.allJson().find((m) => m.type === type);

    const running = await init(16);
    expect(frame(running, "ready")).toBeTruthy();
    const refused = await init(16);
    expect(frame(refused, "error")).toEqual({
      type: "error",
      message: STORAGE_FULL_MESSAGE,
      status: 507,
    });
    expect(frame(refused, "ready")).toBeUndefined();

    await events.onClose!(new CloseEvent("close"), running.ws);
    const stored = await init(16);
    expect(frame(stored, "ready")).toBeTruthy();
    await events.onMessage!(msgEvent(new Uint8Array(16).buffer), stored.ws);
    await events.onMessage!(msgEvent(JSON.stringify({ type: "finalize" })), stored.ws);
    expect(stored.lastJson()).toMatchObject({ type: "done" });

    // The stored upload takes 16 of the 20 bytes.
    expect(frame(await init(5), "error")).toMatchObject({ status: 507 });
    expect(frame(await init(4), "ready")).toBeTruthy();
  });

  /** The route with a quota whose reservations the test can count. */
  async function bootstrapCountingReserve() {
    const mock = createMockUpgrade();
    const reserve = vi.fn<UploadWsRouteDeps["quota"]["reserve"]>(() => ({
      ok: true,
      reservation: null,
    }));
    const route = createUploadWsRoute({
      storage,
      upgradeWebSocket: mock.upgrade,
      memory: new WsBufferMemory(DEFAULT_CONFIG.FILE_UPLOAD_WS_MEMORY_LIMIT),
      quota: { reserve },
    });
    await route.request("/", { method: "GET" });
    return { events: mock.getEvents(), reserve };
  }

  const storedBlobs = () => readdirSync(storageCtx.tempDir).filter((name) => name.endsWith(".bin"));

  it("refuses an init frame without a headers object", async () => {
    const { events, reserve } = await bootstrapCountingReserve();
    for (const init of [{ type: "init" }, { type: "init", headers: "authToken=a" }]) {
      const fake = createFakeWs();
      await events.onMessage!(msgEvent(JSON.stringify(init)), fake.ws);
      expect(fake.lastJson()).toEqual({
        type: "error",
        message: "First message must be of type 'init'",
      });
      expect(fake.closed?.code).toBe(1003);
    }
    expect(reserve).not.toHaveBeenCalled();
    expect(storedBlobs()).toEqual([]);
  });

  it("refuses init headers that fail the schema before reserving any quota", async () => {
    const { events, reserve } = await bootstrapCountingReserve();
    const fake = createFakeWs();
    const headers = buildHeaders({ authToken: "not base64url!" });
    await events.onMessage!(msgEvent(JSON.stringify({ type: "init", headers })), fake.ws);
    expect(fake.lastJson()).toEqual({ type: "error", message: "Invalid upload headers" });
    expect(fake.closed?.code).toBe(1008);
    expect(reserve).not.toHaveBeenCalled();
    expect(storedBlobs()).toEqual([]);
  });

  it("refuses init headers that break a server limit before reserving any quota", async () => {
    const { events, reserve } = await bootstrapCountingReserve();
    const fake = createFakeWs();
    await events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders({ expireSec: "999" }) })),
      fake.ws,
    );
    expect(fake.lastJson()).toEqual({
      type: "error",
      message: "Invalid expiry time. Must be one of the allowed options.",
    });
    expect(fake.closed?.code).toBe(1008);
    expect(reserve).not.toHaveBeenCalled();
    expect(storedBlobs()).toEqual([]);
  });

  it("accepts numbers and booleans in the init headers and skips null fields", async () => {
    const { events, reserve } = await bootstrapCountingReserve();
    const fake = createFakeWs();
    // "null" as a string would fail the passwordAlgo enum, so a skipped field is what lets it pass.
    const headers = buildHeaders({
      maxDownloads: 3,
      expireSec: 3600,
      fileCount: 2,
      contentLength: 16,
      hasPassword: false,
      passwordSalt: null,
      passwordAlgo: null,
    });
    await events.onMessage!(msgEvent(JSON.stringify({ type: "init", headers })), fake.ws);
    expect(fake.allJson().some((frame) => frame.type === "ready")).toBe(true);
    expect(reserve).toHaveBeenCalledWith(expect.any(String), 16);

    await events.onMessage!(msgEvent(new Uint8Array(16).buffer), fake.ws);
    await events.onMessage!(msgEvent(JSON.stringify({ type: "finalize" })), fake.ws);

    const done = fake.lastJson() as { type: string; id: string };
    expect(done.type).toBe("done");
    const row = dbCtx.db.select().from(uploads).where(eq(uploads.id, done.id)).get();
    expect(row).toMatchObject({
      size: 16,
      maxDownloads: 3,
      fileCount: 2,
      hasPassword: false,
      passwordSalt: null,
      passwordAlgo: null,
    });
  });

  it("stores the password salt and algorithm of a password-protected upload", async () => {
    const { events } = await bootstrap();
    const fake = createFakeWs();
    const passwordSalt = crypto.getRandomValues(new Uint8Array(16));
    const headers = buildHeaders({
      contentLength: "16",
      hasPassword: "true",
      passwordSalt: Buffer.from(passwordSalt).toString("base64url"),
      passwordAlgo: "argon2id-v2",
    });
    await events.onMessage!(msgEvent(JSON.stringify({ type: "init", headers })), fake.ws);
    await events.onMessage!(msgEvent(new Uint8Array(16).buffer), fake.ws);
    await events.onMessage!(msgEvent(JSON.stringify({ type: "finalize" })), fake.ws);

    const done = fake.lastJson() as { type: string; id: string };
    expect(done.type).toBe("done");
    const row = dbCtx.db.select().from(uploads).where(eq(uploads.id, done.id)).get();
    expect(row?.hasPassword).toBe(true);
    expect(row?.passwordAlgo).toBe("argon2id-v2");
    expect(new Uint8Array(row!.passwordSalt!)).toEqual(passwordSalt);
  });

  // -- Shared buffer budget and init timeout (GHSA-rmc2-p8pp-4vmh) --

  /** A deferred, to gate a storage write so a buffer stays in memory. */
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  /** A route and its handlers over a shared budget of `limit` bytes. */
  async function bootstrapShared(limit: number) {
    const memory = new WsBufferMemory(limit);
    const mock = createMockUpgrade();
    const route = createUploadWsRoute({
      storage,
      upgradeWebSocket: mock.upgrade,
      memory,
      quota: { reserve: () => ({ ok: true, reservation: null }) },
    });
    await route.request("/", { method: "GET", headers: { "X-Forwarded-For": "127.0.0.1" } });
    return { events: mock.getEvents(), memory };
  }

  async function init(events: WSEvents, ws: WSContext, contentLength: number) {
    await events.onOpen?.(new Event("open"), ws);
    await events.onMessage!(
      msgEvent(
        JSON.stringify({ type: "init", headers: buildHeaders({ contentLength: String(contentLength) }) }),
      ),
      ws,
    );
  }

  it("pauses a sender once all WebSocket uploads together fill the shared budget", async () => {
    const { events, memory } = await bootstrapShared(4 * 1024 * 1024);
    const write = deferred();
    vi.spyOn(storage, "appendChunk").mockImplementation(async () => {
      await write.promise;
    });

    const a = createFakeWs();
    await init(events, a.ws, 16 * 1024 * 1024);
    // 5 MB passes the 4 MB flush threshold and the 4 MB shared budget.
    await events.onMessage!(msgEvent(new Uint8Array(5 * 1024 * 1024).buffer), a.ws);
    expect(a.raw.paused).toBe(true);
    expect(memory.full()).toBe(true);

    // A second upload with only a small frame pauses at once, because the budget is full.
    const b = createFakeWs();
    await init(events, b.ws, 16 * 1024 * 1024);
    await events.onMessage!(msgEvent(new Uint8Array(MIN_FRAME_BYTES).buffer), b.ws);
    expect(b.raw.paused).toBe(true);

    // The first upload's write lands, frees the budget and resumes both. The second one wrote
    // its small buffer at once when it paused instead of holding it, so nothing is left.
    write.resolve();
    await vi.waitFor(() => expect(a.raw.paused).toBe(false));
    await vi.waitFor(() => expect(b.raw.paused).toBe(false));
    await vi.waitFor(() => expect(memory.bytes).toBe(0));
  });

  it("gives the budget back when a paused upload's socket closes", async () => {
    const { events, memory } = await bootstrapShared(4 * 1024 * 1024);
    const write = deferred();
    vi.spyOn(storage, "appendChunk").mockImplementation(async () => {
      await write.promise;
    });
    const a = createFakeWs();
    await init(events, a.ws, 16 * 1024 * 1024);
    await events.onMessage!(msgEvent(new Uint8Array(5 * 1024 * 1024).buffer), a.ws);
    expect(memory.full()).toBe(true);

    // Closing waits for the write in flight, so the abort cannot race it.
    const closing = events.onClose!(new CloseEvent("close"), a.ws);
    write.resolve();
    await closing;
    expect(memory.bytes).toBe(0);
  });

  it("does not time out a sender the server is holding back", async () => {
    vi.useFakeTimers();
    try {
      const { events } = await bootstrapShared(4 * 1024 * 1024);
      const write = deferred();
      vi.spyOn(storage, "appendChunk").mockImplementation(async () => {
        await write.promise;
      });
      const a = createFakeWs();
      await init(events, a.ws, 100 * 1024 * 1024);
      await events.onMessage!(msgEvent(new Uint8Array(5 * 1024 * 1024).buffer), a.ws);
      expect(a.raw.paused).toBe(true);

      // Three progress windows pass while the sender waits for room, well past the timeout.
      await vi.advanceTimersByTimeAsync(31 * 60 * 1000);
      expect(a.closed).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes a connection that never sends its init", async () => {
    vi.useFakeTimers();
    try {
      const { events } = await bootstrapShared(4 * 1024 * 1024);
      const ws = createFakeWs();
      await events.onOpen?.(new Event("open"), ws.ws);
      await vi.advanceTimersByTimeAsync(30_001);
      expect(ws.closed?.code).toBe(1008);
      expect(ws.lastJson()).toMatchObject({ type: "error", message: "Init timed out" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends a session that stops inside a frame long before the progress window ends", async () => {
    vi.useFakeTimers();
    try {
      const { events } = await bootstrapShared(4 * 1024 * 1024);
      const a = createFakeWs();
      await init(events, a.ws, 100 * 1024 * 1024);
      // A sender that stops sending in the middle of a frame delivers no message, and ws keeps
      // what arrived of the frame outside the shared budget until the session ends.
      await vi.advanceTimersByTimeAsync(FRAME_STALL_MS + 31_000);
      expect(a.closed?.code).toBe(1008);
      expect(a.lastJson()).toMatchObject({ type: "error", message: "Upload timed out" });
      // Well inside the progress window, which alone would have kept it for ten minutes.
      expect(FRAME_STALL_MS + 31_000).toBeLessThan(PROGRESS_WINDOW_MS / 2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a sender as slow as the progress rule allows", async () => {
    vi.useFakeTimers();
    try {
      const { events } = await bootstrapShared(4 * 1024 * 1024);
      const a = createFakeWs();
      await init(events, a.ws, 100 * 1024 * 1024);
      // One 256 KiB frame shortly before each deadline is 1 MiB in ten minutes.
      for (let i = 0; i < 6; i++) {
        await vi.advanceTimersByTimeAsync(FRAME_STALL_MS - 2_000);
        await events.onMessage!(msgEvent(new Uint8Array(256 * 1024).buffer), a.ws);
      }
      expect(a.closed).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("accepts the 256 KiB frames the web app and the CLI send, and not much more", () => {
    expect(WS_MAX_PAYLOAD).toBeGreaterThanOrEqual(256 * 1024);
    expect(WS_MAX_PAYLOAD).toBeLessThan(512 * 1024);
  });

  it("gives the quota reservation back when the socket closes while init runs", async () => {
    const mock = createMockUpgrade();
    const reservation = { commit: vi.fn(), release: vi.fn() };
    const route = createUploadWsRoute({
      storage,
      upgradeWebSocket: mock.upgrade,
      memory: new WsBufferMemory(DEFAULT_CONFIG.FILE_UPLOAD_WS_MEMORY_LIMIT),
      quota: { reserve: () => ({ ok: true, reservation }) },
    });
    await route.request("/", { method: "GET" });
    const events = mock.getEvents();
    const fake = createFakeWs();

    const init = events.onMessage!(
      msgEvent(JSON.stringify({ type: "init", headers: buildHeaders({ contentLength: "16" }) })),
      fake.ws,
    );
    await events.onClose!(new CloseEvent("close"), fake.ws);
    await init;

    expect(reservation.release).toHaveBeenCalled();
    expect(reservation.commit).not.toHaveBeenCalled();
  });

  // The CORS middleware cannot stop a WebSocket upgrade, so the route checks the Origin itself.
  // Without the check another site could open uploads from its visitors' browsers and spend
  // their quota.
  describe("origin check", () => {
    async function bootstrapWithOrigin(origin: string | null, corsOrigins: string[] = []) {
      vi.mocked(getConfig).mockReturnValue({
        ...DEFAULT_CONFIG,
        UPLOADS_DIR: storageCtx.tempDir,
        CORS_ORIGINS: corsOrigins,
      } as unknown as ReturnType<typeof getConfig>);
      const mock = createMockUpgrade();
      const reserve = vi.fn(() => ({ ok: true as const, reservation: null }));
      const route = createUploadWsRoute({
        storage,
        upgradeWebSocket: mock.upgrade,
        memory: new WsBufferMemory(DEFAULT_CONFIG.FILE_UPLOAD_WS_MEMORY_LIMIT),
        quota: { reserve },
      });
      await route.request("/", {
        method: "GET",
        headers: origin === null ? {} : { Origin: origin },
      });
      return { events: mock.getEvents(), reserve };
    }

    async function openAndInit(events: WSEvents) {
      const fake = createFakeWs();
      await events.onOpen?.(new Event("open"), fake.ws);
      await events.onMessage!(
        msgEvent(JSON.stringify({ type: "init", headers: buildHeaders() })),
        fake.ws,
      );
      return fake;
    }

    it("closes a connection from a foreign origin before it can start an upload", async () => {
      const { events, reserve } = await bootstrapWithOrigin("https://evil.example");
      const fake = await openAndInit(events);

      expect(fake.closed).toEqual({ code: 1008, reason: "Origin not allowed" });
      expect(fake.allJson()).toEqual([{ type: "error", message: "Origin not allowed" }]);
      expect(reserve).not.toHaveBeenCalled();
      expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
    });

    it("accepts the origin of BASE_URL", async () => {
      const { events, reserve } = await bootstrapWithOrigin(DEFAULT_CONFIG.BASE_URL);
      const fake = await openAndInit(events);

      expect(fake.closed).toBeNull();
      expect(fake.allJson()).toContainEqual(expect.objectContaining({ type: "ready" }));
      expect(reserve).toHaveBeenCalledOnce();
    });

    it("accepts an origin listed in CORS_ORIGINS", async () => {
      const { events } = await bootstrapWithOrigin("https://send.example.com", [
        "https://send.example.com",
      ]);
      const fake = await openAndInit(events);

      expect(fake.closed).toBeNull();
      expect(fake.allJson()).toContainEqual(expect.objectContaining({ type: "ready" }));
    });

    it("accepts a client that sends no origin, like the CLI", async () => {
      const { events } = await bootstrapWithOrigin(null);
      const fake = await openAndInit(events);

      expect(fake.closed).toBeNull();
      expect(fake.allJson()).toContainEqual(expect.objectContaining({ type: "ready" }));
    });
  });
});
