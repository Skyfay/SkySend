import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { join, dirname } from "node:path";
import { chmodSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";
import { hashLegacyTokens } from "./hash-legacy-tokens.js";

let _db: ReturnType<typeof drizzle<typeof schema>> | undefined;
let _sqlite: Database.Database | undefined;

/**
 * Initialize the SQLite database connection with optimal settings.
 * Creates the data directory and database file if they do not exist.
 * Automatically runs pending migrations on startup.
 */
export function initDatabase(dataDir: string): ReturnType<typeof drizzle<typeof schema>> {
  if (_db) return _db;

  const dbDir = join(dataDir, "db");
  mkdirSync(dbDir, { recursive: true, mode: 0o700 });

  const dbPath = join(dbDir, "skysend.db");
  const sqlite = new Database(dbPath);
  // Readable by the server's user only. Releases before 3.4 left the directory and the database
  // readable by every local account, so the modes are tightened on every start. SQLite gives
  // the -wal and -shm files the mode of the database. A mount that refuses chmod keeps its own.
  for (const [path, mode] of [
    [dbDir, 0o700],
    [dbPath, 0o600],
  ] as const) {
    try {
      chmodSync(path, mode);
    } catch {
      // See above.
    }
  }

  // Apply SQLite performance and safety pragmas
  sqlite.pragma("journal_mode = WAL");
  const walMode = sqlite.pragma("journal_mode", { simple: true });
  if (walMode !== "wal") {
    throw new Error(`Failed to enable WAL mode (got: ${walMode})`);
  }
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");
  // A deleted row stays readable in the freed pages of the file otherwise, and a backup or
  // snapshot taken later still held the ciphertext of a burned note and the hashed IPs of the
  // quota. With secure_delete SQLite overwrites what a delete frees.
  sqlite.pragma("secure_delete = ON");

  _sqlite = sqlite;
  _db = drizzle(sqlite, { schema });

  // Run pending migrations automatically
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const migrationsFolder = join(currentDir, "migrations");
  migrate(_db, { migrationsFolder });
  // The tokens the update replaced would stay readable in the log until it wraps around.
  if (hashLegacyTokens(_db) > 0) checkpointDatabase();

  return _db;
}

/**
 * Get the already-initialized database. Throws if initDatabase() has not been called.
 */
export function getDb(): ReturnType<typeof drizzle<typeof schema>> {
  if (!_db) throw new Error("Database not initialized. Call initDatabase() first.");
  return _db;
}

/**
 * Moves the log into the database file and empties it. The log keeps the old versions of the
 * pages a delete changed until it wraps around, so without this a burned note or a deleted share
 * stayed in a copy of the data directory for weeks, despite secure_delete. A reader that holds
 * the log back only delays it until a later call.
 */
export function checkpointDatabase(): void {
  try {
    _sqlite?.pragma("wal_checkpoint(TRUNCATE)");
  } catch {
    // Busy, the next delete tries again.
  }
}

/**
 * Close the database connection gracefully.
 */
export function closeDatabase(): void {
  if (_sqlite) {
    _sqlite.close();
    _sqlite = undefined;
    _db = undefined;
  }
}
