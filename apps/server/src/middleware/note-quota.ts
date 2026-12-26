import { createHmac, randomBytes } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import type { Config } from "../lib/config.js";
import { getDb } from "../db/index.js";
import { notes } from "../db/schema.js";
import type { QuotaStatus } from "./quota.js";
import { getClientIp } from "./rate-limit.js";

/**
 * The answer to a note that NOTE_STORAGE_MAX_SIZE has no room for. Like STORAGE_FULL_MESSAGE it
 * names neither the used nor the free space. The web app recognises the text.
 */
export const NOTE_STORAGE_FULL_MESSAGE =
  "This instance does not have enough free storage for this note right now. Try again later.";

/** What a note takes in the database beside its content: tokens, salts, dates and the index. */
const NOTE_ROW_BYTES = 1024;

/**
 * The least a note counts against the quota. Every client pads a note to at least this size, so
 * it only keeps a script from storing any number of tiny notes for next to nothing.
 */
const NOTE_MIN_BYTES = 1024;

/** The room above NOTE_MAX_SIZE the note route accepts for the tag and the padding. */
export const NOTE_OVERHEAD_BYTES = 256;

const DAY_MS = 24 * 60 * 60 * 1000;
const STORED_BYTES_TTL_MS = 2000;

export type NoteQuotaDecision =
  | {
      ok: true;
      /** Counts the note. Call it once the note is stored. */
      commit(): void;
    }
  | { ok: false; status: 413 | 429 | 507; reason: string };

export type NoteQuota = ReturnType<typeof createNoteQuota>;

/**
 * The limits of notes: NOTE_UPLOAD_QUOTA_BYTES per sender and NOTE_STORAGE_MAX_SIZE for all
 * notes together. Both count apart from the ones of files in quota.ts.
 *
 * A note arrives in one request and is stored without an await after check(), so unlike an
 * upload it needs no reservation. The usage of a sender is kept in memory under an HMAC of the
 * IP, whose key rotates daily and never touches the disk. A restart starts every quota afresh.
 */
export function createNoteQuota(config: Config) {
  const db = getDb();
  const quotaOn = config.NOTE_UPLOAD_QUOTA_BYTES > 0;
  const limitOn = config.NOTE_STORAGE_MAX_SIZE > 0;
  const windowMs = config.NOTE_UPLOAD_QUOTA_WINDOW * 1000;

  let hmacKey = randomBytes(32);
  const usage = new Map<string, { bytes: number; resetAt: number }>();

  if (quotaOn) {
    setInterval(() => {
      hmacKey = randomBytes(32);
      usage.clear();
    }, DAY_MS).unref();
    setInterval(
      () => {
        const now = Date.now();
        for (const [key, entry] of usage) if (entry.resetAt <= now) usage.delete(key);
      },
      Math.min(windowMs, DAY_MS),
    ).unref();
  }

  function senderOf(ip: string) {
    const key = createHmac("sha256", hmacKey).update(ip).digest("hex");
    const now = Date.now();
    const entry = usage.get(key);
    return entry && entry.resetAt > now
      ? { key, ...entry }
      : { key, bytes: 0, resetAt: now + windowMs };
  }

  /**
   * What all stored notes take, read from the table at most once per STORED_BYTES_TTL_MS. Every
   * new note passes through this process and is added in between, so the value is never too low.
   * Only notes removed in the last seconds show late.
   */
  let stored = { bytes: 0, readAt: -Infinity };
  function storedBytes(): number {
    const now = Date.now();
    if (now - stored.readAt >= STORED_BYTES_TTL_MS) {
      // Raw SQL, since the query builder has no sum over an expression.
      const row = db
        .select({
          bytes: sql<number>`coalesce(sum(length(${notes.encryptedContent}) + ${NOTE_ROW_BYTES}), 0)`,
        })
        .from(notes)
        .get();
      stored = { bytes: Number(row?.bytes ?? 0), readAt: now };
    }
    return stored.bytes;
  }

  /**
   * Whether a note with `contentBytes` of ciphertext may be stored. The quota of the sender comes
   * first, so a sender over it learns nothing about the space of the instance.
   */
  function check(ip: string, contentBytes: number): NoteQuotaDecision {
    const counted = Math.max(contentBytes, NOTE_MIN_BYTES);
    const sender = quotaOn ? senderOf(ip) : null;
    if (sender) {
      if (sender.bytes >= config.NOTE_UPLOAD_QUOTA_BYTES) {
        return { ok: false, status: 429, reason: "Note quota exceeded. Try again later." };
      }
      if (sender.bytes + counted > config.NOTE_UPLOAD_QUOTA_BYTES) {
        return { ok: false, status: 413, reason: "Note size exceeds remaining quota." };
      }
    }
    const space = contentBytes + NOTE_ROW_BYTES;
    if (limitOn && storedBytes() + space > config.NOTE_STORAGE_MAX_SIZE) {
      return { ok: false, status: 507, reason: NOTE_STORAGE_FULL_MESSAGE };
    }
    return {
      ok: true,
      commit() {
        stored.bytes += space;
        if (sender) {
          usage.set(sender.key, { bytes: sender.bytes + counted, resetAt: sender.resetAt });
        }
      },
    };
  }

  /**
   * Whether a note of NOTE_MAX_SIZE may be refused by the storage limit. One bit on purpose, like
   * storageLow() in quota.ts.
   */
  function storageLow(): boolean {
    if (!limitOn) return false;
    const largest = config.NOTE_MAX_SIZE + NOTE_OVERHEAD_BYTES + NOTE_ROW_BYTES;
    return config.NOTE_STORAGE_MAX_SIZE - storedBytes() < largest;
  }

  function getStatus(c: Context): QuotaStatus {
    if (!quotaOn) {
      return { enabled: false, limit: 0, used: 0, remaining: 0, resetsAt: null, window: 0 };
    }
    const sender = senderOf(getClientIp(c, config.TRUST_PROXY));
    return {
      enabled: true,
      limit: config.NOTE_UPLOAD_QUOTA_BYTES,
      used: sender.bytes,
      remaining: Math.max(0, config.NOTE_UPLOAD_QUOTA_BYTES - sender.bytes),
      resetsAt: new Date(sender.resetAt).toISOString(),
      window: config.NOTE_UPLOAD_QUOTA_WINDOW,
    };
  }

  return { check, storageLow, getStatus };
}
