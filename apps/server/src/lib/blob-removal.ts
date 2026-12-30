import { and, eq, lte } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { pendingBlobDeletes } from "../db/schema.js";
import type { StorageBackend } from "../storage/types.js";
import { describeError } from "./log-error.js";

/**
 * How long the cleanup keeps trying to delete a blob. A storage that refuses for longer is gone
 * for good, like a deleted bucket or one the credentials no longer open.
 */
export const BLOB_RETRY_MS = 30 * 24 * 60 * 60 * 1000;

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Notes that these blobs have to go. Call it in the transaction that deletes their rows, so a
 * blob always has either its row or an entry here, also when the server stops in between.
 */
export function queueBlobRemoval(tx: Db | Tx, blobs: { id: string; size: number }[]): void {
  const since = new Date();
  for (const { id, size } of blobs) {
    tx.insert(pendingBlobDeletes).values({ id, size, since }).onConflictDoNothing().run();
  }
}

/**
 * Deletes the queued blobs, all of them or only the given IDs, and never throws for a storage
 * that refuses. A blob that could not be deleted stays queued for the next cleanup. After
 * BLOB_RETRY_MS it is given up, and the log names the file for the operator.
 *
 * Without a storage nothing happens. The admin CLI has none on S3 and leaves the blobs to the
 * server.
 */
export async function removeQueuedBlobs(
  storage: StorageBackend | null,
  ids?: string[],
): Promise<void> {
  if (!storage) return;
  const db = getDb();
  const only = ids && new Set(ids);
  const queued = db
    .select({ id: pendingBlobDeletes.id })
    .from(pendingBlobDeletes)
    .all()
    .filter(({ id }) => !only || only.has(id));

  const results = await Promise.allSettled(queued.map(({ id }) => storage.delete(id)));
  const givenUpBefore = new Date(Date.now() - BLOB_RETRY_MS);
  const errors: unknown[] = [];
  queued.forEach(({ id }, i) => {
    const result = results[i]!;
    if (result.status === "fulfilled") {
      db.delete(pendingBlobDeletes).where(eq(pendingBlobDeletes.id, id)).run();
      return;
    }
    const givenUp = db
      .delete(pendingBlobDeletes)
      .where(and(eq(pendingBlobDeletes.id, id), lte(pendingBlobDeletes.since, givenUpBefore)))
      .run();
    if (givenUp.changes > 0) {
      console.warn(
        `[cleanup] Could not delete ${id}.bin from the storage for 30 days, giving up. Delete it by hand if it is still there.`,
      );
    } else {
      errors.push(result.reason);
    }
  });
  if (errors.length > 0) {
    // Only the kind of the error, since this repeats on every run while the storage is down.
    const { code, name } = errors[0] as { code?: unknown; name?: unknown };
    console.warn(
      `[cleanup] Could not delete ${errors.length} blob(s), trying again on the next run (${String(code ?? name)})`,
    );
  }
}

/**
 * Drops the blob of an upload that finished but got no row. Never throws, since the caller is
 * already answering with the reason.
 */
export async function discardBlob(
  storage: StorageBackend,
  id: string,
  size: number,
): Promise<void> {
  try {
    queueBlobRemoval(getDb(), [{ id, size }]);
    await removeQueuedBlobs(storage, [id]);
  } catch (err) {
    // The database refused. The blob may still go.
    console.error("[cleanup] Could not queue a blob for removal:", describeError(err));
    await storage.delete(id).catch(() => {});
  }
}
