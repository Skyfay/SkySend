import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { checkpointDatabase, getDb } from "../db/index.js";
import { notes, type Note } from "../db/schema.js";
import { getConfig } from "../lib/config.js";
import {
  fromBase64url,
  toBase64url,
  SALT_LENGTH,
  PASSWORD_SALT_LENGTH,
  TOKEN_LENGTH,
} from "@skysend/crypto";
import { getClientIp } from "../middleware/rate-limit.js";
import { NOTE_OVERHEAD_BYTES, type NoteQuota } from "../middleware/note-quota.js";
import { requireJson } from "../middleware/require-json.js";
import { lockedResponse, type PasswordLockout } from "../lib/password-lockout.js";
import { hashEncodedToken, storedTokenMatches } from "../lib/request-validation.js";

export function createNoteRoute(lockout: PasswordLockout, quota: NoteQuota) {
const noteRoute = new Hono();

// ── Validation Schemas ─────────────────────────────────

/**
 * The content type the server stores and returns for a note. It is only a label for the
 * client: the server never reads the encrypted content. Since v3 every new note is "blocks",
 * and which blocks it holds stays inside the ciphertext.
 */
const NOTE_CONTENT_TYPES = [
  "blocks",
  // LEGACY(notes-v1): the content types from before v3. Still accepted so CLI clients from
  // before v3 can create notes. Remove once they are no longer supported, see the removal
  // checklist in the developer docs. Reading stored legacy notes does not depend on this list.
  "text",
  "password",
  "code",
  "markdown",
  "sshkey",
] as const;

const createNoteSchema = z.object({
  encryptedContent: z.string().min(1),
  nonce: z.string().min(1),
  salt: z.string().min(1),
  ownerToken: z.string().min(1),
  authToken: z.string().min(1),
  contentType: z.enum(NOTE_CONTENT_TYPES),
  maxViews: z.number().int().nonnegative(),
  expireSec: z.number().int().positive(),
  hasPassword: z.boolean().default(false),
  passwordSalt: z.string().optional(),
  // Stored as sent and not counted by the limits of notes, so it has to stay a short label.
  passwordAlgo: z.string().max(32).optional(),
});

const viewNoteSchema = z.object({
  authToken: z.string().min(1),
});

// ── Helpers ────────────────────────────────────────────

function isNoteAvailable(note: Note): { available: boolean; error?: string } {
  if (new Date() >= note.expiresAt) {
    return { available: false, error: "Note has expired" };
  }
  if (note.maxViews > 0 && note.viewCount >= note.maxViews) {
    return { available: false, error: "View limit reached" };
  }
  return { available: true };
}

// ── POST /api/note ─────────────────────────────────────

noteRoute.post(
  "/",
  requireJson,
  bodyLimit({
    maxSize: 2 * 1024 * 1024, // 2 MB hard limit on body (encrypted content + overhead)
    onError: (c) => c.json({ error: "Request body too large" }, 413),
  }),
  async (c) => {
    const config = getConfig();

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = createNoteSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten().fieldErrors }, 400);
    }

    const data = parsed.data;

    // Validate encrypted content size
    let contentBytes: Buffer;
    try {
      contentBytes = Buffer.from(data.encryptedContent, "base64");
    } catch {
      /* v8 ignore next */
      return c.json({ error: "Invalid encryptedContent encoding" }, 400);
    }

    if (contentBytes.length > config.NOTE_MAX_SIZE + NOTE_OVERHEAD_BYTES) {
      // Allow some overhead for GCM tag + padding
      return c.json({ error: `Note content exceeds maximum size` }, 413);
    }

    // Validate salt
    let saltBytes: Uint8Array;
    try {
      saltBytes = fromBase64url(data.salt);
      if (saltBytes.length !== SALT_LENGTH && saltBytes.length !== 16) {
        return c.json({ error: `Salt must be 16 or 32 bytes` }, 400);
      }
    } catch {
      return c.json({ error: "Invalid salt encoding" }, 400);
    }

    // Every client sends tokens of 32 bytes. A shorter one stored here would let a guess of a
    // few characters open the note.
    for (const [name, value] of [
      ["authToken", data.authToken],
      ["ownerToken", data.ownerToken],
    ] as const) {
      let tokenBytes: Uint8Array;
      try {
        tokenBytes = fromBase64url(value);
      } catch {
        return c.json({ error: `Invalid ${name} encoding` }, 400);
      }
      if (tokenBytes.length !== TOKEN_LENGTH) {
        return c.json({ error: `${name} must be exactly ${TOKEN_LENGTH} bytes` }, 400);
      }
    }

    // Validate nonce
    let nonceBytes: Buffer;
    try {
      nonceBytes = Buffer.from(data.nonce, "base64");
      if (nonceBytes.length !== 12) {
        return c.json({ error: "Nonce must be exactly 12 bytes" }, 400);
      }
    } catch {
      /* v8 ignore next */
      return c.json({ error: "Invalid nonce encoding" }, 400);
    }

    // Validate expiry and view options
    if (!config.NOTE_EXPIRE_OPTIONS_SEC.includes(data.expireSec)) {
      return c.json({ error: "Invalid expiry time. Must be one of the allowed options." }, 400);
    }

    if (!config.NOTE_VIEW_OPTIONS.includes(data.maxViews)) {
      return c.json({ error: "Invalid view limit. Must be one of the allowed options." }, 400);
    }

    // Validate password fields
    if (data.hasPassword) {
      if (!data.passwordSalt || !data.passwordAlgo) {
        return c.json({ error: "Password-protected notes require passwordSalt and passwordAlgo" }, 400);
      }
      try {
        const pwSaltBytes = fromBase64url(data.passwordSalt);
        if (pwSaltBytes.length !== PASSWORD_SALT_LENGTH) {
          return c.json({ error: `Password salt must be exactly ${PASSWORD_SALT_LENGTH} bytes` }, 400);
        }
      } catch {
        return c.json({ error: "Invalid password salt encoding" }, 400);
      }
    }

    if (config.FORCE_NOTE_PASSWORD && !data.hasPassword) {
      return c.json({ error: "Password is required by server policy" }, 400);
    }

    // No await from here to the insert, so no other note passes the check in between.
    const decision = quota.check(getClientIp(c, config.TRUST_PROXY), contentBytes.length);
    if (!decision.ok) return c.json({ error: decision.reason }, decision.status);

    const id = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + data.expireSec * 1000);

    const db = getDb();
    db.insert(notes)
      .values({
        id,
        ownerToken: hashEncodedToken(data.ownerToken),
        authToken: hashEncodedToken(data.authToken),
        tokensHashed: true,
        salt: saltBytes as Buffer,
        encryptedContent: contentBytes,
        nonce: nonceBytes,
        contentType: data.contentType,
        hasPassword: data.hasPassword,
        passwordSalt: data.hasPassword && data.passwordSalt
          ? Buffer.from(fromBase64url(data.passwordSalt))
          : null,
        passwordAlgo: data.hasPassword ? data.passwordAlgo : null,
        maxViews: data.maxViews,
        expiresAt,
      })
      .run();
    decision.commit();

    return c.json({ id, expiresAt: expiresAt.toISOString() }, 201);
  },
);

// ── GET /api/note/:id ──────────────────────────────────

noteRoute.get("/:id", async (c) => {
  const id = c.req.param("id");

  const db = getDb();
  const note = await db.query.notes.findFirst({
    where: eq(notes.id, id),
  });

  if (!note) {
    return c.json({ error: "Note not found" }, 404);
  }

  const { available, error } = isNoteAvailable(note);
  if (!available) {
    return c.json({ error }, 410);
  }

  return c.json({
    id: note.id,
    contentType: note.contentType,
    hasPassword: note.hasPassword,
    passwordAlgo: note.hasPassword ? note.passwordAlgo : undefined,
    passwordSalt: note.hasPassword && note.passwordSalt
      ? toBase64url(new Uint8Array(note.passwordSalt))
      : undefined,
    salt: toBase64url(new Uint8Array(note.salt)),
    maxViews: note.maxViews,
    viewCount: note.viewCount,
    expiresAt: note.expiresAt.toISOString(),
    createdAt: note.createdAt.toISOString(),
  });
});

// ── POST /api/note/:id/view ────────────────────────────

noteRoute.post(
  "/:id/view",
  requireJson,
  bodyLimit({
    maxSize: 16 * 1024,
    onError: (c) => c.json({ error: "Request body too large" }, 413),
  }),
  async (c) => {
    const id = c.req.param("id");
    const config = getConfig();
    const ip = getClientIp(c, config.TRUST_PROXY);
    const resourceKey = `note:${id}`;

    const locked = lockedResponse(c, lockout, resourceKey, ip);
    if (locked) return locked;

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = viewNoteSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Missing authToken in body" }, 400);
    }

    const db = getDb();
    const note = await db.query.notes.findFirst({
      where: eq(notes.id, id),
    });

    if (!note) {
      return c.json({ error: "Note not found" }, 404);
    }

    const { available, error } = isNoteAvailable(note);
    if (!available) {
      return c.json({ error }, 410);
    }

    // Checked again after the last await, so this check, the comparison and recordFailure run
    // in one go and a burst of held-back bodies cannot pass a check from before its failures.
    const lockedNow = lockedResponse(c, lockout, resourceKey, ip);
    if (lockedNow) return lockedNow;

    // Constant-time auth token comparison
    let providedToken: Uint8Array;
    try {
      providedToken = fromBase64url(parsed.data.authToken);
    } catch {
      lockout.recordFailure(resourceKey, ip);
      return c.json({ error: "Invalid auth token format" }, 401);
    }

    if (!storedTokenMatches(providedToken, note.authToken)) {
      lockout.recordFailure(resourceKey, ip);
      return c.json({ error: "Invalid auth token" }, 401);
    }

    lockout.recordSuccess(resourceKey, ip);

    // Atomically increment view count with race-proof WHERE clause
    const result = db
      .update(notes)
      .set({ viewCount: sql`${notes.viewCount} + 1` })
      .where(
        sql`${notes.id} = ${id} AND (${notes.maxViews} = 0 OR ${notes.viewCount} < ${notes.maxViews})`,
      )
      .returning({ viewCount: notes.viewCount })
      .all();

    const updated = result[0];
    if (!updated) {
      return c.json({ error: "View limit reached" }, 410);
    }

    return c.json({
      encryptedContent: Buffer.from(note.encryptedContent).toString("base64"),
      nonce: Buffer.from(note.nonce).toString("base64"),
      viewCount: updated.viewCount,
      maxViews: note.maxViews,
    });
  },
);

// ── POST /api/note/:id/password ────────────────────────

noteRoute.post(
  "/:id/password",
  requireJson,
  bodyLimit({
    maxSize: 16 * 1024,
    onError: (c) => c.json({ error: "Request body too large" }, 413),
  }),
  async (c) => {
    const id = c.req.param("id");
    const config = getConfig();
    const ip = getClientIp(c, config.TRUST_PROXY);
    const resourceKey = `note:${id}`;

    const locked = lockedResponse(c, lockout, resourceKey, ip);
    if (locked) return locked;

    let body: { authToken?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    if (!body.authToken || typeof body.authToken !== "string") {
      return c.json({ error: "Missing authToken in body" }, 400);
    }

    const db = getDb();
    const note = await db.query.notes.findFirst({
      where: eq(notes.id, id),
    });

    if (!note) {
      return c.json({ error: "Note not found" }, 404);
    }

    if (!note.hasPassword) {
      return c.json({ error: "Note is not password-protected" }, 400);
    }

    const { available, error } = isNoteAvailable(note);
    if (!available) {
      return c.json({ error }, 410);
    }

    // Checked again after the last await, so this check, the comparison and recordFailure run
    // in one go and a burst of held-back bodies cannot pass a check from before its failures.
    const lockedNow = lockedResponse(c, lockout, resourceKey, ip);
    if (lockedNow) return lockedNow;

    // Constant-time comparison
    let providedToken: Uint8Array;
    try {
      providedToken = fromBase64url(body.authToken);
    } catch {
      lockout.recordFailure(resourceKey, ip);
      return c.json({ error: "Invalid auth token format" }, 401);
    }

    if (!storedTokenMatches(providedToken, note.authToken)) {
      lockout.recordFailure(resourceKey, ip);
      return c.json({ error: "Invalid password" }, 401);
    }

    lockout.recordSuccess(resourceKey, ip);
    return c.json({ ok: true });
  },
);

// ── DELETE /api/note/:id ───────────────────────────────

noteRoute.delete("/:id", async (c) => {
  const id = c.req.param("id");

  const tokenHeader = c.req.header("X-Owner-Token");
  if (!tokenHeader) {
    return c.json({ error: "Missing X-Owner-Token header" }, 401);
  }

  const db = getDb();
  const note = await db.query.notes.findFirst({
    where: eq(notes.id, id),
  });

  if (!note) {
    return c.json({ error: "Note not found" }, 404);
  }

  let providedToken: Uint8Array;
  try {
    providedToken = fromBase64url(tokenHeader);
  } catch {
    return c.json({ error: "Invalid owner token format" }, 401);
  }

  if (!storedTokenMatches(providedToken, note.ownerToken)) {
    return c.json({ error: "Invalid owner token" }, 401);
  }

  db.delete(notes).where(eq(notes.id, id)).run();
  checkpointDatabase();

  return c.json({ ok: true });
});

  return noteRoute;
}
