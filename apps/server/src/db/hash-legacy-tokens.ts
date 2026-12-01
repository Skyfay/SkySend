import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { fromBase64url } from "@skysend/crypto";
import { hashToken } from "../lib/request-validation.js";
import * as schema from "./schema.js";

/** The hash of a token stored before 3.4. One that never was base64url can match nothing anyway. */
function hashStored(token: string): string {
  try {
    return hashToken(fromBase64url(token));
  } catch {
    return hashToken(new TextEncoder().encode(token));
  }
}

/**
 * Replaces the tokens of shares and notes created before 3.4 with their hashes, in one
 * transaction. Up to 3.3 the rows held the tokens themselves, so a copy of the database could
 * download, burn and delete every live share and note (GHSA-mw3x-r52w-m8fm).
 */
export function hashLegacyTokens(db: BetterSQLite3Database<typeof schema>): number {
  return db.transaction((tx) => {
    let changed = 0;
    for (const table of [schema.uploads, schema.notes]) {
      const rows = tx
        .select({ id: table.id, ownerToken: table.ownerToken, authToken: table.authToken })
        .from(table)
        .where(eq(table.tokensHashed, false))
        .all();
      for (const row of rows) {
        tx.update(table)
          .set({
            ownerToken: hashStored(row.ownerToken),
            authToken: hashStored(row.authToken),
            tokensHashed: true,
          })
          .where(eq(table.id, row.id))
          .run();
        changed++;
      }
    }
    return changed;
  });
}
