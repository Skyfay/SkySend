import { Hono, type Context, type Next } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { join, resolve } from "node:path";
import { readFile } from "node:fs/promises";

import { loadConfig } from "./lib/config.js";
import {
  injectAppBanner,
  injectServerConfig,
  injectSiteIdentity,
  isLinkPage,
  renderIndexHtml,
} from "./lib/index-html.js";
import { createAssetHandler, hasFileExtension } from "./lib/static-assets.js";
import { initDatabase, closeDatabase } from "./db/index.js";
import { createStorage } from "./storage/index.js";
import { removeOrphanBlobs, startCleanupJob, runCleanup } from "./lib/cleanup.js";
import { createRequestLogger } from "./middleware/request-logger.js";
import { createRateLimiter, setTrustedProxies, skipsRateLimit } from "./middleware/rate-limit.js";
import { createNoteQuota } from "./middleware/note-quota.js";
import { createUploadQuota } from "./middleware/quota.js";
import { BRANDING_PREFIX, createBrandingStatic } from "./middleware/branding.js";
import { createPasswordLockout } from "./lib/password-lockout.js";
import { createRequestLimiter } from "./lib/request-limit.js";

// Routes
import { createConfigRoute, publicConfig } from "./routes/config.js";
import { createUploadRoute } from "./routes/upload.js";
import { createUploadWsRoute } from "./routes/upload-ws.js";
import { WS_MAX_PAYLOAD, WsBufferMemory } from "./lib/ws-upload.js";
import { closeStalledResponses } from "./lib/stalled-responses.js";
import { guardUpgrades } from "./lib/upgrade-guard.js";
import { bucketConnectSources } from "./lib/bucket-csp.js";
import { metaRoute } from "./routes/meta.js";
import { infoRoute } from "./routes/info.js";
import { createDownloadRoute } from "./routes/download.js";
import { createPasswordRoute } from "./routes/password.js";
import { createDeleteRoute } from "./routes/delete.js";
import { existsRoute } from "./routes/exists.js";
import { healthRoute } from "./routes/health.js";
import { createNoteRoute } from "./routes/note.js";
import { createAuthRoute } from "./routes/auth.js";
import { createRequestRoute } from "./routes/request.js";
import { createInboxRoute } from "./routes/inbox.js";
import { createPairRoute } from "./routes/pair.js";
import { createPairRelay } from "./lib/pair-channels.js";

// OIDC
import { createOidcAdapter } from "./auth/index.js";
import { createOidcGuard } from "./middleware/oidc-guard.js";
import { describeError } from "./lib/log-error.js";

// ── Initialize ─────────────────────────────────────────

const config = loadConfig();
initDatabase(config.DATA_DIR);

// Initialize OIDC adapter if configured
const oidcAdapter = config.OIDC_ENABLED ? createOidcAdapter(config) : null;

// Log storage mode
if (config.STORAGE_BACKEND === "s3") {
  const provider = config.S3_ENDPOINT ?? `AWS S3 (${config.S3_REGION})`;
  console.log(`[storage] Using S3 backend (presigned URL) - endpoint: ${provider}`);
} else {
  console.log(`[storage] Using filesystem backend - path: ${config.UPLOADS_DIR}`);
}

const storage = await createStorage(config);
await storage.init();

// Run cleanup once at startup to clear any stale uploads
try {
  await runCleanup(storage);
} catch (err) {
  console.error("[startup] Initial cleanup failed:", describeError(err));
  process.exit(1);
}

// No session survives a restart, so what the cut off uploads wrote goes now. A storage that
// cannot be listed does not stop the start, the hourly sweep tries again.
removeOrphanBlobs(storage)
  .then((removed) => {
    if (removed > 0) console.log(`[cleanup] Removed ${removed} orphaned blob(s)`);
  })
  .catch((err) => console.error("[startup] Orphan sweep failed:", describeError(err)));

const stopCleanup = startCleanupJob(storage, config.CLEANUP_INTERVAL);

// ── App Setup ──────────────────────────────────────────

const app = new Hono();
const { upgradeWebSocket, injectWebSocket, wss } = createNodeWebSocket({ app });
// ws holds a whole message in memory before onMessage sees it, outside the shared budget, and
// its default of 100 MiB would let a single frame take that much before the declared size is
// ever checked. WS_MAX_PAYLOAD explains the size.
wss.options.maxPayload = WS_MAX_PAYLOAD;
// What all WebSocket uploads together may buffer, normal ones and those into a file request.
const wsMemory = new WsBufferMemory(config.FILE_UPLOAD_WS_MEMORY_LIMIT);

// Build CSP connect-src based on storage backend
const connectSrc: string[] = ["'self'"];

// Collect OIDC issuer origin for CSP form-action
const oidcOrigins: string[] = [];
if (config.OIDC_ENABLED && config.OIDC_ISSUER) {
  try {
    oidcOrigins.push(new URL(config.OIDC_ISSUER).origin);
  } catch { /* invalid URL - already validated in config */ }
}
// Presigned S3 downloads go from the browser straight to the bucket, see lib/bucket-csp.ts.
if (config.STORAGE_BACKEND === "s3") connectSrc.push(...bucketConnectSources(config));

// Allow a custom external logo origin in CSP image sources, local paths remain covered by 'self'.
const imgSrc: string[] = ["'self'", "data:"];
if (config.CUSTOM_LOGO && /^https?:\/\//.test(config.CUSTOM_LOGO)) {
  const customLogoOrigin = new URL(config.CUSTOM_LOGO).origin;
  if (!imgSrc.includes(customLogoOrigin)) {
    imgSrc.push(customLogoOrigin);
  }
}

// Global middleware
// L-4: The request logger only logs METHOD, PATH, STATUS, and elapsed time.
// It does NOT log IP addresses or other user-identifying information, and it
// truncates share-link paths at the resource ID so that a link rewritten by a
// mail security gateway cannot leave its key in the log. See request-logger.ts.
app.use("*", createRequestLogger());
app.use(
  "*",
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      // C-4: 'wasm-unsafe-eval' is required for hash-wasm (Argon2id password-based key
      // derivation). hash-wasm bundles the WebAssembly binary inline and instantiates it
      // from a buffer via WebAssembly.compile(), which Chrome 95+ and Firefox 93+ block
      // under CSP unless 'wasm-unsafe-eval' is present. This does NOT grant 'unsafe-eval'
      // for arbitrary JavaScript - it is narrowly scoped to WebAssembly compilation only.
      scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
      // C-3: 'unsafe-inline' is required for dynamic inline styles used in:
      //   - NoteContent.tsx: computed line-number column width (style={{ minWidth: `...ch` }})
      //   - ui/progress.tsx: animated progress bar transform (style={{ transform: ... }})
      // These cannot be replaced by static CSS without a larger refactor.
      // All other CSP directives are strict.
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc,
      connectSrc,
      workerSrc: ["'self'", "blob:"],
      childSrc: ["'self'", "blob:"],
      frameSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'", ...oidcOrigins],
      frameAncestors: ["'none'"],
    },
    strictTransportSecurity: "max-age=63072000; includeSubDomains; preload",
    xFrameOptions: "DENY",
    referrerPolicy: "no-referrer",
  }),
);
// Allow any origin on the public health endpoint (read-only, no sensitive data)
app.use("/api/health", cors({ origin: "*" }));
app.use(
  "*",
  cors({
    origin: (origin) => {
      const allowed = [config.BASE_URL, ...config.CORS_ORIGINS];
      return allowed.includes(origin) ? origin : null;
    },
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "Content-Length",
      "X-Content-Length",
      "X-Auth-Token",
      "X-Owner-Token",
      "X-Salt",
      "X-Max-Downloads",
      "X-Expire-Sec",
      "X-File-Count",
      "X-Has-Password",
      "X-Password-Salt",
      "X-Password-Algo",
      "X-Upload-Token",
      "X-Reserve-Next",
      "X-Slot-Hold",
      "X-Inbox-Token",
      "X-Inbox-Owner-Token",
      "Authorization",
    ],
    exposeHeaders: [
      "X-RateLimit-Limit",
      "X-RateLimit-Remaining",
      "X-RateLimit-Reset",
      "X-File-Count",
    ],
  }),
);
// Upload quota middleware (only on upload endpoint)
const quota = createUploadQuota(config);
// The limits of notes, checked by the note route itself
const noteQuota = createNoteQuota(config);

// Global error handler
// no-store: caching proxies (e.g. Traefik with Souin) must never cache error
// responses. Without this, a transient 500 for a static asset during deployment
// gets cached and served to all clients until the proxy container is recreated.
app.onError((err, c) => {
  console.error("[error]", describeError(err));
  return c.json({ error: "Internal server error" }, 500, {
    "Cache-Control": "no-store",
  });
});

// ── API Routes ─────────────────────────────────────────

const api = new Hono();

// Prevent caching proxies (e.g. Traefik with a caching middleware) from storing
// any API response. Without this, a transient error response (e.g. a 500 from
// the download route) gets cached and is served to all subsequent clients until
// the proxy is restarted. The streaming download response already carries
// Cache-Control: no-store individually, but all other routes and error responses
// (returned via c.json()) do not - this middleware covers all of them globally.
api.use("*", async (c, next) => {
  await next();
  c.res.headers.set("Cache-Control", "no-store");
});

// Rate limiter on API routes (not static assets).
// S-2 (Security Audit): Chunk upload requests are exempt from the global rate
// limiter, because 60 req/min would block a single legitimate large-file upload
// (a 1 GB file = ~100 chunks at 10 MB each). The same goes for the chunks of an
// upload into a file request (/request/:id/upload/:uid/chunk), which the pattern
// below matches too. Opening a session stays rate limited, through the init of a
// chunked upload and through the upgrade of a WebSocket upload, which opens its
// session as well (GHSA-rmc2-p8pp-4vmh). What
// bounds the chunk traffic instead is lib/chunked-upload.ts, shared by both,
// checked while the body is read (GHSA-9rmm-v3p2-c26g):
//   1. A chunk body is streamed into a file, never held in memory.
//   2. A chunk is at most 16 MiB, and all chunks of a session together never
//      exceed the declared upload size.
//   3. A session has at most FILE_UPLOAD_CONCURRENT_CHUNKS requests in flight,
//      and each chunk index is accepted once.
//   4. An empty chunk is refused, and at most 64 chunks wait for an earlier one.
// The quota does not bound chunk traffic. It reserves the declared size of an
// upload when the upload starts, and chunks run on that reservation.
// If dedicated chunk-level throttling is needed, implement it as a separate
// bytes-per-second limit in the upload session layer, not via the global counter.
if (config.TRUSTED_PROXIES) setTrustedProxies(config.TRUSTED_PROXIES);
const rateLimiter = createRateLimiter(config);
const passwordLockout = createPasswordLockout(config.PASSWORD_MAX_ATTEMPTS, config.PASSWORD_LOCKOUT_MS);
const passwordRoute = createPasswordRoute(passwordLockout);
const noteRoute = createNoteRoute(passwordLockout, noteQuota);
api.use("*", async (c, next) => {
  if (skipsRateLimit(c.req.path)) return next();
  return rateLimiter(c, next);
});

api.route("/config", createConfigRoute({ quota, noteQuota }));
api.route("/health", healthRoute);

// File service routes - guarded by ENABLED_SERVICES
const fileServiceGuard = async (c: Context, next: Next) => {
  if (!config.ENABLED_SERVICES.includes("file")) {
    return c.json({ error: "File service is disabled" }, 403);
  }
  return next();
};
api.use("/info/*", fileServiceGuard);
api.use("/exists/*", fileServiceGuard);
api.use("/password/*", fileServiceGuard);
api.use("/meta/*", fileServiceGuard);
api.use("/download/*", fileServiceGuard);
api.use("/upload/*", fileServiceGuard);
api.use("/quota", fileServiceGuard);

api.route("/info", infoRoute);
api.route("/exists", existsRoute);
api.route("/password", passwordRoute);
api.route("/meta", metaRoute);
api.route("/download", createDownloadRoute(storage, passwordLockout));

// Quota status endpoint
api.get("/quota", (c) => {
  return c.json(quota.getStatus(c));
});

// Chunk bodies wait in DATA_DIR, which is writable for every storage backend.
// The route guards and reserves the quota at the start of every upload itself, the chunked
// init and the single-request upload alike.
const uploadRoute = createUploadRoute(storage, {
  chunkDir: join(config.DATA_DIR, "tmp", "chunks"),
  startGuard:
    config.OIDC_ENABLED && config.OIDC_PROTECT_FILES && oidcAdapter
      ? createOidcGuard(config)
      : undefined,
  quota,
});
api.route("/upload", uploadRoute);

// WebSocket upload transport (primary path when FILE_UPLOAD_WS=true)
if (config.FILE_UPLOAD_WS && config.ENABLED_SERVICES.includes("file")) {
  // OIDC guard: protect WebSocket upload when configured (same guard as HTTP init)
  if (config.OIDC_ENABLED && config.OIDC_PROTECT_FILES && oidcAdapter) {
    const oidcGuard = createOidcGuard(config);
    api.use("/upload/ws", oidcGuard);
  }
  const uploadWsRoute = createUploadWsRoute({
    storage,
    upgradeWebSocket,
    quota,
    memory: wsMemory,
  });
  api.route("/upload/ws", uploadWsRoute);
}

// Delete uses the upload path with DELETE method
api.route("/upload", createDeleteRoute(storage));

// File requests. Both routes carry the guard for the "request" service themselves.
// Request uploads wait in their own chunk folder, apart from the one of normal uploads.
api.route(
  "/request",
  createRequestRoute({
    storage,
    limiter: createRequestLimiter(config.FILE_REQUEST_DAILY_LIMIT),
    chunkDir: join(config.DATA_DIR, "tmp", "request-chunks"),
    createGuard:
      config.OIDC_ENABLED && config.OIDC_PROTECT_REQUESTS && oidcAdapter
        ? createOidcGuard(config)
        : undefined,
    quota,
    // The same WebSocket transport as normal uploads, with chunked HTTP as the fallback.
    upgradeWebSocket: config.FILE_UPLOAD_WS ? upgradeWebSocket : undefined,
    wsMemory,
  }),
);
api.route("/inbox", createInboxRoute({ storage, lockout: passwordLockout }));

// Device pairing relay. The route carries its PAIRING_ENABLED guard itself. Channels live in
// memory only, the sweep applies their deadlines and frees numbers after the cooldown.
const pairRelay = createPairRelay({ channelDigits: config.PAIRING_CHANNEL_DIGITS });
setInterval(() => pairRelay.sweep(), 1000).unref();
api.route("/pair", createPairRoute(pairRelay));

// Note routes (E2EE encrypted notes) - guarded by ENABLED_SERVICES
const noteServiceGuard = async (c: Context, next: Next) => {
  if (!config.ENABLED_SERVICES.includes("note")) {
    return c.json({ error: "Note service is disabled" }, 403);
  }
  return next();
};
api.use("/note/*", noteServiceGuard);
api.use("/quota/note", noteServiceGuard);
api.get("/quota/note", (c) => c.json(noteQuota.getStatus(c)));

// OIDC guard: protect note creation when configured
if (config.OIDC_ENABLED && config.OIDC_PROTECT_NOTES && oidcAdapter) {
  const oidcGuard = createOidcGuard(config);
  api.use("/note", oidcGuard);
}

api.route("/note", noteRoute);

// An unknown path under /api gets a JSON 404 instead of the page of the SPA fallback below with
// 200, which a client would take for an answer. It has to stay the last route of the group.
api.all("*", (c) => c.json({ error: "Not found" }, 404));

app.route("/api", api);

// ── Auth Routes (OIDC) ─────────────────────────────────
// Mounted outside /api so the browser can follow redirects without CORS issues
if (config.OIDC_ENABLED && oidcAdapter) {
  const authRoute = createAuthRoute(config, oidcAdapter);
  // Apply the same rate limiter as the API routes to prevent login flooding
  app.use("/auth/*", rateLimiter);
  app.route("/auth", authRoute);
}

// ── Static SPA Serving ─────────────────────────────────

// Serve the Vite-built SPA from apps/web/dist
// In production (Docker), the built files are at the expected path
const webDistPath = resolve(import.meta.dirname, "../../web/dist");

// ── Custom Branding Assets ─────────────────────────────
// Files an operator drops into BRANDING_DIR are served from the instance's own
// origin, so CUSTOM_LOGO="/branding/logo.svg" needs no third-party request and
// stays covered by the CSP 'self' image source.
// Registered before the SPA fallback so it wins over the catch-all handlers.
app.use(`${BRANDING_PREFIX}*`, ...createBrandingStatic(config.BRANDING_DIR));

// Content-hashed assets can be cached aggressively by browsers (immutable).
// The no-store on app.onError ensures transient errors during deployment are
// never cached by intermediate proxies like Traefik.
app.use("/assets/*", async (c, next) => {
  await next();
  if (c.res.status === 200) {
    c.res.headers.set("Cache-Control", "public, max-age=31536000, immutable");
  } else {
    c.res.headers.set("Cache-Control", "no-store");
  }
});
// From memory, one buffer per response, see createAssetHandler for the stall a stream caused.
app.use("/assets/*", await createAssetHandler(join(webDistPath, "assets")));

// The static handler below would send the file of the build as it is, with its placeholders.
app.get("/index.html", (c) => c.redirect("/", 301));

// SPA fallback with runtime-injected config values.
// Must come BEFORE the catch-all serveStatic because serveStatic serves
// index.html directly for directory requests (e.g. GET /), bypassing any
// handler registered after it.
// Requests for paths with a file extension (logo.svg, robots.txt, etc.)
// are passed through to the static file middleware below.
const indexHtmlPath = resolve(webDistPath, "index.html");
let cachedIndexHtml: string | null = null;

app.get("*", async (c, next) => {
  if (hasFileExtension(c.req.path)) {
    return next();
  }
  // The config never changes at runtime, so the rendered page is cached. Only storageLow
  // changes, which is why the public config is written into the cached page per request.
  if (!cachedIndexHtml) {
    cachedIndexHtml = renderIndexHtml(await readFile(indexHtmlPath, "utf-8"), config);
  }
  const html = injectSiteIdentity(cachedIndexHtml, c.req.path, config);
  const page = injectServerConfig(
    config.CUSTOM_IOS_APP_BANNER ? injectAppBanner(html, c.req.path) : html,
    publicConfig(config, {
      storageLow: quota.storageLow(),
      noteStorageLow: noteQuota.storageLow(),
    }),
  );
  if (isLinkPage(c.req.path)) c.header("X-Robots-Tag", "noindex");
  // no-store: browsers and intermediate proxies (e.g. Traefik with a caching middleware)
  // must never cache index.html. no-cache would allow storage with revalidation, but
  // revalidation requires ETag/Last-Modified headers which we do not set - leaving some
  // proxy implementations to fall back to their own TTL and serve stale HTML. no-store
  // is unconditional and requires no conditional-request support from the proxy.
  return c.html(page, 200, { "Cache-Control": "no-store" });
});

// Serve download-sw.js with no-store so browsers and proxies never cache it.
// no-store is unconditional - unlike no-cache it does not require ETag/Last-Modified
// support from the proxy to work correctly. Browsers will always fetch the current
// file, picking up the updated Service Worker immediately after a deployment.
app.use("/download-sw.js", async (c, next) => {
  await next();
  c.res.headers.set("Cache-Control", "no-store");
});

// Serve all static files from the Vite build output (logo.svg, favicon.svg,
// download-sw.js, robots.txt, .well-known/*, etc.)
app.use(
  "*",
  serveStatic({ root: webDistPath }),
);

// ── Start Server ───────────────────────────────────────

const server = serve(
  {
    fetch: app.fetch,
    port: config.PORT,
    hostname: config.HOST,
  },
  (info) => {
    console.log(`[skysend] Server running at ${config.BASE_URL}`);
    console.log(`[skysend] Listening on http://${config.HOST}:${info.port}`);
    console.log(`[skysend] Data directory: ${resolve(config.DATA_DIR)}`);
    console.log(`[skysend] Uploads directory: ${resolve(config.UPLOADS_DIR)}`);
    console.log(`[skysend] Branding directory: ${resolve(config.BRANDING_DIR)}`);
    console.log(`[skysend] Max file size: ${(config.FILE_MAX_SIZE / (1024 ** 2)).toFixed(0)} MB`);
    console.log(`[skysend] Max note size: ${(config.NOTE_MAX_SIZE / (1024 ** 2)).toFixed(2)} MB`);
    if (config.FILE_UPLOAD_QUOTA_BYTES > 0) {
      console.log(`[skysend] Upload quota: ${(config.FILE_UPLOAD_QUOTA_BYTES / (1024 ** 2)).toFixed(0)} MB / ${config.FILE_UPLOAD_QUOTA_WINDOW}s`);
    }
    if (config.STORAGE_MAX_SIZE > 0) {
      console.log(`[skysend] Storage limit: ${(config.STORAGE_MAX_SIZE / (1024 ** 2)).toFixed(0)} MB`);
    }
    if (config.NOTE_UPLOAD_QUOTA_BYTES > 0) {
      console.log(`[skysend] Note quota: ${(config.NOTE_UPLOAD_QUOTA_BYTES / (1024 ** 2)).toFixed(0)} MB / ${config.NOTE_UPLOAD_QUOTA_WINDOW}s`);
    }
    if (config.NOTE_STORAGE_MAX_SIZE > 0) {
      console.log(`[skysend] Note storage limit: ${(config.NOTE_STORAGE_MAX_SIZE / (1024 ** 2)).toFixed(0)} MB`);
    }
  },
);

// Timeout tuning for large file uploads over slow connections:
// - headersTimeout: 60s to receive HTTP headers.
//   S-7 (Security Audit): This is the primary Slowloris defense. Slowloris sends
//   HTTP headers extremely slowly - headersTimeout terminates such connections.
//   Setting it to 0 would be dangerous; 60s is appropriate for normal clients.
// - requestTimeout: 0 (disabled by design).
//   S-7: headersTimeout covers the classic Slowloris that sends its headers slowly.
//   requestTimeout would cover the body-transfer phase only. Disabling it is intentional:
//   large file uploads over slow connections can legitimately take many hours. A body
//   that stalls is ended by the progress rule of every upload transport instead
//   (PROGRESS_WINDOW_MS in lib/chunked-upload.ts). The single-request upload lacked it
//   until 2026-11, so a client that sent its headers and then nothing held its
//   reservation, the storage limit's included, for as long as the connection stayed open.
//   The reverse proxy (Nginx/Caddy/Traefik) should still handle overall connection timeouts.
// - timeout: 0 (disabled) - socket inactivity handled by Node.js keep-alive defaults.
// - keepAliveTimeout: 120s. Node's default is only 5s, which is shorter than the
//   backend idle-connection timeout of every common reverse proxy (Traefik defaults
//   to 90s). When Node closes a pooled keep-alive connection first, the proxy still
//   believes it is usable and sends the next request into the closing socket, which
//   surfaces as an intermittent 500/502 for whichever asset lands on the dead
//   connection - only via the proxy, never on direct access, and only cured by
//   recreating the proxy's connection pool. Keeping Node's timeout longer than the
//   proxy's ensures the proxy always controls connection lifecycle. Since Node 18
//   headersTimeout counts only from the start of an active request, so it stays an
//   effective Slowloris defense even though it is now shorter than keepAliveTimeout.
const nodeServer = server as unknown as import("node:http").Server;
nodeServer.headersTimeout = 60_000;
nodeServer.requestTimeout = 0;
nodeServer.keepAliveTimeout = 120_000;
// With both timeouts off, this is what ends an answer the client does not read.
closeStalledResponses(nodeServer);

// Attach the WebSocket adapter so /api/upload/ws and /api/request/:id/upload/ws can accept
// upgrade requests. Always through the guard, never on the server directly, see upgrade-guard.ts.
if (
  config.FILE_UPLOAD_WS &&
  (config.ENABLED_SERVICES.includes("file") || config.ENABLED_SERVICES.includes("request"))
) {
  guardUpgrades(nodeServer, injectWebSocket);
}
nodeServer.timeout = 0;

// ── Graceful Shutdown ──────────────────────────────────

function shutdown() {
  console.log("\n[skysend] Shutting down gracefully...");
  stopCleanup();
  server.close(() => {
    closeDatabase();
    console.log("[skysend] Server stopped.");
    process.exit(0);
  });

  // Force exit after 10 seconds
  setTimeout(() => {
    console.error("[skysend] Forced shutdown after timeout.");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
