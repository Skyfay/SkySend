import { eq, lte } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { revokedSessions } from "../db/schema.js";

/**
 * Signs a session out for good, also a copy of it that a CLI or anyone else holds
 * (GHSA-8m5x-35mm-7jmw). `expiresAt` is when the token expires, after which the row goes.
 */
export function revokeSession(id: string, expiresAt: Date): void {
  getDb()
    .insert(revokedSessions)
    .values({ id, expiresAt })
    .onConflictDoNothing()
    .run();
}

/** Whether a session was signed out. */
export function isSessionRevoked(id: string): boolean {
  return (
    getDb().select({ id: revokedSessions.id }).from(revokedSessions).where(eq(revokedSessions.id, id)).get() !==
    undefined
  );
}

/** Forgets the signed out sessions whose tokens expired anyway. Returns how many went. */
export function forgetExpiredRevocations(now: Date): number {
  return getDb().delete(revokedSessions).where(lte(revokedSessions.expiresAt, now)).run().changes;
}
