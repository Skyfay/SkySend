import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { utimesSync } from "node:fs";
import { eq } from "drizzle-orm";
import { createTestDb, createTestStorage, insertTestUpload, insertTestNote, TEST_UUID } from "./helpers.js";
import { uploads, notes, pendingBlobDeletes } from "../src/db/schema.js";

// We need to mock getDb since cleanup.ts imports it directly
vi.mock("../src/db/index.js", () => ({
  getDb: vi.fn(),
  checkpointDatabase: vi.fn(),
}));

import { getDb } from "../src/db/index.js";
import {
  deleteUpload,
  ORPHAN_MIN_AGE_MS,
  removeOrphanBlobs,
  runCleanup,
  startCleanupJob,
} from "../src/lib/cleanup.js";
import { BLOB_RETRY_MS } from "../src/lib/blob-removal.js";

describe("cleanup", () => {
  let dbCtx: ReturnType<typeof createTestDb>;
  let storageCtx: Awaited<ReturnType<typeof createTestStorage>>;

  beforeEach(async () => {
    dbCtx = createTestDb();
    storageCtx = await createTestStorage();
    vi.mocked(getDb).mockReturnValue(dbCtx.db);
  });

  afterEach(() => {
    dbCtx.cleanup();
    storageCtx.cleanup();
    vi.restoreAllMocks();
  });

  function createStream(data: Uint8Array): ReadableStream<Uint8Array> {
    return new ReadableStream({
      start(controller) {
        controller.enqueue(data);
        controller.close();
      },
    });
  }

  /** The blobs the storage has not deleted yet. */
  const queued = () => dbCtx.db.select().from(pendingBlobDeletes).all();

  it("should delete expired uploads", async () => {
    const id = TEST_UUID;
    insertTestUpload(dbCtx.db, {
      id,
      expiresAt: new Date(Date.now() - 1000), // expired 1 second ago
    });
    await storageCtx.storage.save(id, createStream(new Uint8Array([1, 2, 3])));

    const deleted = await runCleanup(storageCtx.storage);
    expect(deleted).toBe(1);

    // DB record should be gone
    const result = await dbCtx.db.query.uploads.findFirst({
      where: eq(uploads.id, id),
    });
    expect(result).toBeUndefined();

    // File should be gone
    expect(await storageCtx.storage.exists(id)).toBe(false);
  });

  it("drops the row at once and retries a blob that could not be deleted (GHSA-q6pj-x27g-57qg)", async () => {
    insertTestUpload(dbCtx.db, { id: TEST_UUID, expiresAt: new Date(Date.now() - 1000) });
    await storageCtx.storage.save(TEST_UUID, createStream(new Uint8Array([1])));
    const remove = vi
      .spyOn(storageCtx.storage, "delete")
      .mockRejectedValueOnce(new Error("EACCES"));
    vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await runCleanup(storageCtx.storage)).toBe(1);
    expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
    expect(queued()).toMatchObject([{ id: TEST_UUID, size: 1024 }]);

    await runCleanup(storageCtx.storage);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(await storageCtx.storage.exists(TEST_UUID)).toBe(false);
    expect(queued()).toHaveLength(0);
  });

  it("forgets a queued blob that is already gone from the storage", async () => {
    insertTestUpload(dbCtx.db, { id: TEST_UUID });
    await deleteUpload(null, TEST_UUID);
    expect(queued()).toHaveLength(1);
    // Nothing was ever saved under this ID.
    await runCleanup(storageCtx.storage);
    expect(queued()).toHaveLength(0);
  });

  it("gives a blob up after 30 days of failed deletes and names it in the log", async () => {
    insertTestUpload(dbCtx.db, { id: TEST_UUID });
    vi.spyOn(storageCtx.storage, "delete").mockRejectedValue(new Error("NoSuchBucket"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await deleteUpload(storageCtx.storage, TEST_UUID);
    const age = (ms: number) =>
      dbCtx.db
        .update(pendingBlobDeletes)
        .set({ since: new Date(Date.now() - ms) })
        .run();

    age(BLOB_RETRY_MS - 60_000);
    await runCleanup(storageCtx.storage);
    expect(queued()).toHaveLength(1);

    age(BLOB_RETRY_MS + 1000);
    warn.mockClear();
    await runCleanup(storageCtx.storage);
    expect(queued()).toHaveLength(0);
    // The one place that still names the file, so the operator can delete it.
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(`${TEST_UUID}.bin`));
  });

  it("still deletes a blob on the first try after 30 days", async () => {
    insertTestUpload(dbCtx.db, { id: TEST_UUID });
    await storageCtx.storage.save(TEST_UUID, createStream(new Uint8Array([1])));
    await deleteUpload(null, TEST_UUID);
    dbCtx.db
      .update(pendingBlobDeletes)
      .set({ since: new Date(Date.now() - 2 * BLOB_RETRY_MS) })
      .run();
    await runCleanup(storageCtx.storage);
    expect(await storageCtx.storage.exists(TEST_UUID)).toBe(false);
    expect(queued()).toHaveLength(0);
  });

  it("leaves the blobs queued without a storage, like the admin CLI on S3", async () => {
    insertTestUpload(dbCtx.db, { id: TEST_UUID, expiresAt: new Date(Date.now() - 1000) });
    await storageCtx.storage.save(TEST_UUID, createStream(new Uint8Array([1])));
    expect(await runCleanup(null)).toBe(1);
    expect(dbCtx.db.select().from(uploads).all()).toHaveLength(0);
    expect(queued()).toHaveLength(1);
    // The server's next run.
    await runCleanup(storageCtx.storage);
    expect(await storageCtx.storage.exists(TEST_UUID)).toBe(false);
    expect(queued()).toHaveLength(0);
  });

  it("removes old blobs that no row names, and nothing else (GHSA-q6pj-x27g-57qg)", async () => {
    const orphan = "650e8400-e29b-41d4-a716-446655440000";
    const fresh = "750e8400-e29b-41d4-a716-446655440000";
    insertTestUpload(dbCtx.db, { id: TEST_UUID });
    for (const id of [TEST_UUID, orphan, fresh]) {
      await storageCtx.storage.save(id, createStream(new Uint8Array([1])));
    }
    const old = (Date.now() - ORPHAN_MIN_AGE_MS - 60_000) / 1000;
    for (const id of [TEST_UUID, orphan]) {
      utimesSync(storageCtx.storage.getPath(id), old, old);
    }

    expect(await removeOrphanBlobs(storageCtx.storage)).toBe(1);
    expect(await storageCtx.storage.exists(orphan)).toBe(false);
    // The row names it, or a running upload may still write to it.
    expect(await storageCtx.storage.exists(TEST_UUID)).toBe(true);
    expect(await storageCtx.storage.exists(fresh)).toBe(true);
  });

  it("should delete uploads that reached download limit", async () => {
    const id = TEST_UUID;
    insertTestUpload(dbCtx.db, {
      id,
      maxDownloads: 5,
      downloadCount: 5,
      expiresAt: new Date(Date.now() + 86400 * 1000), // not expired
    });
    await storageCtx.storage.save(id, createStream(new Uint8Array([1])));

    const deleted = await runCleanup(storageCtx.storage);
    expect(deleted).toBe(1);
  });

  it("should not delete active uploads", async () => {
    const id = TEST_UUID;
    insertTestUpload(dbCtx.db, {
      id,
      maxDownloads: 10,
      downloadCount: 3,
      expiresAt: new Date(Date.now() + 86400 * 1000),
    });
    await storageCtx.storage.save(id, createStream(new Uint8Array([1])));

    const deleted = await runCleanup(storageCtx.storage);
    expect(deleted).toBe(0);

    // Record should still exist
    const result = await dbCtx.db.query.uploads.findFirst({
      where: eq(uploads.id, id),
    });
    expect(result).toBeDefined();
    expect(await storageCtx.storage.exists(id)).toBe(true);
  });

  it("should return 0 when nothing to clean", async () => {
    const deleted = await runCleanup(storageCtx.storage);
    expect(deleted).toBe(0);
  });

  it("should handle missing files gracefully", async () => {
    insertTestUpload(dbCtx.db, {
      id: TEST_UUID,
      expiresAt: new Date(Date.now() - 1000),
    });
    // Don't create the file on disk

    const deleted = await runCleanup(storageCtx.storage);
    expect(deleted).toBe(1);

    // DB record should still be cleaned
    const result = await dbCtx.db.query.uploads.findFirst({
      where: eq(uploads.id, TEST_UUID),
    });
    expect(result).toBeUndefined();
  });

  it("should clean multiple expired uploads", async () => {
    const ids = [
      "550e8400-e29b-41d4-a716-446655440001",
      "550e8400-e29b-41d4-a716-446655440002",
      "550e8400-e29b-41d4-a716-446655440003",
    ];

    for (const id of ids) {
      insertTestUpload(dbCtx.db, {
        id,
        storagePath: `${id}.bin`,
        expiresAt: new Date(Date.now() - 1000),
      });
      await storageCtx.storage.save(id, createStream(new Uint8Array([1])));
    }

    // Also add one active upload
    const activeId = "550e8400-e29b-41d4-a716-446655440004";
    insertTestUpload(dbCtx.db, {
      id: activeId,
      storagePath: `${activeId}.bin`,
      expiresAt: new Date(Date.now() + 86400 * 1000),
    });

    const deleted = await runCleanup(storageCtx.storage);
    expect(deleted).toBe(3);

    // Active upload should remain
    const active = await dbCtx.db.query.uploads.findFirst({
      where: eq(uploads.id, activeId),
    });
    expect(active).toBeDefined();
  });

  // ── Note Cleanup ──────────────────────────────────────

  it("should delete expired notes", async () => {
    const noteId = "550e8400-e29b-41d4-a716-446655440010";
    insertTestNote(dbCtx.db, {
      id: noteId,
      expiresAt: new Date(Date.now() - 1000),
    });

    const deleted = await runCleanup(storageCtx.storage);
    expect(deleted).toBe(1);

    const result = await dbCtx.db.query.notes.findFirst({
      where: eq(notes.id, noteId),
    });
    expect(result).toBeUndefined();
  });

  it("should delete notes that reached view limit", async () => {
    const noteId = "550e8400-e29b-41d4-a716-446655440011";
    insertTestNote(dbCtx.db, {
      id: noteId,
      maxViews: 3,
      viewCount: 3,
      expiresAt: new Date(Date.now() + 86400 * 1000),
    });

    const deleted = await runCleanup(storageCtx.storage);
    expect(deleted).toBe(1);
  });

  it("should not delete active notes", async () => {
    const noteId = "550e8400-e29b-41d4-a716-446655440012";
    insertTestNote(dbCtx.db, {
      id: noteId,
      maxViews: 10,
      viewCount: 2,
      expiresAt: new Date(Date.now() + 86400 * 1000),
    });

    const deleted = await runCleanup(storageCtx.storage);
    expect(deleted).toBe(0);

    const result = await dbCtx.db.query.notes.findFirst({
      where: eq(notes.id, noteId),
    });
    expect(result).toBeDefined();
  });

  it("should not delete unlimited-view notes (maxViews=0)", async () => {
    const noteId = "550e8400-e29b-41d4-a716-446655440014";
    insertTestNote(dbCtx.db, {
      id: noteId,
      maxViews: 0,
      viewCount: 50,
      expiresAt: new Date(Date.now() + 86400 * 1000),
    });

    const deleted = await runCleanup(storageCtx.storage);
    expect(deleted).toBe(0);

    const result = await dbCtx.db.query.notes.findFirst({
      where: eq(notes.id, noteId),
    });
    expect(result).toBeDefined();
  });

  it("should clean both expired uploads and notes together", async () => {
    // Expired upload
    insertTestUpload(dbCtx.db, {
      id: TEST_UUID,
      expiresAt: new Date(Date.now() - 1000),
    });
    await storageCtx.storage.save(TEST_UUID, createStream(new Uint8Array([1])));

    // Expired note
    const noteId = "550e8400-e29b-41d4-a716-446655440013";
    insertTestNote(dbCtx.db, {
      id: noteId,
      expiresAt: new Date(Date.now() - 1000),
    });

    const deleted = await runCleanup(storageCtx.storage);
    expect(deleted).toBe(2);
  });
});

// ── startCleanupJob ───────────────────────────────────────────────────────────

describe("startCleanupJob", () => {
  let dbCtx: ReturnType<typeof createTestDb>;
  let storageCtx: Awaited<ReturnType<typeof createTestStorage>>;

  beforeEach(async () => {
    vi.useFakeTimers();
    dbCtx = createTestDb();
    storageCtx = await createTestStorage();
    vi.mocked(getDb).mockReturnValue(dbCtx.db);
  });

  afterEach(() => {
    vi.useRealTimers();
    dbCtx.cleanup();
    storageCtx.cleanup();
    vi.restoreAllMocks();
  });

  it("should run cleanup on each interval tick", async () => {
    // Mock storage.delete to avoid real I/O that outlives the fake timer advance
    const deleteSpy = vi.spyOn(storageCtx.storage, "delete").mockResolvedValue(undefined);

    insertTestUpload(dbCtx.db, {
      id: TEST_UUID,
      expiresAt: new Date(Date.now() - 1000),
    });

    const stop = startCleanupJob(storageCtx.storage, 60);
    await vi.advanceTimersByTimeAsync(60_000);
    stop();

    expect(deleteSpy).toHaveBeenCalledWith(TEST_UUID);
  });

  it("should return a stop function that cancels the interval", async () => {
    const deleteSpy = vi.spyOn(storageCtx.storage, "delete").mockResolvedValue(undefined);

    insertTestUpload(dbCtx.db, {
      id: TEST_UUID,
      expiresAt: new Date(Date.now() - 1000),
    });

    const stop = startCleanupJob(storageCtx.storage, 60);
    stop(); // Cancel BEFORE advancing time

    await vi.advanceTimersByTimeAsync(120_000);

    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("should log when records are deleted", async () => {
    vi.spyOn(storageCtx.storage, "delete").mockResolvedValue(undefined);
    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    insertTestUpload(dbCtx.db, {
      id: TEST_UUID,
      expiresAt: new Date(Date.now() - 1000),
    });

    const stop = startCleanupJob(storageCtx.storage, 60);
    await vi.advanceTimersByTimeAsync(60_000);
    stop();

    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining("Removed 1 expired record(s)"),
    );
  });

  it("should not log when nothing is deleted", async () => {
    vi.spyOn(storageCtx.storage, "delete").mockResolvedValue(undefined);
    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const stop = startCleanupJob(storageCtx.storage, 60);
    await vi.advanceTimersByTimeAsync(60_000);
    stop();

    expect(consoleSpy).not.toHaveBeenCalled();
  });

  it("should catch errors and log them, then continue on next tick", async () => {
    vi.spyOn(storageCtx.storage, "delete").mockResolvedValue(undefined);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // First tick throws, second tick should still run without crashing
    vi.mocked(getDb)
      .mockImplementationOnce(() => { throw new Error("DB unavailable"); })
      .mockReturnValue(dbCtx.db);

    const stop = startCleanupJob(storageCtx.storage, 60);
    await vi.advanceTimersByTimeAsync(60_000); // First tick - throws
    await vi.advanceTimersByTimeAsync(60_000); // Second tick - recovers
    stop();

    // The error is logged as a description, never as the object with its fields.
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("[cleanup] Error"),
      expect.stringContaining("Error: DB unavailable"),
    );
  });
});
