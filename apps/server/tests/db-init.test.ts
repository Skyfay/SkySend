import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { checkpointDatabase, closeDatabase, initDatabase } from "../src/db/index.js";
import { notes, uploads } from "../src/db/schema.js";
import { hashEncodedToken } from "../src/lib/request-validation.js";
import { fakeBase64urlToken } from "./helpers.js";

describe("initDatabase", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "skysend-db-init-"));

  afterEach(() => {
    closeDatabase();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("leaves nothing of a deleted row in the database file", () => {
    const db = initDatabase(dataDir);
    const marker = "deleted-row-marker-".repeat(64);
    db.run(sql`CREATE TABLE leftovers (value TEXT)`);
    db.run(sql`INSERT INTO leftovers (value) VALUES (${marker})`);
    db.run(sql`PRAGMA wal_checkpoint(TRUNCATE)`);
    db.run(sql`DELETE FROM leftovers`);
    db.run(sql`PRAGMA wal_checkpoint(TRUNCATE)`);
    closeDatabase();

    const dbFile = join(dataDir, "db", "skysend.db");
    const files = [dbFile, `${dbFile}-wal`].filter((file) => existsSync(file));
    for (const file of files) {
      expect(readFileSync(file).includes("deleted-row-marker-")).toBe(false);
    }
  });

  it("creates the directory, the database and its log readable by the server's user only", () => {
    const db = initDatabase(dataDir);
    db.run(sql`CREATE TABLE modes (value TEXT)`);
    const dbFile = join(dataDir, "db", "skysend.db");
    expect(statSync(join(dataDir, "db")).mode & 0o777).toBe(0o700);
    expect(statSync(dbFile).mode & 0o777).toBe(0o600);
    expect(statSync(`${dbFile}-wal`).mode & 0o777).toBe(0o600);
  });

  it("replaces the tokens of shares and notes from before 3.4 with their hashes (GHSA-mw3x-r52w-m8fm)", () => {
    const db = initDatabase(dataDir);
    const auth = fakeBase64urlToken();
    const owner = fakeBase64urlToken();
    const expiresAt = new Date(Date.now() + 86400_000);
    db.insert(uploads)
      .values({
        id: "legacy-upload",
        authToken: auth,
        ownerToken: owner,
        salt: Buffer.alloc(32),
        size: 1,
        maxDownloads: 1,
        expiresAt,
        storagePath: "legacy-upload.bin",
      })
      .run();
    db.insert(notes)
      .values({
        id: "legacy-note",
        authToken: auth,
        ownerToken: owner,
        salt: Buffer.alloc(32),
        encryptedContent: Buffer.alloc(16),
        nonce: Buffer.alloc(12),
        contentType: "blocks",
        maxViews: 1,
        expiresAt,
      })
      .run();
    closeDatabase();

    const reopened = initDatabase(dataDir);
    for (const row of [
      reopened.select().from(uploads).where(eq(uploads.id, "legacy-upload")).get(),
      reopened.select().from(notes).where(eq(notes.id, "legacy-note")).get(),
    ]) {
      expect(row).toMatchObject({
        authToken: hashEncodedToken(auth),
        ownerToken: hashEncodedToken(owner),
        tokensHashed: true,
      });
    }
    closeDatabase();

    // A second start leaves the hashes as they are.
    const again = initDatabase(dataDir);
    expect(again.select().from(uploads).get()?.authToken).toBe(hashEncodedToken(auth));
    closeDatabase();

    const dbFile = join(dataDir, "db", "skysend.db");
    for (const file of [dbFile, `${dbFile}-wal`].filter((f) => existsSync(f))) {
      expect(readFileSync(file).includes(auth)).toBe(false);
      expect(readFileSync(file).includes(owner)).toBe(false);
    }
  });

  it("leaves nothing of a deleted row in the log after a checkpoint (GHSA-q6pj-x27g-57qg)", () => {
    const db = initDatabase(dataDir);
    const marker = "burned-note-marker-".repeat(64);
    db.run(sql`CREATE TABLE burned (value TEXT)`);
    db.run(sql`INSERT INTO burned (value) VALUES (${marker})`);
    db.run(sql`DELETE FROM burned`);
    const wal = join(dataDir, "db", "skysend.db-wal");
    expect(readFileSync(wal).includes("burned-note-marker-")).toBe(true);
    checkpointDatabase();
    for (const file of [join(dataDir, "db", "skysend.db"), wal].filter((f) => existsSync(f))) {
      expect(readFileSync(file).includes("burned-note-marker-")).toBe(false);
    }
  });
});
