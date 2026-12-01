import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as schema from "../src/db/schema.js";
import { FileStorage } from "../src/storage/filesystem.js";
import { hashEncodedToken } from "../src/lib/request-validation.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = join(currentDir, "../src/db/migrations");

/**
 * Create an isolated test database with migrations applied.
 * Each test gets its own temp directory and SQLite instance.
 */
export function createTestDb() {
  const tempDir = mkdtempSync(join(tmpdir(), "skysend-test-"));
  const dbPath = join(tempDir, "test.db");
  const sqlite = new Database(dbPath);

  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });

  return {
    db,
    sqlite,
    tempDir,
    cleanup() {
      sqlite.close();
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

/**
 * Create a FileStorage instance in a temp directory.
 */
export async function createTestStorage() {
  const tempDir = mkdtempSync(join(tmpdir(), "skysend-storage-"));
  const storage = new FileStorage(tempDir);
  await storage.init();

  return {
    storage,
    tempDir,
    cleanup() {
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

/** A valid UUID for testing */
export const TEST_UUID = "550e8400-e29b-41d4-a716-446655440000";

/** Generate a fake base64url token (32 bytes) */
export function fakeBase64urlToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64url");
}

/** Insert a test upload record into the database */
export function insertTestUpload(
  db: ReturnType<typeof drizzle<typeof schema>>,
  overrides: Partial<schema.NewUpload> = {},
) {
  const defaults: schema.NewUpload = {
    id: TEST_UUID,
    ownerToken: fakeBase64urlToken(),
    authToken: fakeBase64urlToken(),
    salt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
    size: 1024,
    fileCount: 1,
    hasPassword: false,
    maxDownloads: 10,
    downloadCount: 0,
    expiresAt: new Date(Date.now() + 86400 * 1000),
    createdAt: new Date(),
    storagePath: `${TEST_UUID}.bin`,
  };

  const values = { ...defaults, ...overrides };
  // The server stores hashes, the test holds the tokens a client would send.
  db.insert(schema.uploads)
    .values({
      ...values,
      ownerToken: hashEncodedToken(values.ownerToken),
      authToken: hashEncodedToken(values.authToken),
      tokensHashed: true,
    })
    .run();
  return values;
}

/** Insert a test note record into the database */
export function insertTestNote(
  db: ReturnType<typeof drizzle<typeof schema>>,
  overrides: Partial<schema.NewNote> = {},
) {
  const defaults: schema.NewNote = {
    id: TEST_UUID,
    ownerToken: fakeBase64urlToken(),
    authToken: fakeBase64urlToken(),
    salt: Buffer.from(crypto.getRandomValues(new Uint8Array(16))),
    encryptedContent: Buffer.from("encrypted-test-content"),
    nonce: Buffer.from(crypto.getRandomValues(new Uint8Array(12))),
    contentType: "blocks",
    hasPassword: false,
    maxViews: 10,
    viewCount: 0,
    expiresAt: new Date(Date.now() + 86400 * 1000),
    createdAt: new Date(),
  };

  const values = { ...defaults, ...overrides };
  // The server stores hashes, the test holds the tokens a client would send.
  db.insert(schema.notes)
    .values({
      ...values,
      ownerToken: hashEncodedToken(values.ownerToken),
      authToken: hashEncodedToken(values.authToken),
      tokensHashed: true,
    })
    .run();
  return values;
}

/**
 * Sends `count` requests whose bodies stop one byte short until every handler waits on its body,
 * then lets all of them finish. That is how a client lines up guesses behind one lockout check
 * when the server gives a body unlimited time. Returns the statuses in the order sent.
 */
export async function heldBackBodies(
  send: (body: ReadableStream<Uint8Array>) => Promise<Response>,
  bodies: string[],
): Promise<number[]> {
  const releases: Array<() => void> = [];
  const pending = bodies.map((text) => {
    const bytes = new TextEncoder().encode(text);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, bytes.length - 1));
        releases.push(() => {
          controller.enqueue(bytes.subarray(bytes.length - 1));
          controller.close();
        });
      },
    });
    return send(stream);
  });
  // Let every handler run up to the point where it waits for the rest of its body.
  await new Promise((resolve) => setTimeout(resolve, 20));
  for (const release of releases) release();
  return (await Promise.all(pending)).map((res) => res.status);
}
