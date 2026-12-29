# Architecture

SkySend follows a simple client-server architecture with end-to-end encryption.

## High-Level Architecture

```
+-------------------+          +-------------------+          +-------------------+
|    Browser (SPA)  |  HTTPS   |   Hono Server     |          |   S3 / Filesystem |
|                   | <------> |                   | <------> |                   |
|  React + Crypto   |          |  REST API         |          |  Encrypted Blobs  |
|  Streaming zip    |   or     |  SQLite (Drizzle) |          |                   |
|  IndexedDB        | <------> |  Storage Adapter  |          |                   |
+-------------------+  S3 URL  +-------------------+          +-------------------+
                                        ^
+-------------------+                   |
|    CLI Client     |  HTTPS / WS       |
|                   | ------------------+
|  Commander.js     |
|  Crypto + fflate  |
|  Bun compile      |
+-------------------+
```

The browser and CLI client both handle all cryptographic operations. The server stores encrypted blobs and metadata without any knowledge of the plaintext content.

When using S3 storage, downloads bypass the server via presigned URLs - the client fetches the encrypted blob directly from S3 after the server has verified auth and counted the download. A presigned URL works any number of times until it expires, so on S3 the download count counts the URLs the server hands out, not the fetches from the bucket. The URL lives for `S3_PRESIGNED_EXPIRY` seconds (default 60, at most 900) and never past the expiry of the upload, which keeps that window small. Whoever holds such a URL still gets only ciphertext, since the key stays in the link fragment.

## Upload Flow

SkySend supports two upload transports. The WebSocket transport is the primary path (lower overhead, single persistent connection). If the WebSocket handshake fails (proxy blocks upgrade, server has `FILE_UPLOAD_WS=false`, timeout), the client falls back to HTTP chunked uploads automatically. Both transports carry identical ciphertext - encryption happens before the transport decision.

### WebSocket Transport (Primary)

```
Client                                          Server
------                                          ------
1. Generate secret (32 bytes)
2. Derive fileKey, metaKey, authKey (HKDF)
3. Compute authToken, ownerToken
4. If multi-file: zip, written while step 7 reads it
5. WS connect /api/upload/ws -------->  Validate Origin header
6. Send JSON { type: "init",            Validate headers (shared schema)
     headers: auth, salt, limits }       Reserve quota
                                         Create empty storage entry
                                  <----  { type: "ready", id }
7. Encrypt payload (streaming AES-256-GCM)
   Send binary frames (256 KB each)     Buffer + flush to storage (4 MB)
   Client-side backpressure via          Verify bytes <= contentLength
   bufferedAmount high/low water
   Client-side speed limit throttle
   ...
8. Send JSON { type: "finalize" } --->  Verify total bytes == contentLength
                                         Flush remaining buffer
                                         Create DB record
                                         Commit quota reservation
                                  <----  { type: "done", id }
                                         Close 1000
9. Encrypt metadata (names, types)
10. POST /api/meta/:id ------------->  Store encrypted metadata
                                 <---- 200 OK
11. Build share link: baseUrl/#secret
12. Store in IndexedDB (local history)
```

Speed limiting for WebSocket uploads is enforced client-side. The server exposes `FILE_UPLOAD_SPEED_LIMIT` via `/api/config` and the client throttles its frame send rate accordingly. Server-side delays in `onMessage` cannot create backpressure because the `ws` library delivers frames independently of async handler state.

### HTTP Chunked Transport (Fallback)

```
Client                                          Server
------                                          ------
1. Generate secret (32 bytes)
2. Derive fileKey, metaKey, authKey (HKDF)
3. Compute authToken, ownerToken
4. If multi-file: zip, written while step 6 reads it
5. POST /api/upload/init ------------>  Validate headers
   (headers: auth, salt, limits)        Create empty storage entry
                                 <----  Return { id }
6. Encrypt payload (streaming AES-256-GCM)
   Split into 10 MB chunks
7. POST /api/upload/:id/chunk ------>  Buffer + write to storage
   ?index=0  (up to N parallel)        (in-order reassembly)
   ?index=1                      <---- 200 { bytesWritten }
   ?index=2                            Speed limit: delay response
   ...
8. POST /api/upload/:id/finalize -->  Verify total bytes match
   (X-Owner-Token header)             Create DB record
                                 <---- 200 OK
9. Encrypt metadata (names, types)
10. POST /api/meta/:id ------------->  Store encrypted metadata
                                 <---- 200 OK
11. Build share link: baseUrl/#secret
12. Store in IndexedDB (local history)
```

HTTP chunks are uploaded in parallel (up to `FILE_UPLOAD_CONCURRENT_CHUNKS`, default 3) with a chunk index query parameter. The server buffers out-of-order chunks in memory and writes them sequentially to the storage backend. Speed limiting works server-side by delaying the HTTP response - the client waits for the response before sending the next chunk.

## Download Flow

```
Client                                          Server
------                                          ------
1. Parse secret from URL fragment (#)
2. GET /api/info/:id ------------------>  Return upload metadata
                                     <----  { size, salt, hasPassword, ... }
3. Derive keys from secret + salt
4. If password-protected:
   a. Prompt user for password
   b. Derive passwordKey
   c. Recover secret = protectedSecret XOR passwordKey
   d. POST /api/password/:id --------->  Verify auth token
                                     <----  200 OK
5. Decrypt metadata (name, type, etc.)
6. Select download strategy (see below)
7. GET /api/download/:id -------------->  Stream encrypted blob
   (X-Auth-Token header)                   Increment download count
                                     <----  Encrypted stream (filesystem)
                                           OR presigned S3 URL (S3 backend)
8. Decrypt stream (AES-256-GCM ECE)
9. Save to disk via browser mechanism
```

### Download Strategy Selection

SkySend uses a tiered approach to handle large file downloads without exhausting RAM. See [Download Modes](./download-modes.md) for full details.

| Tier | Browsers | Method | RAM Usage |
| --- | --- | --- | --- |
| 1 | All modern browsers except Safari | Service Worker streaming decryption | Low (buffer only) |
| 2 | Chrome, Edge (fallback) | `showSaveFilePicker` API | Zero |
| 3 | Safari default / legacy fallback | Blob in memory | Full file size |

## Note Flow

Notes use the same key derivation and encryption as files, but content is stored in the database instead of the filesystem. A note is made of blocks (text, passwords, code and SSH keys), serialized into a JSON document before it is encrypted. See [Note Format](/developer-guide/crypto/note-format).

### Create Note

```
Client                                          Server
------                                          ------
1. Generate secret (32 bytes)
2. Derive metaKey, authKey (HKDF)
3. Compute authToken, ownerToken
4. Serialize the blocks into the note document
5. Encrypt the document (AES-256-GCM + random IV)
6. POST /api/note ------------------>  Store encrypted content in DB
   (contentType: "blocks")             Create DB record
                                <----  Return { id, expiresAt }
7. Build share link: baseUrl/note/:id#secret
8. Store in IndexedDB (local history)
```

### View Note

```
Client                                          Server
------                                          ------
1. Parse secret from URL fragment (#)
2. GET /api/note/:id ----------------->  Return note info
                                  <----  { salt, contentType, hasPassword, ... }
3. Derive keys from secret + salt
4. If password-protected:
   a. Prompt user for password
   b. Derive passwordKey
   c. Recover secret = protectedSecret XOR passwordKey
   d. POST /api/note/:id/password -->  Verify auth token
                                  <----  200 OK
5. POST /api/note/:id/view ---------->  Increment view count atomically
   (authToken in body)                  Return encrypted content
                                  <----  { encryptedContent, nonce, viewCount }
6. Decrypt content (AES-256-GCM)
7. Read the blocks with readNote(contentType, plaintext)
8. Render each block in a frame of its own
```

### Blocks

| Block | Viewer |
| --- | --- |
| Text (plain) | Whitespace-preserving display |
| Text (Markdown) | Rendered GFM via react-markdown, raw HTML parsed by rehype-raw and filtered by rehype-sanitize with GitHub's allowlist |
| Password | Per-password masked display with reveal and copy |
| Code | Syntax highlighting with line numbers, foldable |
| SSH key | Public key, private key and passphrase sections |

Notes created before v3 have a single content type instead of blocks (`text`, `markdown`, `password`, `code` or `sshkey`). They are read into blocks and shown by the same viewer.

## File Request Flow

A file request reverses the direction of an upload. The requester's browser makes a key pair, keeps the private key sealed in a vault on the server and puts the public key into the upload link. A sender uploads with the same transports as a normal upload, the [WebSocket](#websocket-transport-primary) first and the [HTTP chunked transport](#http-chunked-transport-fallback) as the fallback, into `/api/request/:id/upload/*`. At finalize the sender sends the file secret sealed to that public key. The requester opens the inbox with the inbox link, unseals each file secret and downloads through the same [download tiers](/developer-guide/download-modes) as a normal download.

```
Requester                     Server                         Sender
---------                     ------                         ------
POST /api/request  ------>    vault, tokens, title
                                       <------  GET /api/request/:id (upload token)
                                       <------  init / chunk / finalize
                                                (ciphertext, sealed secret, metadata)
GET /api/inbox/:id ------>    vault + uploads
GET /api/inbox/:id/metadata   encrypted file names
GET /api/inbox/:id/file/:uid  ciphertext
```

Files of a request live in `request_uploads`, apart from `uploads`, so no route of a normal upload can reach them. See [File Requests API](/developer-guide/api/requests) and [File Requests cryptography](/developer-guide/crypto/file-requests).

## Package Dependencies

```
@skysend/crypto       (shared, no dependencies on other packages)
       |
       +-----> @skysend/server  (imports crypto for validation)
       |
       +-----> @skysend/web     (imports crypto for encryption/decryption)
       |
       +-----> @skysend/client  (imports crypto for encryption/decryption)

@skysend/note-format  (note document format, no keys and no crypto)
       |
       +-----> @skysend/web     (writes and reads notes)
       |
       +-----> @skysend/client  (writes and reads notes)

@skysend/transfer     (API client, links, zip, upload, download, notes, requests, on top of crypto)
       |
       +-----> @skysend/web     (upload worker, download, API calls)
       |
       +-----> @skysend/client  (upload and download jobs, API calls)
       |
       +-----> @skysend/server  (contract tests only)

@skysend/cli          (accesses server database directly)
```

The `@skysend/crypto` package is the foundation. It is used by the server (for token validation), the web frontend (for encryption/decryption in the browser), and the CLI client (for encryption/decryption on the command line). `@skysend/note-format` defines what a note holds before it is encrypted, so the web app and the CLI client write and read the same notes. `@skysend/transfer` holds the API client, the links, the zip, the upload and download pipelines, the notes and file requests, so the web app and the CLI send and receive with the same code, see [Transfer Core](/developer-guide/transfer).

## Server Architecture

```
apps/server/src/
  index.ts              # Entry point, middleware, routes, graceful shutdown
  types.ts              # Shared TypeScript types
  routes/
    upload.ts           # POST /api/upload     - HTTP chunked upload (fallback)
    upload-ws.ts        # WS   /api/upload/ws  - WebSocket upload (primary)
    download.ts         # GET  /api/download   - Streaming download
    meta.ts             # POST /api/meta       - Save encrypted metadata
    info.ts             # GET  /api/info       - Public upload info
    password.ts         # POST /api/password   - Verify password
    delete.ts           # DELETE /api/upload    - Delete upload
    exists.ts           # GET  /api/exists     - Check existence
    health.ts           # GET  /api/health     - Health check
    config.ts           # GET  /api/config     - Server limits
    note.ts             # POST /api/note       - Create note
                        # GET  /api/note/:id   - Note info
                        # POST /api/note/:id/view     - View note
                        # POST /api/note/:id/password - Verify password
                        # DELETE /api/note/:id        - Delete note
  middleware/
    auth.ts             # Auth + owner token validation
    rate-limit.ts       # Per-IP sliding window rate limiter
    quota.ts            # HMAC-hashed IP upload quotas
  db/
    schema.ts           # Drizzle ORM schema
    index.ts            # Database connection + pragmas
    migrations/         # SQL migration files
  storage/
    types.ts          # StorageBackend interface (adapter pattern)
    index.ts          # Storage factory (creates filesystem or S3 backend)
    filesystem.ts     # File read/write/delete with path traversal protection
    s3.ts             # S3-compatible storage (AWS, R2, Hetzner, MinIO, etc.)
  lib/
    config.ts           # Zod-validated environment variables
    cleanup.ts          # Expired upload cleanup job
    upload-validation.ts # Shared upload header validation (HTTP + WS)
```

## Frontend Architecture

```
apps/web/src/
  main.tsx              # Entry point
  App.tsx               # React Router setup
  pages/
    Upload.tsx          # Main page (tabs: File, Note)
    Download.tsx        # Download page (/file/:id)
    NoteView.tsx        # Note view page (/note/:id)
    MyUploads.tsx       # Upload management dashboard
    HowItWorks.tsx      # How the encryption works
    NotFound.tsx        # 404 page
  components/
    UploadZone.tsx      # File selection by drag & drop, picker or paste
    UploadProgress.tsx  # Upload progress indicator
    ShareOptions.tsx    # Expiry, download or view limit, password
    ShareLink.tsx       # Share link display + copy
    DownloadCard.tsx    # Download UI
    PasswordPrompt.tsx  # Password input dialog
    UploadCard.tsx      # Upload card in My Links
    NoteComposer.tsx    # Note tab: block cards, block list, share options
    BlockEditorFrame.tsx # Frame with move and remove controls around a block editor
    TextBlockEditor.tsx # Text block (plain or Markdown)
    PasswordBlockEditor.tsx # Password block (several entries, generator)
    CodeBlockEditor.tsx # Code block (title, language)
    SshKeyBlockEditor.tsx # SSH key block (generate or paste)
    NoteBlocks.tsx      # Renders the blocks of a received note
    NoteCard.tsx        # Note card in My Links
    PasswordGenerator.tsx # Password generator with entropy display
    ui/                 # Shadcn UI components
  hooks/
    useUpload.ts        # Upload logic (encrypt + stream)
    useDownload.ts      # Download logic (tier selection + decrypt)
    useNoteUpload.ts    # Note upload: serialize, then createEncryptedNote of @skysend/transfer
    useNoteView.ts      # Note view: openNote of @skysend/transfer, password and view state
    useUploadHistory.ts # IndexedDB upload history
    useNoteHistory.ts   # IndexedDB note history
    useServerConfig.tsx # Fetch server config
    useColorScheme.tsx  # Dark/light mode
  lib/
    api.ts              # The API client of @skysend/transfer, bound to the page's origin
    note-editor.ts      # Draft blocks, empty blocks, blocks to send
    highlight.ts        # Code highlighting, sanitized with DOMPurify
    download-tiers.ts   # The four download tiers, tried in order
    sw-download.ts      # Tier 1: registers the download Service Worker and drives it
    opfs-file.ts        # Tier 3: decrypted file written to OPFS, then handed over
    opfs-file-worker.ts # Web Worker: OPFS writes through a sync access handle
    upload-store.ts     # IndexedDB operations
    upload-worker.ts    # Web Worker around uploadEncrypted of @skysend/transfer
    archive.ts          # Metadata of several Files, named by their relative path
    toast.tsx           # Toast helpers on top of Sonner
    utils.ts            # Utility functions
  i18n/
    index.ts            # i18next setup with auto-detection
    en.json             # English translations
    de.json             # German translations
    es.json             # Spanish translations
    fr.json             # French translations
    fi.json             # Finnish translations
    sv.json             # Swedish translations
    nb.json             # Norwegian translations
    nl.json             # Dutch translations
    it.json             # Italian translations
    pl.json             # Polish translations
    pt-BR.json          # Brazilian Portuguese translations
    zh.json             # Chinese translations
    zh-TW.json          # Traditional Chinese translations
    ja.json             # Japanese translations
    ru.json             # Russian translations
    uk.json             # Ukrainian translations
```

The Service Worker for streaming ECE decryption, `download-sw.js`, lives in `apps/web/public/`.

## CLI Client Architecture

```
apps/client/src/
  index.ts              # Entry point (Commander.js program)
  commands/
    upload.ts           # skysend upload - file upload with E2E encryption
    download.ts         # skysend download - file download and decryption
    note.ts             # skysend note - create encrypted notes
    note-view.ts        # skysend note:view - view encrypted notes
    inbox.ts            # skysend inbox - list and save the inbox of a file request
    config.ts           # skysend config - manage client configuration
    delete.ts           # skysend delete - delete uploads/notes
    update.ts           # skysend update - self-update from GitHub Releases
  lib/
    api.ts              # apiFor(server): the API client of @skysend/transfer
    upload-job.ts       # One upload for command and TUI: files, folders, zip, transport
    download-job.ts     # One download: link, password, checked decryption, .part file
    inbox-job.ts        # The inbox of a file request: open, save, read notes, delete
    instances.ts        # Public instances from instances.skysend.app
    clipboard.ts        # Copy with a system tool and OSC 52
    paths.ts            # ~ and pasted or dropped paths
    auth.ts             # Argon2id through hash-wasm
    config.ts           # Config file management (~/.config/skysend/)
    errors.ts           # ApiError class
    note.ts             # Notes of one block, legacy fallback for older servers
    progress.ts         # Terminal progress bar, formatting, password prompt
```

The CLI client uses the same `@skysend/crypto` library and the same API endpoints as the web frontend. Key differences:

- **Argon2id**: Uses `hash-wasm` (pure WASM) instead of the browser WASM loader
- **Transport**: WebSocket primary with HTTP chunked fallback, through the same `uploadEncrypted` as the web app, with the OIDC token in the WebSocket handshake
- **Files**: Read with `fs.openAsBlob` while they upload, several files and folders packed into a zip on the way, so memory stays flat whatever the size
- **Interactive mode**: An Ink app in `src/tui/` in which every screen is one form of rows with one cursor
- **Storage**: Writes directly to the filesystem instead of browser download mechanisms
- **Distribution**: Compiled to a single binary with [Bun](https://bun.sh/) for each target platform

## Data Storage

### Server-Side

- **SQLite database** (`data/db/skysend.db`) - Upload metadata, tokens, encrypted metadata, and encrypted note content
- **Filesystem** (`data/uploads/`) - Encrypted file blobs, one file per upload (`<uuid>.bin`). Used when `STORAGE_BACKEND=filesystem` (default).
- **S3-compatible storage** - Encrypted file blobs stored as `<uuid>.bin` objects. Used when `STORAGE_BACKEND=s3`. Downloads use presigned URLs for direct client-to-S3 transfers.
- Notes are stored entirely in the database regardless of storage backend.
- File requests keep their vault, tokens and limits in the database. Files uploaded into a request are blobs like any other upload.

### Client-Side

- **IndexedDB** (`skysend-uploads`) - Local history for the "My Links" page: the uploads and notes shared from this browser, and the file requests made in it
- **URL fragment** (`#secret`) - Encryption key, never stored or sent to server

## Security Layers

1. **Transport**: HTTPS (via reverse proxy)
2. **Encryption**: AES-256-GCM with HKDF-derived keys
3. **Authentication**: HMAC-SHA256 tokens with constant-time comparison
4. **Rate Limiting**: Per-IP sliding window
5. **Quotas**: HMAC-hashed IP with daily key rotation
6. **Cleanup**: Automatic expiry and download limit enforcement
7. **Storage**: Path traversal protection (UUID validation)
