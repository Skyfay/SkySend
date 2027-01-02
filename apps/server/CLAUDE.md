# Server

Hono API on Node 24, Drizzle ORM over better-sqlite3, ESM throughout. Also serves the built SPA from `apps/web/dist` in production. Package name `@skysend/server`.

`src/index.ts` is wiring only. Business logic belongs in a route or a `lib/` module. Relative imports need the `.js` extension, the build is `tsc` to ESM with no bundler. The endpoints are documented in [docs/developer-guide/api/](../../docs/developer-guide/api/).

## What the server is allowed to know

An opaque ID, the ciphertext blob, the HKDF salt, `authToken` and `ownerToken` (derived, neither reverses to the secret), encrypted metadata with its nonce, counters and expiry timestamps. Never the secret, a derived key, a filename, a MIME type or note content. Check every new column against that list.

## Adding a route

- **Service guards** driven by `ENABLED_SERVICES`: the routes of files are behind a `file` guard and `/note/*` behind a `note` guard, both registered in `src/index.ts`. `createRequestRoute` and `createInboxRoute` register the `request` guard themselves and take the OIDC guard and the quota as options, so the tests mount what production runs.
- **A POST that reads a JSON body** gets `requireJson` first, then a `bodyLimit` that fits its largest valid body (`tests/body-limits.test.ts` checks this). `c.req.json()` parses any Content-Type, so without it another site can send the body as a simple request without a preflight, and a wrong token counts against the visitor's lockout.
- **A GET that counts a download or returns a file stream** gets `rejectHead`. Hono answers HEAD with the GET handler and drops the body, which counts a download and leaks the file descriptor.
- **A WebSocket route** needs its path in `WEBSOCKET_PATHS` of `lib/upgrade-guard.ts`. The upgrade listener is attached only through `guardUpgrades`, never with `injectWebSocket(server)`, where one odd upgrade request crashes the process.
- **An answer whose size grows with stored data** needs a ceiling. The inbox lists its uploads without metadata and wrapped keys, and `/api/inbox/:id/metadata` answers them in pages. `closeStalledResponses` ends an answer nobody reads, a new route that streams a download goes into its `DOWNLOAD_PATH`.
- A WebSocket handler reads route parameters in the upgrade callback. In a later message `c.req.param()` comes back empty.
- **`/api/config`** lists only `file` and `note` in `enabledServices`. Released CLI clients refuse anything else there, so a new service gets a field of its own, like `fileRequestsEnabled` and `pairEnabled`.

## Tokens

| Token | Header | Grants |
| :--- | :--- | :--- |
| `authToken` | `X-Auth-Token` | Read: download, view a note, password check |
| `ownerToken` | `X-Owner-Token` | Write: store metadata, delete (`ownerMiddleware`) |

- Tokens are compared in constant time (`constantTimeEqual`), never with `===`. Never look a row up by token, and never return one in a response body.
- Every table stores only the SHA-256 hash: `hashEncodedToken` on insert, `storedTokenMatches` or `tokenMatches` to compare (`lib/request-validation.ts`). `hashLegacyTokens` converts rows of older versions at startup.
- `POST /api/meta/:id` stores metadata only while none is stored, since the owner token comes from the link.
- The metadata of a password-protected upload never goes out before a correct password, `/info` included. Otherwise anyone with the link could test guesses offline.
- The database and uploads directories are `0700`, the files `0600`.

## OIDC

- It gates who may create uploads, notes and file requests (`OIDC_PROTECT_*`), never who may read a link. `createOidcGuard` accepts the session cookie or an `Authorization: Bearer` token for the CLI and the app.
- On HTTPS both login cookies carry the `__Host-` prefix. Read and write them only through `sessionCookieName` and `pkceCookieName`, and never fall back to the name without the prefix.
- Every `/auth` response is `no-store`.
- A CLI login never sends the token straight to the loopback address, since any web page can start a login in a signed-in browser. The callback keeps the token in memory (`lib/cli-login.ts`, five minutes, once) and redirects to `/cli-login#<code>`, where the user allows it.
- A login of the mobile app takes the same way with `app_challenge` in place of an address. `skysend://auth` carries only a code, never the token, since any app can claim the scheme. `/auth/app/token` wants the verifier, 60 seconds and one try.
- Every session JWT carries a `jti`. `/auth/logout` writes it to `revoked_sessions`, and `readSession` refuses a revoked one.
- Discovery is lazy. A provider that is unreachable at startup must not stop the server from booting.

## Configuration

Every variable is a Zod field with its default in `src/lib/config.ts`. Empty strings count as unset. Relationships between variables go into the cross-field block at the end of `loadConfig()`: `throw` for a broken configuration, `console.warn` for a risky one that works. `loadConfig()` runs once in `src/index.ts`, everything else uses `getConfig()`.

A new variable means five edits: `config.ts`, `.env.example`, `.env.dev.example` (commented out with its default unless dev needs another value), `docs/user-guide/configuration/environment-variables.md`, and, if the SPA needs it, `src/routes/config.ts` with the schema in `packages/transfer/src/api.ts`. `tests/api-contract.test.ts` reads the real routes with that shared client.

## Database

1. Edit `src/db/schema.ts`.
2. `pnpm --filter @skysend/server db:generate` writes a migration into `src/db/migrations/`.
3. Commit the SQL and the `meta/` snapshot with the schema change.

- Never hand-edit a generated migration. Startup applies pending ones, and the server build copies them into `dist/`.
- WAL mode is verified at startup and a failure throws. Do not soften that check.
- Use the query builder. Raw SQL needs a comment explaining why.
- Files sent into a request live in `request_uploads`, never in `uploads`, so no route of a normal upload can serve one.
- `file_requests` counts twice. `reserved_*` holds running and finished uploads and goes back to `finished_*` at startup. `finished_*` never goes down, so a deleted upload keeps its slot. A submission of files and a note reserves two slots at once (`lib/slot-holds.ts`).
- Uploads and requests are deleted only through `lib/cleanup.ts` (`deleteUpload`, `deleteRequestUpload`, `deleteFileRequest`, `runCleanup`). The rows go first, so every link is dead at once, and the same transaction queues the blobs in `pending_blob_deletes`. The cleanup retries them for 30 days (`lib/blob-removal.ts`). Never call `storage.delete` with an ignored error for a finished upload, use `discardBlob`.
- Whatever deletes rows calls `checkpointDatabase()` afterwards, or the WAL keeps them for weeks.

## Storage

`StorageBackend` in `src/storage/types.ts` is the contract, and a new backend implements all of it. `false` from `supportsPresignedUrls()` is a valid answer, a method that silently does nothing is not.

- IDs come from `randomUUID()`. Never build a storage path from user input.
- `S3Storage` is imported dynamically, so the AWS SDK stays out of filesystem deployments.
- A failed or abandoned S3 upload calls `abortChunkedUpload`, or its parts are billed forever.
- `removeOrphanBlobs` removes old blobs no row names, on S3 only multipart uploads. `UPLOADS_DIR` and the bucket therefore belong to one instance.
- Keep `expectContinueHeader: false` on the S3 client. With it the SDK opens a new connection for every part.
- Memory of S3 uploads is bounded: `PartMemory` for parts on their way, which makes `appendChunk` wait, and `FillMemory` for parts still filling up, which never waits and moves them to a file. Counting both in one budget could leave every upload waiting for room. Do not move every part to disk, that costs much of the speed, and do not bring back `@aws-sdk/lib-storage`, which buffers outside the limit.
- S3 downloads prefer a presigned URL, so `bucketConnectSources()` in `lib/bucket-csp.ts` puts the bucket into the CSP. It has to allow both the endpoint and the `<bucket>.<endpoint>` form, and never `*.s3.<region>.amazonaws.com`, which would let an injected script send data to any bucket. The end-to-end tests use path style only, the other form is covered by `tests/bucket-csp.test.ts`.

## Uploads

Three transports: WebSocket (`lib/ws-upload.ts`, the primary path with `FILE_UPLOAD_WS=true`), chunked HTTP (`lib/chunked-upload.ts`) and a single request (`POST /api/upload`, legacy). File requests use the first two session layers with a target of their own.

- **One validation path.** All of them go through `uploadHeadersSchema` and `validateUploadHeaders`. A check in only one transport is a hole.
- **Every transport has a progress rule**, a new one included: less than 1 MiB, or the rest of the upload, in 10 minutes ends the session. Node has no body timeout here.
- **Never read a whole body into memory before checking it.** Chunks stream into files under `DATA_DIR/tmp/chunks/` with the limits checked per read, and are appended in index order, never concurrently.
- **Every request that opens a session counts for the rate limit**, WebSocket upgrades included. Only chunk requests are exempt (`skipsRateLimit()`), and the limits of the session bound those.
- **WebSocket memory:** all sessions of both routes share one `WsBufferMemory`. A full budget pauses the socket, nothing is refused. Every byte taken goes back in `flushChunks` or `close()`. `ws` buffers a message outside that budget, so `WS_MAX_PAYLOAD`, `FRAME_STALL_MS` and `MIN_FRAME_BYTES` bound what an unfinished message or a stream of tiny frames can hold.
- An empty `Origin` on the WebSocket is allowed on purpose, for the CLI and curl.

## Limits

- **Client address:** `getClientIp` reads forwarded headers only with `TRUST_PROXY` and only on a connection from `TRUSTED_PROXIES`. Every limit counts by `toLimitKey`, IPv6 as its /64.
- **Quota** (`middleware/quota.ts`): IPs are HMAC-hashed with a key that lives in memory only and rotates daily. Never write that key to disk, since a database copy would give back every IPv4 address, and never store or log a raw IP.
- **Reservations:** an upload reserves its declared size at the start and ends the reservation exactly one way, `commit()` once stored or `release()` otherwise. Counting only finished uploads lets parallel ones overshoot.
- **`STORAGE_MAX_SIZE`** is checked in the same `reserve()`. Used space is a fresh `SUM(size)`, never a stored counter. The refusal is a `507` with `STORAGE_FULL_MESSAGE`, which the web app recognises by its text. The API exposes one bit, `storageLow`. Never expose used or free space, not rounded either, or anyone could watch how much others upload.
- **Notes** (`middleware/note-quota.ts`) have their own quota and storage limit, apart from files, with the same rules: hashed IPs, one bit `noteStorageLow`, a `507` the web app recognises by its text. A note needs no reservation, since `check()`, the insert and `commit()` run without an `await` in between. Keep it that way.
- **Password lockout** (`lib/password-lockout.ts`): one shared instance for the password, download, note and inbox routes. The password check and the download share the key `file:<id>`. Every route checks the lock again after its last `await` and records the result before the next one, or a burst of parallel guesses gets past it. The inbox counts a wrong token only for a request that exists and has a password, or anyone could lock a requester out.
- **Pairing relay** (`lib/pair-channels.ts`): in memory, no rows. The server checks order, role and exact length of every message and never sees the secret digits. Every route is a JSON POST with a fixed path, so channel numbers and tokens stay out of the request log. The limits per IP and per network and the drain times are explained at their constants. The sender counts wrong codes and runs its deadlines itself, so a malicious relay gets no more guesses than an honest one.
- **Daily request limit** (`lib/request-limit.ts`): per OIDC user or IP, HMAC-hashed, in memory.

## Middleware order and headers

1. `logger`, `secureHeaders`, CORS (health first with `*`, then the allowlist from `BASE_URL` and `CORS_ORIGINS`)
2. `app.onError`, a generic message with `no-store`
3. `/api`: `no-store`, then the rate limiter
4. Service guards, the routes, and last the JSON 404. A route added after it is never reached
5. `/branding/*`, `/assets/*`, the SPA fallback, then the catch-all static handler

- The SPA fallback stays ahead of the catch-all `serveStatic`, or `GET /` misses the placeholders in `index.html`.
- `/assets/*` goes out as one buffer per response (`createAssetHandler`). Streamed, each file takes about 200 ms longer behind a proxy on the same host.
- Each loose CSP directive has a comment with its reason. Widening one means updating the comment, or better, removing the need.
- The Node timeouts at the bottom of `src/index.ts` are tuned for uploads of several hours behind a proxy. Do not clean them up.

## Logging

`console.log`, `warn` and `error` with a bracketed prefix (`[storage]`, `[quota]`, `[oidc]`), no logger abstraction.

Never log secrets, keys, tokens, request bodies, filenames, note content or raw IP addresses. Log an error through `describeError()` from `lib/log-error.ts`, never the object itself: openid-client keeps ID token claims in `cause`, and Drizzle writes query parameters into the message. Errors returned to the client stay generic.

## Tests

`pnpm --filter @skysend/server test`, files in `apps/server/tests/`.

- They run against a real temporary SQLite database, not a mock.
- A new route covers the happy path, a rejected invalid token and the boundary of its Zod schema.
- Security-relevant behavior gets a test that fails against the old code.
- Assert on status codes, bodies and persisted rows, never on log output.
