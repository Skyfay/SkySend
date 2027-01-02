import { REQUEST_SUITE_P256 } from "@skysend/crypto";
import { Hono, type Context } from "hono";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { Readable } from "node:stream";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { fileRequests, requestUploads, type FileRequest } from "../db/schema.js";
import { getConfig } from "../lib/config.js";
import { deleteFileRequest, deleteRequestUpload } from "../lib/cleanup.js";
import {
  briefResponse,
  encodeBytes,
  P256_OFF,
  suiteRefused,
  tokenHeader,
  tokenMatches,
  UUID_PATTERN,
} from "../lib/request-validation.js";
import { lockedResponse, type PasswordLockout } from "../lib/password-lockout.js";
import { getClientIp } from "../middleware/rate-limit.js";
import { rejectHead } from "../middleware/reject-head.js";
import { requestServiceGuard } from "../middleware/request-service.js";
import type { StorageBackend } from "../storage/types.js";

/** Which inbox token an endpoint needs: reading, or managing the request. */
type InboxTokenHeader = "X-Inbox-Token" | "X-Inbox-Owner-Token";

const notFound = (c: Context) => c.json({ error: "File request not found" }, 404);

/** An upload is listed and downloadable until it expires or its downloads are used up. */
const uploadAvailable = (now: Date) =>
  and(
    gt(requestUploads.expiresAt, now),
    sql`${requestUploads.downloadCount} < ${requestUploads.maxDownloads}`,
  );

/**
 * Most encrypted metadata and wrapped keys one answer carries, 2 MB as base64url. The metadata of
 * one upload holds the names of all its files, up to 75 KB, a hybrid wrap has 1.7 KB, and an inbox
 * may hold hundreds of uploads.
 */
export const MAX_METADATA_PER_ANSWER = 1.5 * 1024 * 1024;

/** The uploads one metadata request may name, so its URL stays short enough for every proxy. */
const MAX_METADATA_IDS = 50;

const metadataIdsSchema = z
  .string()
  .transform((ids) => ids.split(","))
  .pipe(z.array(z.string().regex(UUID_PATTERN)).min(1).max(MAX_METADATA_IDS));

export interface InboxRouteOptions {
  storage: StorageBackend;
  /** Shared with the password and note routes. */
  lockout: PasswordLockout;
}

/**
 * /api/inbox: everything the requester does with a request, behind the two inbox tokens.
 *
 * Files uploaded into a request are reachable here only. They are not rows of `uploads`,
 * so /api/download, /api/info and /api/exists never find them.
 */
export function createInboxRoute({ storage, lockout }: InboxRouteOptions) {
  const route = new Hono();
  route.use("*", requestServiceGuard);

  /**
   * The request, if the token in `header` matches. A password protected inbox derives its
   * tokens from the password, so a wrong token counts as a failed attempt and locks the
   * request for this IP like a wrong password does. Any other token comes from 256 random
   * bits, so counting misses there would protect nothing and only let a made-up inbox link
   * lock the requester out.
   */
  async function authorize(
    c: Context,
    header: InboxTokenHeader,
  ): Promise<{ request: FileRequest } | { response: Response }> {
    const id = c.req.param("id") ?? "";
    if (!UUID_PATTERN.test(id)) return { response: notFound(c) };
    // A request without a well-formed token is no guess at one. Counting it would let any
    // page lock the requester out with a few image tags, which send no custom header.
    if (!tokenHeader(c.req.header(header))) return { response: notFound(c) };

    const ip = getClientIp(c, getConfig().TRUST_PROXY);
    const resourceKey = `request:${id}`;
    const locked = lockedResponse(c, lockout, resourceKey, ip);
    if (locked) return { response: locked };

    // The lockout forgets failures that led to no lock after a while. That it never locks
    // an unknown ID tells nothing, since a request ID is a random UUID that only its links
    // carry.
    const request = await getDb().query.fileRequests.findFirst({ where: eq(fileRequests.id, id) });
    // Checked again after the lookup, so this check, the comparison and recordFailure run in
    // one go. Pipelined guesses otherwise all passed the first check before any failure counted.
    const lockedNow = lockedResponse(c, lockout, resourceKey, ip);
    if (lockedNow) return { response: lockedNow };
    const stored = header === "X-Inbox-Token" ? request?.inboxAuthToken : request?.inboxOwnerToken;
    if (!request || !stored || !tokenMatches(c.req.header(header), stored)) {
      if (request?.hasPassword) lockout.recordFailure(resourceKey, ip);
      return { response: notFound(c) };
    }
    lockout.recordSuccess(resourceKey, ip);
    // Only reading. The owner can still close and delete a request nobody opens any more.
    if (header === "X-Inbox-Token" && suiteRefused(request)) {
      return { response: c.json({ error: P256_OFF.error }, P256_OFF.status) };
    }
    return { request };
  }

  /**
   * GET /api/inbox/:id
   * The vault, the encrypted brief and every upload that can still be downloaded. Listing never
   * counts as a download.
   *
   * With `?metadata=omit` the uploads come without their encrypted metadata, which the client
   * then reads from the route below. The CLI up to 3.5.0 needs it in the listing, so without the
   * parameter it is still in there, as long as it fits into one answer.
   *
   * With `&wraps=omit` they come without their wrapped file secrets too, which the same route
   * carries. The CLI up to 3.8.0 needs those in the listing. With P-256 they are small enough to
   * stay there, and a hybrid request is one it cannot open, so it is told to update.
   */
  route.get("/:id", async (c) => {
    const auth = await authorize(c, "X-Inbox-Token");
    if ("response" in auth) return auth.response;
    const { request } = auth;
    const db = getDb();
    const listed = and(eq(requestUploads.requestId, request.id), uploadAvailable(new Date()));
    const withMetadata = c.req.query("metadata") !== "omit";
    const withWraps = c.req.query("wraps") !== "omit";
    if (withWraps && request.suite !== REQUEST_SUITE_P256) {
      return c.json(
        {
          error:
            "This inbox needs a newer version of SkySend. Update the SkySend CLI or reload the page.",
        },
        400,
      );
    }

    if (withMetadata) {
      // Raw SQL, since the query builder has no sum over an expression.
      const total = db
        .select({ bytes: sql<number>`coalesce(sum(length(${requestUploads.encryptedMeta})), 0)` })
        .from(requestUploads)
        .where(listed)
        .get();
      if ((total?.bytes ?? 0) > MAX_METADATA_PER_ANSWER) {
        return c.json(
          {
            error:
              "This inbox is too large for this version of the client. Update the SkySend CLI or reload the page.",
          },
          413,
        );
      }
    }

    const uploads = db
      .select({
        id: requestUploads.id,
        size: requestUploads.size,
        fileCount: requestUploads.fileCount,
        salt: requestUploads.salt,
        downloadCount: requestUploads.downloadCount,
        maxDownloads: requestUploads.maxDownloads,
        expiresAt: requestUploads.expiresAt,
        createdAt: requestUploads.createdAt,
        ...(withMetadata && {
          encryptedMeta: requestUploads.encryptedMeta,
          metaNonce: requestUploads.metaNonce,
        }),
        ...(withWraps && {
          wrapEnc: requestUploads.wrapEnc,
          wrapCiphertext: requestUploads.wrapCiphertext,
        }),
      })
      .from(requestUploads)
      .where(listed)
      .orderBy(asc(requestUploads.createdAt))
      .all();

    return c.json({
      vault: encodeBytes(request.vault),
      vaultNonce: encodeBytes(request.vaultNonce),
      brief: briefResponse(request),
      hasPassword: request.hasPassword,
      open: !request.closed && request.closesAt > new Date(),
      closesAt: request.closesAt.toISOString(),
      createdAt: request.createdAt.toISOString(),
      maxUploads: request.maxUploads,
      maxSize: request.maxSize,
      // Uploads that finished, deleted ones included. Running ones are not counted.
      usedUploads: request.finishedUploads,
      usedBytes: request.finishedBytes,
      uploads: uploads.map((upload) => ({
        id: upload.id,
        size: upload.size,
        fileCount: upload.fileCount,
        salt: encodeBytes(upload.salt),
        ...(upload.wrapEnc &&
          upload.wrapCiphertext && {
            wrapEnc: encodeBytes(upload.wrapEnc),
            wrapCiphertext: encodeBytes(upload.wrapCiphertext),
          }),
        ...(upload.encryptedMeta &&
          upload.metaNonce && {
            encryptedMeta: encodeBytes(upload.encryptedMeta),
            metaNonce: encodeBytes(upload.metaNonce),
          }),
        downloadCount: upload.downloadCount,
        maxDownloads: upload.maxDownloads,
        expiresAt: upload.expiresAt.toISOString(),
        createdAt: upload.createdAt.toISOString(),
      })),
    });
  });

  /**
   * GET /api/inbox/:id/metadata?ids=<uid>,<uid>
   * The encrypted metadata and the wrapped file secrets of the named uploads, in the order asked for. The answer ends early
   * once it is full, and the client asks again for the rest. An upload that is gone comes with
   * null, so the client can tell it from one that did not fit.
   */
  route.get("/:id/metadata", async (c) => {
    const auth = await authorize(c, "X-Inbox-Token");
    if ("response" in auth) return auth.response;
    const ids = metadataIdsSchema.safeParse(c.req.query("ids"));
    if (!ids.success) return c.json({ error: "Invalid upload IDs" }, 400);

    const db = getDb();
    const ofRequest = and(
      eq(requestUploads.requestId, auth.request.id),
      uploadAvailable(new Date()),
      inArray(requestUploads.id, ids.data),
    );
    // The sizes first, so nothing is read that does not go out.
    const sizes = new Map(
      db
        .select({
          id: requestUploads.id,
          bytes: sql<number>`length(${requestUploads.encryptedMeta}) + length(${requestUploads.wrapEnc})`,
        })
        .from(requestUploads)
        .where(ofRequest)
        .all()
        .map((row) => [row.id, row.bytes]),
    );
    const uploads = [];
    let total = 0;
    for (const id of ids.data) {
      const bytes = sizes.get(id);
      total += bytes ?? 0;
      if (uploads.length > 0 && total > MAX_METADATA_PER_ANSWER) break;
      const row =
        bytes === undefined
          ? undefined
          : db
              .select({
                encryptedMeta: requestUploads.encryptedMeta,
                metaNonce: requestUploads.metaNonce,
                wrapEnc: requestUploads.wrapEnc,
                wrapCiphertext: requestUploads.wrapCiphertext,
              })
              .from(requestUploads)
              .where(eq(requestUploads.id, id))
              .get();
      uploads.push({
        id,
        encryptedMeta: row ? encodeBytes(row.encryptedMeta) : null,
        metaNonce: row ? encodeBytes(row.metaNonce) : null,
        wrapEnc: row ? encodeBytes(row.wrapEnc) : null,
        wrapCiphertext: row ? encodeBytes(row.wrapCiphertext) : null,
      });
    }
    return c.json({ uploads });
  });

  /**
   * GET /api/inbox/:id/file/:uid
   * Streams one upload, or hands out a presigned S3 URL, and counts the download.
   */
  route.get("/:id/file/:uid", rejectHead, async (c) => {
    const auth = await authorize(c, "X-Inbox-Token");
    if ("response" in auth) return auth.response;
    const uid = c.req.param("uid");
    const now = new Date();

    const db = getDb();
    const upload = UUID_PATTERN.test(uid)
      ? await db.query.requestUploads.findFirst({
          where: and(eq(requestUploads.id, uid), eq(requestUploads.requestId, auth.request.id)),
        })
      : undefined;
    if (!upload) return c.json({ error: "Upload not found" }, 404);
    if (upload.expiresAt <= now || upload.downloadCount >= upload.maxDownloads) {
      return c.json({ error: "Upload is no longer available" }, 410);
    }
    if (!(await storage.exists(upload.id))) {
      return c.json({ error: "File not found on disk" }, 500);
    }

    // The same check again in the update, so parallel downloads can never pass the limit.
    const counted = db
      .update(requestUploads)
      .set({ downloadCount: sql`${requestUploads.downloadCount} + 1` })
      .where(and(eq(requestUploads.id, upload.id), uploadAvailable(now)))
      .run();
    if (counted.changes === 0) {
      return c.json({ error: "Upload is no longer available" }, 410);
    }

    if (storage.supportsPresignedUrls()) {
      const url = await storage.getPresignedDownloadUrl(upload.id, upload.expiresAt);
      return c.json({ url, size: upload.size, fileCount: upload.fileCount });
    }
    const stream = Readable.toWeb(storage.createReadStream(upload.id)) as ReadableStream;
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(upload.size),
        "Cache-Control": "no-store",
        "X-File-Count": String(upload.fileCount),
      },
    });
  });

  /**
   * DELETE /api/inbox/:id/file/:uid
   * Deletes one upload. Its slot stays used, so a request never takes more than it allowed.
   */
  route.delete("/:id/file/:uid", async (c) => {
    const auth = await authorize(c, "X-Inbox-Owner-Token");
    if ("response" in auth) return auth.response;
    const uid = c.req.param("uid");
    const db = getDb();
    const upload = UUID_PATTERN.test(uid)
      ? await db.query.requestUploads.findFirst({
          where: and(eq(requestUploads.id, uid), eq(requestUploads.requestId, auth.request.id)),
        })
      : undefined;
    if (!upload) return c.json({ error: "Upload not found" }, 404);

    await deleteRequestUpload(storage, upload.id);
    return c.json({ ok: true });
  });

  /**
   * POST /api/inbox/:id/close
   * Stops new uploads. Uploads that already started still finish.
   */
  route.post("/:id/close", async (c) => {
    const auth = await authorize(c, "X-Inbox-Owner-Token");
    if ("response" in auth) return auth.response;
    getDb()
      .update(fileRequests)
      .set({ closed: true })
      .where(eq(fileRequests.id, auth.request.id))
      .run();
    return c.json({ ok: true });
  });

  /**
   * DELETE /api/inbox/:id
   * Deletes the request with every upload in it.
   */
  route.delete("/:id", async (c) => {
    const auth = await authorize(c, "X-Inbox-Owner-Token");
    if ("response" in auth) return auth.response;
    await deleteFileRequest(storage, auth.request.id);
    return c.json({ ok: true });
  });

  return route;
}
