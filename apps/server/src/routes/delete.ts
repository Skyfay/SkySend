import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { checkpointDatabase, getDb } from "../db/index.js";
import { uploads } from "../db/schema.js";
import { ownerMiddleware } from "../middleware/auth.js";
import type { Upload } from "../db/schema.js";
import type { StorageBackend } from "../storage/types.js";

export function createDeleteRoute(storage: StorageBackend) {
  const route = new Hono<{
    Variables: { upload: Upload };
  }>();

  /**
   * DELETE /api/upload/:id
   * Deletes an upload and its file from disk. Requires owner token.
   */
  route.delete("/:id", ownerMiddleware, async (c) => {
    const upload = c.get("upload");
    const db = getDb();

    // The blob goes first. When its delete fails the row stays, so the owner can try again and
    // the blob is not left without anything that would ever remove it (GHSA-q6pj-x27g-57qg).
    await storage.delete(upload.id);
    db.delete(uploads).where(eq(uploads.id, upload.id)).run();
    checkpointDatabase();

    return c.json({ ok: true });
  });

  return route;
}
