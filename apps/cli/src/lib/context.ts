import { initDatabase, closeDatabase, getDb } from "@skysend/server/db";
import { loadConfig } from "@skysend/server/lib/config";
import { FileStorage } from "@skysend/server/storage/filesystem";
import type { Config } from "@skysend/server/lib/config";

export interface CliContext {
  config: Config;
  db: ReturnType<typeof getDb>;
  /**
   * Null on S3. The CLI does not open the bucket, so it only queues the blobs there and the
   * server deletes them on its next cleanup.
   */
  storage: FileStorage | null;
}

export function createContext(): CliContext {
  const config = loadConfig();
  const db = initDatabase(config.DATA_DIR);
  const storage = config.STORAGE_BACKEND === "s3" ? null : new FileStorage(config.UPLOADS_DIR);
  return { config, db, storage };
}

/** Says so when the files of a deletion are left to the server. */
export function noteFilesLeftToServer(ctx: CliContext): void {
  if (!ctx.storage) {
    console.log("The running server deletes the files from the bucket on its next cleanup.");
  }
}

export function destroyContext(): void {
  closeDatabase();
}
