import { and, eq, lte, notExists, or, sql } from "drizzle-orm";
import { checkpointDatabase, getDb } from "../db/index.js";
import { fileRequests, notes, requestUploads, uploads } from "../db/schema.js";
import { SESSION_MAX_LIFETIME_MS } from "./chunked-upload.js";
import type { StorageBackend } from "../storage/types.js";
import { describeError } from "./log-error.js";
import { forgetExpiredRevocations } from "./session-revocation.js";

/**
 * An upload into a request can still finish as long as its session lives, because the
 * session started before the request closed. The request row stays until then, with a
 * margin for the finalize itself.
 */
export const REQUEST_GRACE_MS = SESSION_MAX_LIFETIME_MS + 5 * 60 * 1000;

/**
 * Deletes a file request with every upload in it, for the inbox and the admin CLI.
 *
 * The IDs are read and the request row deleted in one synchronous step, so an upload that
 * finishes meanwhile either is among the IDs or fails on the foreign key and drops its own
 * blob. The blobs go after that. Returns whether there was such a request.
 */
export async function deleteFileRequest(storage: StorageBackend, id: string): Promise<boolean> {
  const db = getDb();
  const { uploadIds, deleted } = db.transaction((tx) => {
    const rows = tx
      .select({ id: requestUploads.id })
      .from(requestUploads)
      .where(eq(requestUploads.requestId, id))
      .all();
    // The upload rows go with the request through the foreign key.
    const result = tx.delete(fileRequests).where(eq(fileRequests.id, id)).run();
    return { uploadIds: rows.map((row) => row.id), deleted: result.changes > 0 };
  });
  // A blob whose delete fails here is found by the next orphan sweep.
  await Promise.allSettled(uploadIds.map((uploadId) => storage.delete(uploadId)));
  if (deleted) checkpointDatabase();
  return deleted;
}

/**
 * Deletes the blobs of the given IDs and answers the IDs whose blob is gone. A missing blob
 * counts as gone. A row whose blob could not be deleted stays for the next run, since nothing
 * else would ever remove the blob (GHSA-q6pj-x27g-57qg).
 */
async function deleteBlobs(storage: StorageBackend, ids: string[]): Promise<string[]> {
  const results = await Promise.allSettled(ids.map((id) => storage.delete(id)));
  const failed = results.filter((r) => r.status === "rejected").length;
  if (failed > 0) {
    console.warn(`[cleanup] Could not delete ${failed} blob(s), trying again on the next run`);
  }
  return ids.filter((_, i) => results[i]!.status === "fulfilled");
}

/**
 * How long a blob that no row names is kept before the orphan sweep removes it. A running
 * upload writes its blob before its row exists, and no session lives this long.
 */
export const ORPHAN_MIN_AGE_MS = SESSION_MAX_LIFETIME_MS;

/**
 * Removes the blobs that no upload row names: what an upload cut off by a restart or a crash
 * wrote, and what a failed delete left (GHSA-q6pj-x27g-57qg). Returns how many went.
 */
export async function removeOrphanBlobs(storage: StorageBackend): Promise<number> {
  const db = getDb();
  const known = new Set([
    ...db.select({ id: uploads.id }).from(uploads).all().map((row) => row.id),
    ...db.select({ id: requestUploads.id }).from(requestUploads).all().map((row) => row.id),
  ]);
  return storage.removeOrphans((id) => known.has(id), ORPHAN_MIN_AGE_MS);
}

/**
 * Delete expired uploads and uploads that have reached their download limit, the same
 * for notes and for files uploaded into a request, and requests that are over and empty.
 * Returns the number of deleted records.
 */
export async function runCleanup(storage: StorageBackend): Promise<number> {
  const db = getDb();
  const now = new Date();

  // Find all uploads that are either expired or have reached their download limit
  const expiredUploads = db
    .select({ id: uploads.id })
    .from(uploads)
    .where(
      or(
        lte(uploads.expiresAt, now),
        sql`${uploads.downloadCount} >= ${uploads.maxDownloads}`,
      ),
    )
    .all();

  let deleted = 0;

  if (expiredUploads.length > 0) {
    // The blob goes before the row. A crash between the two leaves a row without a blob, which
    // the next run removes since the expiry or limit still matches it.
    const gone = await deleteBlobs(
      storage,
      expiredUploads.map((u) => u.id),
    );
    for (const id of gone) {
      const result = db
        .delete(uploads)
        .where(sql`${uploads.id} = ${id}`)
        .run();
      deleted += result.changes;
    }
  }

  // Clean up expired notes and notes that have reached their view limit
  const expiredNotes = db
    .select({ id: notes.id })
    .from(notes)
    .where(
      or(
        lte(notes.expiresAt, now),
        sql`${notes.maxViews} > 0 AND ${notes.viewCount} >= ${notes.maxViews}`,
      ),
    )
    .all();

  for (const { id } of expiredNotes) {
    const result = db
      .delete(notes)
      .where(sql`${notes.id} = ${id}`)
      .run();
    deleted += result.changes;
  }

  // Files uploaded into a request, blob first like above
  const expiredRequestUploads = db
    .select({ id: requestUploads.id })
    .from(requestUploads)
    .where(
      or(
        lte(requestUploads.expiresAt, now),
        sql`${requestUploads.downloadCount} >= ${requestUploads.maxDownloads}`,
      ),
    )
    .all();

  if (expiredRequestUploads.length > 0) {
    const gone = await deleteBlobs(
      storage,
      expiredRequestUploads.map((u) => u.id),
    );
    for (const id of gone) {
      deleted += db.delete(requestUploads).where(eq(requestUploads.id, id)).run().changes;
    }
  }

  // A request goes once it is over and no upload is left in it. Until then its inbox
  // still lists the uploads that are kept.
  deleted += db
    .delete(fileRequests)
    .where(
      and(
        lte(fileRequests.closesAt, new Date(now.getTime() - REQUEST_GRACE_MS)),
        notExists(
          db
            .select({ id: requestUploads.id })
            .from(requestUploads)
            .where(eq(requestUploads.requestId, fileRequests.id)),
        ),
      ),
    )
    .run().changes;

  // Signed out sessions whose tokens expired anyway. Not counted, they hold nothing of a user.
  forgetExpiredRevocations(now);

  // A deleted row stays readable in the log until it wraps around, which on a quiet instance
  // takes weeks, so a burned note was still in a backup (GHSA-q6pj-x27g-57qg).
  if (deleted > 0) checkpointDatabase();
  return deleted;
}

/** How often the cleanup job looks for orphaned blobs, besides the run at startup. */
export const ORPHAN_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Start the periodic cleanup job.
 * Returns a function to stop the job.
 */
export function startCleanupJob(
  storage: StorageBackend,
  intervalSec: number,
): () => void {
  const intervalMs = intervalSec * 1000;
  let lastOrphanSweep = Date.now();

  const timer = setInterval(async () => {
    try {
      const deleted = await runCleanup(storage);
      if (deleted > 0) {
        console.log(`[cleanup] Removed ${deleted} expired record(s)`);
      }
      // Listing the storage costs a request on S3, so the sweep runs hourly.
      if (Date.now() - lastOrphanSweep >= ORPHAN_SWEEP_INTERVAL_MS) {
        lastOrphanSweep = Date.now();
        const orphans = await removeOrphanBlobs(storage);
        if (orphans > 0) console.log(`[cleanup] Removed ${orphans} orphaned blob(s)`);
      }
    } catch (err) {
      console.error("[cleanup] Error during cleanup:", describeError(err));
    }
  }, intervalMs);

  timer.unref();

  return () => clearInterval(timer);
}
