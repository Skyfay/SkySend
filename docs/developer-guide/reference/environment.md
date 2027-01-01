# Environment Variables Reference

Complete reference of all environment variables, their types, defaults, and validation rules.

## Overview

All environment variables are validated on startup using Zod. Invalid values cause the server to fail with a descriptive error message. None of the variables are strictly required - all have sensible defaults for local development. For Docker deployments, `DATA_DIR` and `UPLOADS_DIR` are set automatically in the image.

::: warning v3.0.0 Breaking Change
`DEFAULT_THEME` now selects the visual theme (`graphite`, `aurora`, `midnight`). The color scheme moved to `DEFAULT_COLOR_SCHEME`. The old values `dark`, `light` and `system` in `DEFAULT_THEME` stop the server on startup with a message that names the replacement. See the migration table below.
:::

### Migration from v2.x

| Before (v2) | Since v3 |
| --- | --- |
| `DEFAULT_THEME=dark` | `DEFAULT_COLOR_SCHEME=dark` |
| `DEFAULT_THEME=light` | `DEFAULT_COLOR_SCHEME=light` |
| `DEFAULT_THEME=system` | `DEFAULT_COLOR_SCHEME=system`, or leave both unset |

`DEFAULT_THEME` can then be left unset for the default `graphite`, or set to `aurora` or `midnight`.

::: warning v2.0.0 Breaking Change
All file-related variables have been renamed with a `FILE_` prefix (e.g. `MAX_FILE_SIZE` -> `FILE_MAX_SIZE`). Old names are no longer supported. See the migration table below.
:::

### Migration from v1.x

| Old Name (v1) | New Name (v2) |
| --- | --- |
| `MAX_FILE_SIZE` | `FILE_MAX_SIZE` |
| `MAX_FILES_PER_UPLOAD` | `FILE_MAX_FILES_PER_UPLOAD` |
| `EXPIRE_OPTIONS_SEC` | `FILE_EXPIRE_OPTIONS_SEC` |
| `DEFAULT_EXPIRE_SEC` | `FILE_DEFAULT_EXPIRE_SEC` |
| `DOWNLOAD_OPTIONS` | `FILE_DOWNLOAD_OPTIONS` |
| `DEFAULT_DOWNLOAD` | `FILE_DEFAULT_DOWNLOAD` |
| `UPLOAD_QUOTA_BYTES` | `FILE_UPLOAD_QUOTA_BYTES` |
| `UPLOAD_QUOTA_WINDOW` | `FILE_UPLOAD_QUOTA_WINDOW` |

## Variables

### PORT

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `3000` |
| Range | 1 - 65535 |
| Description | Server listening port |

### HOST

| Property | Value |
| --- | --- |
| Required | No |
| Type | String |
| Default | `0.0.0.0` |
| Description | Server bind address |

### BASE_URL

| Property | Value |
| --- | --- |
| Required | **Yes** |
| Type | URL |
| Default | - |
| Description | Public URL of the instance. Trailing slashes are stripped automatically. |

### DATA_DIR

| Property | Value |
| --- | --- |
| Required | No |
| Type | String (path) |
| Default | `./data` |
| Description | Directory for the database. The SQLite DB is stored at `DATA_DIR/db/skysend.db`. |

### UPLOADS_DIR

| Property | Value |
| --- | --- |
| Required | No |
| Type | String (path) |
| Default | `DATA_DIR/uploads` |
| Description | Directory for encrypted upload files. Falls back to `DATA_DIR/uploads` if not set. In Docker, defaults to `/uploads` for separate volume mounting. |

### BRANDING_DIR

| Property | Value |
| --- | --- |
| Required | No |
| Type | String (path) |
| Default | `DATA_DIR/branding` |
| Description | Directory for operator-supplied branding assets. Its contents are served under `/branding/`, restricted to image extensions (`.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.ico`, `.avif`). The directory is created on startup. Symlinks pointing outside it are not followed. |

### FILE_MAX_SIZE

| Property | Value |
| --- | --- |
| Required | No |
| Type | Byte size string |
| Default | `2GB` |
| Description | Maximum upload size. Supports: `B`, `KB`, `MB`, `GB` |

### FILE_MAX_FILES_PER_UPLOAD

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `200` |
| Range | >= 1 |
| Description | Maximum files per multi-file upload |

### FILE_EXPIRE_OPTIONS_SEC

| Property | Value |
| --- | --- |
| Required | No |
| Type | Comma-separated integers |
| Default | `300,3600,86400,604800` |
| Description | Selectable expiry times in seconds for file uploads |

### FILE_DEFAULT_EXPIRE_SEC

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `86400` |
| Validation | Must be one of `FILE_EXPIRE_OPTIONS_SEC` |
| Description | Default expiry time for file uploads |

### FILE_DOWNLOAD_OPTIONS

| Property | Value |
| --- | --- |
| Required | No |
| Type | Comma-separated integers |
| Default | `1,2,3,4,5,10,20,50,100` |
| Description | Selectable download limits for file uploads |

### FILE_DEFAULT_DOWNLOAD

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `1` |
| Validation | Must be one of `FILE_DOWNLOAD_OPTIONS` |
| Description | Default download limit for file uploads |

### FILE_UPLOAD_QUOTA_BYTES

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer (bytes) or byte size string |
| Default | `0` (disabled) |
| Description | Maximum upload volume per user per window. `0` disables quotas. Supports raw bytes or units: `B`, `KB`, `MB`, `GB` |

### FILE_UPLOAD_QUOTA_WINDOW

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer (seconds) |
| Default | `86400` |
| Description | Quota time window for file upload quotas |

### FILE_UPLOAD_CONCURRENT_CHUNKS

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `3` |
| Range | 1 - 20 |
| Description | Number of parallel chunk uploads per session. Increase to improve upload speed in Chromium browsers through HTTP/2 reverse proxies. The value is exposed via `/api/config` and read by the client upload worker |

### FILE_UPLOAD_SPEED_LIMIT

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer (bytes/s) or byte size string |
| Default | `0` (unlimited) |
| Description | Maximum upload throughput per session. `0` disables the limit. Supports raw bytes or units: `B`, `KB`, `MB`, `GB` (e.g. `100MB` for 100 MB/s). The server delays chunk responses to enforce the limit |

### FILE_UPLOAD_WS

| Property | Value |
| --- | --- |
| Required | No |
| Type | Boolean |
| Default | `true` |
| Description | Enable the WebSocket upload transport at `/api/upload/ws`. Clients prefer WebSocket and fall back to HTTP chunked uploads automatically if the handshake fails. Set to `false` to disable the endpoint entirely |

### FILE_UPLOAD_WS_MAX_BUFFER

| Property | Value |
| --- | --- |
| Required | No |
| Type | Byte size string |
| Default | `16MB` |
| Minimum | `1MB` |
| Description | Maximum bytes the server buffers in memory per WebSocket upload session before aborting it with close code `1009`. Only relevant when the storage backend falls behind the incoming frame rate |

### FILE_UPLOAD_WS_MEMORY_LIMIT

| Property | Value |
| --- | --- |
| Required | No |
| Type | Byte size string |
| Default | A quarter of the memory the server may use, at most `256MB` |
| Minimum | `1MB` |
| Description | Most bytes all WebSocket uploads together hold in buffers and writes on their way to storage, normal uploads and uploads into a file request alike. A session that receives a frame while the total is above the limit pauses its socket, and the next write that frees room resumes the waiting sessions, the longest waiting first, once the total is below three quarters of the limit. Nothing is refused, so many uploads at once, from one address or from many, slow down instead of running the server out of memory (GHSA-rmc2-p8pp-4vmh). A session paused by the server is not ended by the progress timeout. The memory the server may use is the limit of its container (`process.constrainedMemory()`), else the RAM of the machine, and `256MB` when neither is known. A larger limit only helps an instance with very many uploads at once on fast storage |

### NOTE_MAX_SIZE

| Property | Value |
| --- | --- |
| Required | No |
| Type | Byte size string |
| Default | `1MB` |
| Description | Maximum plaintext note size before encryption. Supports: `B`, `KB`, `MB`, `GB` |

### NOTE_UPLOAD_QUOTA_BYTES

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer (bytes) or byte size string |
| Default | `0` (disabled) |
| Description | Maximum volume of notes per user per window, counted apart from files. Counts the ciphertext, at least 1 KB per note. `0` disables the quota |

### NOTE_UPLOAD_QUOTA_WINDOW

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer (seconds) |
| Default | `86400` |
| Description | Quota time window for the note quota |

### NOTE_STORAGE_MAX_SIZE

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer (bytes) or byte size string |
| Default | `10GB` |
| Description | Most bytes all notes together may take in the database, 1 KB per note for its row included. A note that does not fit is refused with `507`. `/api/config` reports only `noteStorageLow`. `0` disables the limit |

### NOTE_EXPIRE_OPTIONS_SEC

| Property | Value |
| --- | --- |
| Required | No |
| Type | Comma-separated integers |
| Default | `300,3600,86400,604800` |
| Description | Selectable expiry times in seconds for notes |

### NOTE_DEFAULT_EXPIRE_SEC

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `86400` |
| Validation | Must be one of `NOTE_EXPIRE_OPTIONS_SEC` |
| Description | Default expiry time for notes |

### NOTE_VIEW_OPTIONS

| Property | Value |
| --- | --- |
| Required | No |
| Type | Comma-separated integers |
| Default | `0,1,2,3,5,10,20,50,100` |
| Description | Selectable view limits for notes. `0` means unlimited views (the note expires only by time). |

### NOTE_DEFAULT_VIEWS

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `0` |
| Validation | Must be one of `NOTE_VIEW_OPTIONS` |
| Description | Default view limit for notes. `0` means unlimited views (expires only by time). `1` means burn-after-reading. |

### FILE_REQUEST_EXPIRE_OPTIONS_SEC

| Property | Value |
| --- | --- |
| Required | No |
| Type | Comma-separated integers |
| Default | `86400,259200,604800` |
| Description | How long a file request takes uploads, as options for the requester. |

### FILE_REQUEST_DEFAULT_EXPIRE_SEC

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `259200` |
| Description | Default for new file requests. Must be one of `FILE_REQUEST_EXPIRE_OPTIONS_SEC`. |

### FILE_REQUEST_UPLOAD_OPTIONS

| Property | Value |
| --- | --- |
| Required | No |
| Type | Comma-separated integers |
| Default | `1,2,3,5,10,20,50,100` |
| Range | Each `1` to `1000` |
| Description | How many uploads a file request takes, as options for the requester. A request for files and a note counts submissions with them, which take two uploads each, so the server accepts an option or twice an option. |

### FILE_REQUEST_DEFAULT_UPLOADS

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `10` |
| Description | Default for new file requests. Must be one of `FILE_REQUEST_UPLOAD_OPTIONS`. |

### FILE_REQUEST_MAX_SIZE

| Property | Value |
| --- | --- |
| Required | No |
| Type | Byte size |
| Default | `FILE_MAX_SIZE` |
| Description | Most bytes one upload into a file request may have. Supports units: `B`, `KB`, `MB`, `GB`. Must not exceed `FILE_MAX_SIZE`. |

### FILE_REQUEST_RETENTION_SEC

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `604800` |
| Description | How long an uploaded file stays in the inbox after it arrived. |

### FILE_REQUEST_DOWNLOAD_OPTIONS

| Property | Value |
| --- | --- |
| Required | No |
| Type | Comma-separated integers |
| Default | `1,2,3,5,10,20` |
| Range | Each `1` to `100` |
| Description | How often the requester can download each upload of a file request, as options chosen per request. |

### FILE_REQUEST_DEFAULT_DOWNLOADS

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `5` |
| Description | Default for new file requests. Must be one of `FILE_REQUEST_DOWNLOAD_OPTIONS`. |

### FILE_REQUEST_DAILY_LIMIT

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `0` |
| Description | New file requests per day and person, counted by OIDC user when `OIDC_PROTECT_REQUESTS` puts creating behind the login, and by HMAC-hashed IP otherwise. The day starts with the first request of that user or IP. `0`, the default, turns the limit off. In memory, a restart resets it. Behind a reverse proxy, `TRUST_PROXY` has to be on, or every user counts as the proxy's IP. A public instance should set it, for example to `100`, together with `FILE_UPLOAD_QUOTA_BYTES`. |

### FILE_REQUEST_P256

| Property | Value |
| --- | --- |
| Required | No |
| Type | Enum |
| Default | `accept` |
| Allowed values | `accept`, `existing`, `off` |
| Description | File requests of the P-256 suite, see [suites](/developer-guide/crypto/file-requests#suites). `accept` takes new ones and opens those that are there. `existing` refuses to create one with `400`. `off` also answers `410` to senders and to reading the inbox. Closing and deleting always work. |

### ENABLED_SERVICES

| Property | Value |
| --- | --- |
| Required | No |
| Type | Comma-separated list |
| Default | `file,note,request` |
| Allowed values | `file`, `note`, `request` |
| Validation | At least one service must be enabled |
| Description | Controls which services are available: `file` for file sharing, `note` for notes, `request` for file requests. Disabled services return HTTP 403 and their UI is hidden. `/api/config` lists `file` and `note` in `enabledServices` and reports file requests as `fileRequestsEnabled`, since older CLI clients accept only the first two in that list. |

### CLEANUP_INTERVAL

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer (seconds) |
| Default | `60` |
| Description | Interval for the automatic cleanup job |

### CUSTOM_TITLE

| Property | Value |
| --- | --- |
| Required | No |
| Type | String |
| Default | `SkySend` |
| Description | Displayed site title |

### RATE_LIMIT_WINDOW

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer (milliseconds) |
| Default | `60000` |
| Description | Rate limit sliding window size |

### RATE_LIMIT_MAX

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `60` |
| Description | Maximum requests per window per IP |

### TRUST_PROXY

| Property | Value |
| --- | --- |
| Required | No |
| Type | Boolean |
| Default | `false` |
| Description | Trust `X-Forwarded-For` / `X-Real-IP` headers from reverse proxy |

### CUSTOM_COLOR

| Property | Value |
| --- | --- |
| Required | No |
| Type | Hex color code |
| Default | - (uses default theme) |
| Validation | Must match 6 hex digits, e.g. `46c89d` (the `#` prefix is optional) |
| Description | Primary brand color for the web UI. Overrides the default primary color on buttons, links, icons, and other accented elements. |

### CUSTOM_LOGO

| Property | Value |
| --- | --- |
| Required | No |
| Type | URL or absolute path |
| Default | - (uses built-in SkySend logo) |
| Validation | Must be an `http(s)` URL or an absolute path starting with a single `/`. Protocol-relative URLs (`//host/logo.png`) are rejected because they point at a foreign origin without being covered by the CSP origin check. |
| Description | Path or URL to a custom logo image displayed in the web app header and as favicon. Place local files in `BRANDING_DIR` (e.g. `<DATA_DIR>/branding/custom-logo.svg`) and reference them as `/branding/custom-logo.svg`. External URLs remain supported: the host then sees each visitor's IP address (but not the opened link, since `Referrer-Policy: no-referrer` is set) and its origin is added to the CSP `img-src`. |

### CUSTOM_OG_IMAGE

| Property | Value |
| --- | --- |
| Required | No |
| Type | URL or absolute path |
| Default | - (uses `CUSTOM_LOGO` if it is PNG, JPEG, WebP, or GIF, otherwise the built-in logo) |
| Validation | Same rules as `CUSTOM_LOGO`. A startup warning is logged when the file is not PNG, JPEG, WebP, or GIF. |
| Description | Image used for `og:image` and `twitter:image` in link previews. Injected into `index.html` at runtime as an absolute URL resolved against `BASE_URL`. When unset and `CUSTOM_LOGO` is an SVG or another unsupported format, both image tags are omitted. |

### CUSTOM_OG_IMAGE_STYLE

| Property | Value |
| --- | --- |
| Required | No |
| Type | Enum |
| Default | `logo` |
| Validation | One of `logo`, `banner` |
| Description | Sets `twitter:card`. `logo` renders `summary` (small square image), `banner` renders `summary_large_image` (large image above the text). Only X and Discord read this tag. |

### CUSTOM_PRIVACY

| Property | Value |
| --- | --- |
| Required | No |
| Type | URL |
| Default | - (not shown in footer) |
| Validation | Must be a valid URL (`https://...`) |
| Description | URL to your privacy policy page. When set, a "Privacy Policy" link is displayed in the footer. |

### CUSTOM_LEGAL

| Property | Value |
| --- | --- |
| Required | No |
| Type | URL |
| Default | - (not shown in footer) |
| Validation | Must be a valid URL (`https://...`) |
| Description | URL to your legal notice / impressum page. When set, a "Legal Notice" link is displayed in the footer. |

### CUSTOM_LINK_URL

| Property | Value |
| --- | --- |
| Required | No |
| Type | URL |
| Default | - (not shown in footer) |
| Validation | Must be a valid URL (`https://...`) |
| Description | URL for a custom footer link. Must be used together with `CUSTOM_LINK_NAME`. |

### CUSTOM_LINK_NAME

| Property | Value |
| --- | --- |
| Required | No |
| Type | String |
| Default | - |
| Validation | Max 50 characters |
| Description | Display text for the custom footer link defined by `CUSTOM_LINK_URL`. Both variables must be set for the link to appear. |

### CUSTOM_REPORT_URL

| Property | Value |
| --- | --- |
| Required | No |
| Type | URL |
| Default | - (not shown in footer) |
| Validation | Must be a valid URL (`https://...`) |
| Description | URL to a report or abuse page. When set, a "Report" link is displayed in the footer. |

### CUSTOM_IOS_APP_BANNER

| Property | Value |
| --- | --- |
| Required | No |
| Type | Boolean |
| Default | `true` |
| Description | Adds the Smart App Banner of Apple to the home page and to "How it works", so Safari on an iPhone or iPad offers the SkySend app. The page of a link never gets it. The server only writes the tag with the ID of the app and contacts nobody. Safari itself loads the name and the icon of the app, presumably from Apple. `false` removes the banner. |

### CUSTOM_APP_BUTTON

| Property | Value |
| --- | --- |
| Required | No |
| Type | Boolean |
| Default | `true` |
| Description | Shows "Open in the app" on the page of a file or note, on phones and tablets only. The page opens `skysend://?link=<link>` on iOS and an intent for the app `app.skysend` with the same content on Android, so the link with its key goes straight to the app on the device. `/api/config` reports it as `appButton`. `false` removes the button. |

### DEFAULT_THEME

| Property | Value |
| --- | --- |
| Required | No |
| Type | Enum |
| Default | `graphite` |
| Validation | One of `graphite`, `aurora`, `midnight`. Before v3 this variable held the color scheme, so `dark`, `light` and `system` fail with a message that points to `DEFAULT_COLOR_SCHEME`. |
| Description | Visual theme of the web UI. The server writes it into `index.html` as `data-theme`, so it applies before the first paint. |

### DEFAULT_COLOR_SCHEME

| Property | Value |
| --- | --- |
| Required | No |
| Type | Enum |
| Default | `system` |
| Validation | One of `dark`, `light`, `system` |
| Description | Color scheme for visitors who have not picked one. A choice made in the UI is stored in the browser and wins over this default. |

### STORAGE_BACKEND

| Property | Value |
| --- | --- |
| Required | No |
| Type | Enum |
| Default | `filesystem` |
| Allowed values | `filesystem`, `s3` |
| Description | Storage backend for encrypted upload files. `filesystem` stores files on the local disk. `s3` uses S3-compatible object storage with presigned download URLs. |

### S3_BUCKET

| Property | Value |
| --- | --- |
| Required | When `STORAGE_BACKEND=s3` |
| Type | String |
| Default | - |
| Description | S3 bucket name for upload storage |

### S3_REGION

| Property | Value |
| --- | --- |
| Required | When `STORAGE_BACKEND=s3` |
| Type | String |
| Default | - |
| Description | S3 region (e.g. `eu-central-1`, `auto` for R2) |

### S3_ENDPOINT

| Property | Value |
| --- | --- |
| Required | No (required for non-AWS providers) |
| Type | URL |
| Default | - (uses AWS S3 default) |
| Validation | Must be a valid URL |
| Description | Custom S3 endpoint for non-AWS providers. Examples: `https://<id>.r2.cloudflarestorage.com` (R2), `https://fsn1.your-objectstorage.com` (Hetzner), `https://minio.example.com:9000` (MinIO) |

### S3_ACCESS_KEY

| Property | Value |
| --- | --- |
| Required | When `STORAGE_BACKEND=s3` |
| Type | String |
| Default | - |
| Description | S3 access key ID |

### S3_SECRET_KEY

| Property | Value |
| --- | --- |
| Required | When `STORAGE_BACKEND=s3` |
| Type | String |
| Default | - |
| Description | S3 secret access key |

### S3_FORCE_PATH_STYLE

| Property | Value |
| --- | --- |
| Required | No |
| Type | Boolean |
| Default | `false` |
| Description | Use path-style URLs (`https://endpoint/bucket/key`) instead of virtual-hosted-style (`https://bucket.endpoint/key`). Required for MinIO, Garage, and some self-hosted S3 providers. |

### S3_PRESIGNED_EXPIRY

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer (seconds) |
| Default | `60` |
| Minimum | `1` |
| Maximum | `900` |
| Description | TTL for presigned download URLs. S3 validates the signature only at the start of the download - a download that starts within the TTL will complete even if it takes longer. A URL can be fetched any number of times within its TTL, so the download limit of an upload holds only up to that window. The TTL is cut to the remaining lifetime of the upload, so a URL never outlives it. |

### S3_PART_SIZE

| Property | Value |
| --- | --- |
| Required | No |
| Type | Byte size (e.g. `8MB`, `25MB`) |
| Default | `8MB` |
| Minimum | `5MB` |
| Maximum | `5GB` |
| Description | Size of each S3 multipart upload part. The server frees the memory of a part only once the bucket has stored all of it, so the sender moves on in steps of one part: smaller parts keep an upload steadier and use less memory, larger ones take fewer requests. An upload whose declared size would need more than 10,000 parts, the most S3 accepts, uses larger parts on its own. An upload that fits into one part is stored with a single request. The S3 protocol requires at least 5MB per part (except the final part). A server holds up to `S3_CONCURRENCY` + 2 parts per upload in memory, see `S3_MEMORY_LIMIT` for what moves to disk. |

### S3_CONCURRENCY

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `8` |
| Range | 1-16 |
| Description | Number of S3 multipart upload parts uploaded in parallel per upload. Higher values improve throughput by overlapping network transfers, which matters most on a connection with a long round trip to the bucket, but increase memory and bandwidth usage. |

### S3_MEMORY_LIMIT

| Property | Value |
| --- | --- |
| Required | No |
| Type | Byte size (e.g. `256MB`, `1GB`) |
| Default | A quarter of the memory the server may use, at most `256MB` |
| Minimum | `5MB` |
| Description | Most bytes all uploads to S3 together hold in parts that are on their way to the bucket. A part is held in memory until the bucket has stored it, so without a limit every upload that is faster than the link to the bucket adds up to `S3_CONCURRENCY` parts, and enough of them at once run a small server out of memory. When the limit is reached, the next part of any upload waits until another one is stored, in the order they asked, and the senders slow down through the usual backpressure. A larger limit does not make uploads faster once the link to the bucket is busy: `256MB` lets four uploads send all their parts at once. The default is a quarter of the memory the server may use, like for `FILE_UPLOAD_WS_MEMORY_LIMIT`, since the two add up for an upload over WebSocket to S3. The WebSocket buffer of an upload counts against `FILE_UPLOAD_WS_MEMORY_LIMIT`. Parts that are still filling up, at most two per upload, may hold half of the limit again in memory. Once that is used up, the part an upload is filling moves into a file under `DATA_DIR/tmp/s3-parts/` and fills up there, so many uploads that each stop short of a part cannot fill the memory of the server. Nothing waits for that room and nothing is refused. A part filled on disk costs some CPU for the copies through the file, which a server with room to spare never pays. With two or more cores that cost was not measurable even at 256 uploads at once, with one core it was, see [Many Simultaneous Uploads](/user-guide/configuration/s3#many-simultaneous-uploads) for the values to set there. A part larger than the limit still goes out when no other part is on its way. |

### PUID

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `1001` |
| Docker only | Yes |
| Description | User ID the container process runs as. Handled by the entrypoint script. |

### PGID

| Property | Value |
| --- | --- |
| Required | No |
| Type | Integer |
| Default | `1001` |
| Docker only | Yes |
| Description | Group ID the container process runs as. Handled by the entrypoint script. |

## Validation Rules

- `ENABLED_SERVICES` must contain at least one of `file`, `note` or `request`
- `FILE_REQUEST_DEFAULT_EXPIRE_SEC` must be included in `FILE_REQUEST_EXPIRE_OPTIONS_SEC` (only validated when request service is enabled)
- `FILE_REQUEST_MAX_SIZE` must not exceed `FILE_MAX_SIZE` (only validated when request service is enabled)
- `FILE_DEFAULT_EXPIRE_SEC` must be included in `FILE_EXPIRE_OPTIONS_SEC` (only validated when file service is enabled)
- `FILE_DEFAULT_DOWNLOAD` must be included in `FILE_DOWNLOAD_OPTIONS` (only validated when file service is enabled)
- `NOTE_DEFAULT_EXPIRE_SEC` must be included in `NOTE_EXPIRE_OPTIONS_SEC` (only validated when note service is enabled)
- `NOTE_DEFAULT_VIEWS` must be included in `NOTE_VIEW_OPTIONS` (only validated when note service is enabled)
- When `STORAGE_BACKEND=s3`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, and `S3_SECRET_KEY` are required
- `S3_ENDPOINT` must be a valid URL when set
- `PORT` must be between 1 and 65535
- `FILE_MAX_SIZE` must be a valid byte size string with a recognized unit
- `NOTE_MAX_SIZE` must be a valid byte size string with a recognized unit
- `BASE_URL` must be a valid URL
- `CUSTOM_COLOR` must be a 6-digit hex color code (with or without `#` prefix)
- `CUSTOM_LOGO` must be an `http(s)` URL or an absolute path starting with a single `/`
- `CUSTOM_OG_IMAGE` must be an `http(s)` URL or an absolute path starting with a single `/`
- `CUSTOM_OG_IMAGE_STYLE` must be one of `logo` or `banner`
- `CUSTOM_PRIVACY` must be a valid URL
- `CUSTOM_LEGAL` must be a valid URL
- `CUSTOM_LINK_URL` must be a valid URL
- `CUSTOM_LINK_NAME` must be at most 50 characters
- `CUSTOM_REPORT_URL` must be a valid URL
