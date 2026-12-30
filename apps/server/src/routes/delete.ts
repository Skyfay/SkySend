import { Hono } from "hono";
import { deleteUpload } from "../lib/cleanup.js";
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
    await deleteUpload(storage, upload.id);
    return c.json({ ok: true });
  });

  return route;
}
