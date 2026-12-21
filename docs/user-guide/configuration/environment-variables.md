# Environment Variables

Complete reference of all environment variables supported by SkySend.

## Server

| Variable          | Required | Default               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| :---------------- | :------: | :-------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`            |    ❌    | `3000`                | Server port (1-65535).                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `HOST`            |    ❌    | `0.0.0.0`             | Server bind address.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `BASE_URL`        |    ✅    | -                     | Public URL of the instance (used for CORS and generated links).                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `DATA_DIR`        |    ❌    | `./data`              | Directory for the database (`DATA_DIR/db/skysend.db`).                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `UPLOADS_DIR`     |    ❌    | `{DATA_DIR}/uploads`  | Directory for encrypted upload files. In Docker, defaults to `/uploads`. It belongs to one instance: SkySend removes every blob in it that its own database does not name and that nobody wrote to for over an hour.                                                                                                                                                                                                                                                                            |
| `BRANDING_DIR`    |    ❌    | `{DATA_DIR}/branding` | Directory for your own branding assets. Its contents are served under `/branding/`. Created automatically on startup.                                                                                                                                                                                                                                                                                                                                                                           |
| `TRUST_PROXY`     |    ❌    | `false`               | Trust `X-Forwarded-For` and `X-Real-IP` headers. Enable when behind a reverse proxy.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `TRUSTED_PROXIES` |    ❌    | _(private networks)_  | Addresses and networks your reverse proxy connects from, comma-separated, like `203.0.113.7,2001:db8::/32`. The headers of `TRUST_PROXY` count only on a connection from one of them. Unset, these are loopback, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, link-local and `fc00::/7`, which covers a proxy on the same host, in Docker, in Kubernetes or in a private network. Set it only when your proxy connects from a public address. A list replaces the default. |
| `CORS_ORIGINS`    |    ❌    | _(empty)_             | Additional CORS origins, comma-separated.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## File

| Variable                        | Required | Default                                  | Description                                                                                                                                                                                                                                                                                                                                                                                                          |
| :------------------------------ | :------: | :--------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FILE_MAX_SIZE`                 |    ❌    | `2GB`                                    | Maximum size of one upload. When several files are sent at once, the client packs them into one encrypted archive, so the limit applies to all files of an upload together, not to each file. Supports units: `B`, `KB`, `MB`, `GB`.                                                                                                                                                                                 |
| `FILE_MAX_FILES_PER_UPLOAD`     |    ❌    | `200`                                    | Maximum number of files per multi-file upload.                                                                                                                                                                                                                                                                                                                                                                       |
| `FILE_EXPIRE_OPTIONS_SEC`       |    ❌    | `300,3600,86400,604800`                  | Comma-separated list of selectable expiry times in seconds.                                                                                                                                                                                                                                                                                                                                                          |
| `FILE_DEFAULT_EXPIRE_SEC`       |    ❌    | `86400`                                  | Default expiry time (must be one of `FILE_EXPIRE_OPTIONS_SEC`).                                                                                                                                                                                                                                                                                                                                                      |
| `FILE_DOWNLOAD_OPTIONS`         |    ❌    | `1,2,3,4,5,10,20,50,100`                 | Comma-separated list of selectable download limits.                                                                                                                                                                                                                                                                                                                                                                  |
| `FILE_DEFAULT_DOWNLOAD`         |    ❌    | `1`                                      | Default download limit (must be one of `FILE_DOWNLOAD_OPTIONS`).                                                                                                                                                                                                                                                                                                                                                     |
| `FILE_UPLOAD_QUOTA_BYTES`       |    ❌    | `0` (unlimited)                          | Maximum file upload volume per user per window. `0` disables the quota. Supports units: `B`, `KB`, `MB`, `GB`.                                                                                                                                                                                                                                                                                                       |
| `FILE_UPLOAD_QUOTA_WINDOW`      |    ❌    | `86400`                                  | Quota time window in seconds (default: 24 hours).                                                                                                                                                                                                                                                                                                                                                                    |
| `FILE_UPLOAD_CONCURRENT_CHUNKS` |    ❌    | `3`                                      | Number of parallel chunk uploads per session (1-20). Increase to improve upload speed in Chromium browsers (Chrome, Edge, Brave) through HTTP/2 reverse proxies.                                                                                                                                                                                                                                                     |
| `FILE_UPLOAD_SPEED_LIMIT`       |    ❌    | `0` (unlimited)                          | Maximum upload speed per session in bytes per second. `0` disables the limit. Supports units: `B`, `KB`, `MB`, `GB` (e.g. `100MB` for 100 MB/s).                                                                                                                                                                                                                                                                     |
| `FILE_UPLOAD_WS`                |    ❌    | `true`                                   | Enable the WebSocket upload transport. Uploads are streamed over a single persistent connection, bypassing HTTP/2 multiplexing bottlenecks in reverse proxies (Traefik, Nginx) and significantly improving upload speed in Chromium browsers. Clients automatically fall back to HTTP chunked uploads when the WebSocket handshake fails. Set to `false` in environments where WebSockets are blocked or terminated. |
| `FILE_UPLOAD_WS_MAX_BUFFER`     |    ❌    | `16MB`                                   | Maximum bytes the server may buffer per WebSocket upload session before aborting it. Only relevant when the storage backend cannot keep up with the incoming frame rate. Supports units: `B`, `KB`, `MB`, `GB`. Minimum `1MB`.                                                                                                                                                                                       |
| `FILE_UPLOAD_WS_MEMORY_LIMIT`   |    ❌    | a quarter of the memory, at most `256MB` | Most memory all WebSocket uploads together, those into a [file request](/user-guide/file-requests) included, hold in buffers on their way to storage. When it is reached, the uploads that send next wait and slow down, instead of the server running out of memory. The default is a quarter of the memory the server may use, the limit of its container if it runs in one, and at most `256MB`. Minimum `1MB`.   |

The default expiry options translate to:

- 5 minutes (`300`)
- 1 hour (`3600`)
- 1 day (`86400`) - default
- 7 days (`604800`)

::: info Privacy-Preserving Quotas
Upload quotas use HMAC-SHA256 hashed IPs with a daily rotating key that lives in memory only. No plaintext IP addresses are stored, and neither is the key. The hash key rotates every 24 hours, making it impossible to correlate users across days. A restart starts every quota afresh.
:::

## Notes

| Variable                  | Required | Default                  | Description                                                                                                                         |
| :------------------------ | :------: | :----------------------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| `NOTE_MAX_SIZE`           |    ❌    | `1MB`                    | Maximum note content size. Supports units: `B`, `KB`, `MB`, `GB`.                                                                   |
| `NOTE_EXPIRE_OPTIONS_SEC` |    ❌    | `300,3600,86400,604800`  | Comma-separated list of selectable expiry times for notes in seconds.                                                               |
| `NOTE_DEFAULT_EXPIRE_SEC` |    ❌    | `86400`                  | Default note expiry time (must be one of `NOTE_EXPIRE_OPTIONS_SEC`).                                                                |
| `NOTE_VIEW_OPTIONS`       |    ❌    | `0,1,2,3,5,10,20,50,100` | Comma-separated list of selectable view limits for notes. Include `0` for an "Unlimited" option.                                    |
| `NOTE_DEFAULT_VIEWS`      |    ❌    | `0`                      | Default view limit for notes (must be one of `NOTE_VIEW_OPTIONS`). `0` means unlimited (the default). `1` means burn-after-reading. |

## File Requests

A file request is a link you send to someone so they can upload files to you, encrypted for you alone. These variables set what a requester can choose.

| Variable                          | Required | Default                | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| :-------------------------------- | :------: | :--------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FILE_REQUEST_EXPIRE_OPTIONS_SEC` |    ❌    | `86400,259200,604800`  | Comma-separated list of how long a request accepts uploads, in seconds.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `FILE_REQUEST_DEFAULT_EXPIRE_SEC` |    ❌    | `259200`               | Default for new requests (must be one of `FILE_REQUEST_EXPIRE_OPTIONS_SEC`).                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `FILE_REQUEST_UPLOAD_OPTIONS`     |    ❌    | `1,2,3,5,10,20,50,100` | How many uploads a request takes, as options for the requester, each from `1` to `1000`. A request for files and a note counts submissions with them, which take two uploads each. What a request asks for is encrypted and the server does not check it, so any request may take up to twice the largest option.                                                                                                                                                                                           |
| `FILE_REQUEST_DEFAULT_UPLOADS`    |    ❌    | `10`                   | Default for new requests. Must be one of `FILE_REQUEST_UPLOAD_OPTIONS`.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `FILE_REQUEST_MAX_SIZE`           |    ❌    | `FILE_MAX_SIZE`        | Most bytes one upload into a request may have. The requester picks a size up to this. Supports units: `B`, `KB`, `MB`, `GB`.                                                                                                                                                                                                                                                                                                                                                                                |
| `FILE_REQUEST_RETENTION_SEC`      |    ❌    | `604800`               | How long an uploaded file stays in the inbox, in seconds.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `FILE_REQUEST_DOWNLOAD_OPTIONS`   |    ❌    | `1,2,3,5,10,20`        | How often the requester can download each upload, as options chosen per request, each from `1` to `100`.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `FILE_REQUEST_DEFAULT_DOWNLOADS`  |    ❌    | `5`                    | Default for new requests. Must be one of `FILE_REQUEST_DOWNLOAD_OPTIONS`.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `FILE_REQUEST_DAILY_LIMIT`        |    ❌    | `0`                    | New requests per day and person, counted by OIDC user when `OIDC_PROTECT_REQUESTS` puts creating behind the login, and by IP otherwise. The day starts with the first request. `0`, the default, turns the limit off. The count lives in memory and resets on restart. The request form shows how many are left. Behind a reverse proxy, set `TRUST_PROXY`, or everyone shares the count of the proxy's IP. A public instance should set it, for example to `100`, together with `FILE_UPLOAD_QUOTA_BYTES`. |

## Services

| Variable                 | Required | Default             | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| :----------------------- | :------: | :------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ENABLED_SERVICES`       |    ❌    | `file,note,request` | Comma-separated list of enabled services: `file` for file sharing, `note` for notes, `request` for file requests. Leave one out to turn it off. Disabled services return HTTP 403 and their UI is hidden. An instance that sets this variable explicitly has to add `request` to offer file requests.                                                                                                                                                                                                                                  |
| `PAIRING_ENABLED`        |    ❌    | `true`              | Device pairing: a share link goes to another device of the same instance through a short code, end-to-end encrypted. Set to `false` to remove the button, the receive page and the `/api/pair` routes. The relay keeps everything in memory and stores nothing. See [Device pairing](../device-pairing.md).                                                                                                                                                                                                                            |
| `PAIRING_CHANNEL_DIGITS` |    ❌    | `3`                 | Digits of the channel number at the start of a pairing code, `2` to `5`. Every code of the instance has the same length: `3` gives codes like `007-8173-5091` and about 800 pairings at the same time, `2` codes one digit shorter and about 80. Raise it for an instance where that many devices pair at once, or to `4` when someone holds every channel from many networks, see [Device pairing](../device-pairing.md#for-operators). The secret part of the code stays 7 digits whatever is set. A change applies after a restart. |

## Cleanup

| Variable           | Required | Default | Description                                        |
| :----------------- | :------: | :------ | :------------------------------------------------- |
| `CLEANUP_INTERVAL` |    ❌    | `60`    | Interval for the automatic cleanup job in seconds. |

## Rate Limiting

| Variable            | Required | Default | Description                         |
| :------------------ | :------: | :------ | :---------------------------------- |
| `RATE_LIMIT_WINDOW` |    ❌    | `60000` | Rate limit window in milliseconds.  |
| `RATE_LIMIT_MAX`    |    ❌    | `60`    | Maximum requests per window per IP. |

## Password Lockout

| Variable                | Required | Default  | Description                                                                                                                                                                                                                                                    |
| :---------------------- | :------: | :------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PASSWORD_MAX_ATTEMPTS` |    ❌    | `10`     | Failed password attempts before a specific IP is locked out from a specific upload, note or file request inbox. For an upload, a wrong token at the download counts as well. Failed attempts that led to no lockout are forgotten after `PASSWORD_LOCKOUT_MS`. |
| `PASSWORD_LOCKOUT_MS`   |    ❌    | `900000` | Lockout duration in milliseconds (default: 15 minutes).                                                                                                                                                                                                        |

## Storage Backend

| Variable              | Required | Default                                  | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| :-------------------- | :------: | :--------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STORAGE_BACKEND`     |    ❌    | `filesystem`                             | Storage backend to use. `filesystem` stores files locally, `s3` uses S3-compatible object storage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `STORAGE_MAX_SIZE`    |    ❌    | `0` (unlimited)                          | Most space all stored files may take together, for both backends. Counts the encrypted size of shared files and of uploads into file requests, not notes, which live in the database. An upload that does not fit is refused before any data is sent, with a message of its own that the instance does not have enough free storage right now, and running uploads hold their size so parallel ones cannot overshoot together. While less than `FILE_MAX_SIZE` is left, the upload page and the page for sending files into a file request show a notice that a large upload may be refused. Space comes back when an upload is deleted or the cleanup removes it. `0` disables the limit. Supports units: `B`, `KB`, `MB`, `GB`. |
| `S3_BUCKET`           |    ⚠️    | -                                        | S3 bucket name. Required when `STORAGE_BACKEND=s3`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `S3_REGION`           |    ⚠️    | -                                        | S3 region (e.g. `eu-central-1`). Required when `STORAGE_BACKEND=s3`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `S3_ENDPOINT`         |    ❌    | _(none)_                                 | Custom S3 endpoint URL. Required for non-AWS providers (R2, Hetzner, MinIO, etc.). Leave empty for AWS S3.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `S3_ACCESS_KEY`       |    ⚠️    | -                                        | S3 access key ID. Required when `STORAGE_BACKEND=s3`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `S3_SECRET_KEY`       |    ⚠️    | -                                        | S3 secret access key. Required when `STORAGE_BACKEND=s3`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `S3_FORCE_PATH_STYLE` |    ❌    | `false`                                  | Use path-style URLs instead of virtual-hosted-style. Required for MinIO, Garage, and some self-hosted providers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `S3_PRESIGNED_EXPIRY` |    ❌    | `60`                                     | Presigned download URL expiry in seconds, at most `900`. A download only has to start within this time. The URL can be fetched again until it expires, so a short value keeps the download limit tight.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `S3_PART_SIZE`        |    ❌    | `8MB`                                    | Size of each S3 multipart upload part. Smaller parts keep uploads steadier and use less memory, larger ones take fewer requests. An upload that would need more than 10,000 parts uses larger ones on its own. Minimum is `5MB` (S3 requirement).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `S3_CONCURRENCY`      |    ❌    | `8`                                      | Number of S3 parts uploaded in parallel per upload. Higher values improve throughput but use more memory and bandwidth. Range: 1-16.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `S3_MEMORY_LIMIT`     |    ❌    | a quarter of the memory, at most `256MB` | Most memory all uploads to S3 together hold in parts on their way to the bucket. When it is reached, the next part waits and the senders slow down, instead of the server running out of memory. Parts that are still filling up may hold half of it again, beyond that they wait on disk in `DATA_DIR`. For many uploads at once on a server with one core, see [Many Simultaneous Uploads](/user-guide/configuration/s3#many-simultaneous-uploads). The default is a quarter of the memory the server may use, the limit of its container if it runs in one, and at most `256MB`. Minimum is `5MB`.                                                                                                                             |

→ See [S3 Storage](/user-guide/configuration/s3) for provider examples and CORS configuration.

::: tip STORAGE_MAX_SIZE caps SkySend, it reserves nothing
The limit only keeps SkySend from taking more than its share. When another service fills the same disk, uploads can still fail. On the filesystem backend a dedicated volume, or a dataset with a quota or reservation, protects the host best. On S3 the limit is the way to cap a bucket that has no size limit of its own.
:::

::: warning Set an upload quota together with STORAGE_MAX_SIZE
The storage limit is one for everyone who uploads. Without `FILE_UPLOAD_QUOTA_BYTES` a single sender can fill it, and every other upload is refused until space is freed. The server warns about this at startup. It also warns when `STORAGE_MAX_SIZE` is below `FILE_MAX_SIZE`, since an upload of the largest allowed size could then never fit and the upload pages always show that storage is low.
:::

## Branding & Customization

| Variable                 | Required | Default                        | Description                                                                                                                                                                                                                                  |
| :----------------------- | :------: | :----------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CUSTOM_TITLE`           |    ❌    | `SkySend`                      | Displayed site title in the UI.                                                                                                                                                                                                              |
| `CUSTOM_COLOR`           |    ❌    | _(none)_                       | Primary brand color as 6-digit hex code (e.g. `46c89d`). The `#` prefix is optional.                                                                                                                                                         |
| `CUSTOM_LOGO`            |    ❌    | _(none)_                       | Path to a custom logo. Put the file into `BRANDING_DIR` and reference it as `/branding/logo.svg`. An external URL (`https://example.com/logo.svg`) also works but is not recommended.                                                        |
| `CUSTOM_OG_IMAGE`        |    ❌    | `CUSTOM_LOGO` or built-in logo | Image shown when a link to your instance is shared on messengers and social networks. Same path or URL rules as `CUSTOM_LOGO`. Use PNG or JPEG, SVG is not rendered in link previews. See [Link preview image](#link-preview-image).         |
| `CUSTOM_OG_IMAGE_STYLE`  |    ❌    | `logo`                         | How X and Discord show the preview image. `logo` for a small square image next to the text, `banner` for a large image above it.                                                                                                             |
| `CUSTOM_PRIVACY`         |    ❌    | _(none)_                       | URL to your privacy policy page. Shown as a link in the footer if set.                                                                                                                                                                       |
| `CUSTOM_LEGAL`           |    ❌    | _(none)_                       | URL to your legal notice / impressum page. Shown as a link in the footer if set.                                                                                                                                                             |
| `CUSTOM_LINK_URL`        |    ❌    | _(none)_                       | URL for a custom footer link. Must be used together with `CUSTOM_LINK_NAME`.                                                                                                                                                                 |
| `CUSTOM_LINK_NAME`       |    ❌    | _(none)_                       | Display text for the custom footer link (max 50 characters).                                                                                                                                                                                 |
| `CUSTOM_REPORT_URL`      |    ❌    | _(none)_                       | URL to a report/abuse page. When set, a "Report" link is shown in the footer.                                                                                                                                                                |
| `DEFAULT_THEME`          |    ❌    | `graphite`                     | Visual theme of the web app. One of `graphite`, `aurora`, or `midnight`. Every theme works with `CUSTOM_COLOR` and with both color schemes. Before v3 this variable held the color scheme, which now lives in `DEFAULT_COLOR_SCHEME`.        |
| `DEFAULT_COLOR_SCHEME`   |    ❌    | `system`                       | Color scheme for visitors who have not picked one. One of `dark`, `light`, or `system`. Visitors can still switch in the UI.                                                                                                                 |
| `DEFAULT_TAB`            |    ❌    | `file`                         | Tab shown when opening the app. `file` or `note`. `text`, `password`, `code` or `sshkey` open the note tab with that block already added. Falls back to the first available tab if the configured one is not enabled via `ENABLED_SERVICES`. |
| `FORCE_FILE_PASSWORD`    |    ❌    | `false`                        | When `true`, all file uploads must be password-protected. The password toggle is hidden and the field is always visible. Enforced on both frontend and server.                                                                               |
| `FORCE_NOTE_PASSWORD`    |    ❌    | `false`                        | When `true`, all note uploads (text, password, code, SSH key) must be password-protected. Enforced on both frontend and server.                                                                                                              |
| `FORCE_REQUEST_PASSWORD` |    ❌    | `false`                        | When `true`, the inbox of every file request must be password-protected. The server refuses a request that does not say it has one, and cannot check the password itself, which never reaches it.                                            |

::: tip Example

```yaml
# docker-compose.yml
environment:
  CUSTOM_TITLE: MyShare
  CUSTOM_COLOR: ff6b35
  CUSTOM_LOGO: "/branding/my-logo.svg"
  CUSTOM_PRIVACY: "https://example.com/privacy"
  CUSTOM_LEGAL: "https://example.com/impressum"
  CUSTOM_LINK_URL: "https://example.com"
  CUSTOM_LINK_NAME: "My Website"
```

::: tip
The `#` prefix is optional for `CUSTOM_COLOR`. Both `ff6b35` and `#ff6b35` are valid. Omitting the `#` avoids quoting issues in `.env` files.
:::

### Themes and accent color

`DEFAULT_THEME` picks one of three looks for the whole web app. Each one has a light and a dark color scheme.

| Theme      | Look                                                                                                                |
| :--------- | :------------------------------------------------------------------------------------------------------------------ |
| `graphite` | The default. Neutral gray surfaces lit from above and buttons with a light top edge, close to a native desktop app. |
| `aurora`   | Frosted glass cards over a soft light that is mixed from the accent color.                                          |
| `midnight` | Plain black or white surfaces, a beam of the accent from the top, and a glowing outline around the main card.       |

The theme is the same for every visitor. The color scheme is not: `DEFAULT_COLOR_SCHEME` only sets it for visitors who have not picked one. Anyone can switch between light, dark and system in the header, and that choice is stored in their browser.

`CUSTOM_COLOR` replaces the SkySend green in every theme: buttons, the active tab, selected options, links, the share link's key and the glow behind the main card. Any color works. Text on the accent turns white or black on its own, and where the accent is used as text it is darkened or lightened until it stays readable in both color schemes.

```yaml
# docker-compose.yml
environment:
  DEFAULT_THEME: midnight
  DEFAULT_COLOR_SCHEME: dark
  CUSTOM_COLOR: 6366f1
```

::: warning Upgrading from v2
Before v3, `DEFAULT_THEME` held the color scheme. An instance that still sets it to `dark`, `light` or `system` refuses to start and prints the line to use instead. Move the value to `DEFAULT_COLOR_SCHEME` and either remove `DEFAULT_THEME` or set it to a theme.
:::

### Custom logo

Copy the image into the branding directory of your data volume, then reference it by path:

```bash
cp my-logo.svg ./data/branding/
```

```yaml
environment:
  CUSTOM_LOGO: "/branding/my-logo.svg"
```

The directory is created automatically on startup and is served under `/branding/`. Only image files are served (`.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.ico`, `.avif`), everything else returns 404.

::: info External URLs
`CUSTOM_LOGO` still accepts an external URL, and that stays supported. Be aware of the trade-off: every visitor's browser loads the image from that host, so the host sees their IP address and the time of the request. It does not learn which link they opened, because SkySend sends `Referrer-Policy: no-referrer`. The Content Security Policy is widened to allow images from that one origin, and if the host is slow or unreachable, so is your logo.

Hosting the file on infrastructure you control (including your own CDN) is fine. A local file in `BRANDING_DIR` avoids the extra request entirely and is the simpler default.
:::

### Link preview image

When a link to your instance is shared on WhatsApp, Signal, Telegram, Discord, X, or similar, the preview card shows an image. SkySend picks it in this order:

1. `CUSTOM_OG_IMAGE`, if set.
2. `CUSTOM_LOGO`, if it is a PNG, JPEG, WebP, or GIF file.
3. No image, if `CUSTOM_LOGO` is set in any other format such as SVG. SkySend logs a note on startup in that case.
4. The built-in SkySend logo, if neither is set.

Link previews do not render SVG, so an instance with an SVG logo needs a separate raster image for the preview:

```yaml
environment:
  CUSTOM_LOGO: "/branding/my-logo.svg"
  CUSTOM_OG_IMAGE: "/branding/my-preview.png"
```

For a wide banner instead of a square logo, use an image of about 1200x630 pixels and set `CUSTOM_OG_IMAGE_STYLE` to `banner`:

```yaml
environment:
  CUSTOM_OG_IMAGE: "/branding/my-banner.png"
  CUSTOM_OG_IMAGE_STYLE: banner
```

`CUSTOM_OG_IMAGE_STYLE` only affects X and Discord. WhatsApp, Telegram, Signal, Facebook, and LinkedIn pick the layout on their own, usually from the image dimensions.

::: info Caching and external URLs
Messengers and social networks cache link previews. A changed image may only show up for links that have not been shared before.

Some apps, including WhatsApp and Signal, build the preview on the sender's device. With an external URL, that host sees the IP address of the person sharing the link. A local file in `BRANDING_DIR` avoids this.
:::

## SSO / OIDC Authentication

When `OIDC_ISSUER`, `OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET` are all set, OIDC authentication is activated. Downloads are always public - authentication only gates the upload action.

→ See [OIDC Authentication](/user-guide/configuration/oidc) for provider setup guides and examples.

| Variable                     | Required | Default                    | Description                                                                                                                                                                                                                                                                                                                                   |
| :--------------------------- | :------: | :------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OIDC_PROVIDER`              |    ❌    | `generic`                  | Provider preset. One of `generic`, `pocketid`, `authentik`, `keycloak`. Controls which token claims are used for the display name.                                                                                                                                                                                                            |
| `OIDC_ISSUER`                |    ⚠️    | -                          | Issuer URL of your OIDC provider. Required to activate OIDC. All endpoints are discovered automatically from this URL.                                                                                                                                                                                                                        |
| `OIDC_ALLOW_INSECURE_ISSUER` |    ❌    | `false`                    | (Local testing only) Whether to allow an insecure (non-HTTPS) issuer URL.                                                                                                                                                                                                                                                                     |
| `OIDC_CLIENT_ID`             |    ⚠️    | -                          | Client ID of the application registered at your provider.                                                                                                                                                                                                                                                                                     |
| `OIDC_CLIENT_SECRET`         |    ⚠️    | -                          | Client secret of the application registered at your provider.                                                                                                                                                                                                                                                                                 |
| `OIDC_SESSION_SECRET`        |    ❌    | auto                       | Secret used to sign session JWT cookies. If not set, a random 48-byte secret is generated at startup - sessions will be invalidated on every server restart. Set this to a fixed value (minimum 32 characters, generate with `openssl rand -base64 48`) to persist sessions across restarts.                                                  |
| `OIDC_PROTECT_FILES`         |    ❌    | `true`                     | Require login to upload files. Set to `false` to allow anonymous file uploads while OIDC is active.                                                                                                                                                                                                                                           |
| `OIDC_PROTECT_NOTES`         |    ❌    | `true`                     | Require login to create notes. Set to `false` to allow anonymous note creation while OIDC is active.                                                                                                                                                                                                                                          |
| `OIDC_PROTECT_REQUESTS`      |    ❌    | inherited                  | Require login to create file requests. Unset, it is `true` while `OIDC_PROTECT_FILES` or `OIDC_PROTECT_NOTES` is, so an instance that keeps either behind the login keeps requests there too. Set it to protect requests apart from files and notes. Uploading into a request and opening its inbox never need a login, the links are enough. |
| `OIDC_REDIRECT_URI`          |    ❌    | `{BASE_URL}/auth/callback` | Override the OAuth2 redirect/callback URI. Only needed if SkySend is served under a sub-path or behind a proxy that changes the origin.                                                                                                                                                                                                       |
| `OIDC_SCOPES`                |    ❌    | `openid profile email`     | Space-separated list of OIDC scopes to request.                                                                                                                                                                                                                                                                                               |
| `OIDC_ALLOWED_EMAILS`        |    ❌    | empty                      | Comma-separated email allowlist for sign-in. When set, the provider must return `email_verified: true`. Removing an address also blocks its existing sessions on protected routes.                                                                                                                                                            |
| `OIDC_AUTHORIZATION_PROMPT`  |    ❌    | -                          | Optional OIDC `prompt` parameter, such as `select_account` to let Google users choose an account at each sign-in.                                                                                                                                                                                                                             |
| `OIDC_SESSION_DURATION`      |    ❌    | `86400`                    | Session cookie lifetime in seconds (default: 24 hours).                                                                                                                                                                                                                                                                                       |

> ⚠️ The three variables marked ⚠️ (`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`) must all be set together. Setting any one of them without the others will cause SkySend to refuse to start.

## Docker

| Variable     | Required | Default | Description                                                                                                                                                                       |
| :----------- | :------: | :------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUID`       |    ❌    | `1001`  | User ID the container runs as.                                                                                                                                                    |
| `PGID`       |    ❌    | `1001`  | Group ID the container runs as.                                                                                                                                                   |
| `SKIP_CHOWN` |    ❌    | `false` | Skip `chown` of `/data` and `/uploads` on startup. Required for NFS mounts or read-only filesystems where `chown` is not permitted. You must ensure correct permissions yourself. |

## Validation

SkySend validates all environment variables on startup using Zod:

- `FILE_DEFAULT_EXPIRE_SEC` must be one of the values in `FILE_EXPIRE_OPTIONS_SEC`
- `FILE_DEFAULT_DOWNLOAD` must be one of the values in `FILE_DOWNLOAD_OPTIONS`
- `NOTE_DEFAULT_EXPIRE_SEC` must be one of the values in `NOTE_EXPIRE_OPTIONS_SEC`
- `NOTE_DEFAULT_VIEWS` must be one of the values in `NOTE_VIEW_OPTIONS`
- `FILE_REQUEST_DEFAULT_EXPIRE_SEC` must be one of the values in `FILE_REQUEST_EXPIRE_OPTIONS_SEC`
- `FILE_REQUEST_MAX_SIZE` must not exceed `FILE_MAX_SIZE`
- `ENABLED_SERVICES` must contain at least one of `file`, `note` or `request`
- `PORT` must be between 1 and 65535
- `FILE_MAX_SIZE` must be a valid byte size string
- `NOTE_MAX_SIZE` must be a valid byte size string
- `BASE_URL` must be a valid URL (trailing slashes are stripped automatically)
- When `STORAGE_BACKEND=s3`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, and `S3_SECRET_KEY` are required
- `S3_ENDPOINT` must be a valid URL when set
- `CUSTOM_COLOR` must be a valid 6-digit hex color code (with or without `#` prefix)
- `CUSTOM_LOGO` must be an `http(s)` URL or an absolute path starting with a single `/`
- `CUSTOM_OG_IMAGE` must be an `http(s)` URL or an absolute path starting with a single `/`
- `CUSTOM_OG_IMAGE_STYLE` must be one of `logo` or `banner`
- `CUSTOM_PRIVACY` must be a valid URL
- `CUSTOM_LEGAL` must be a valid URL
- `CUSTOM_LINK_URL` must be a valid URL
- `CUSTOM_LINK_NAME` must be at most 50 characters
- `CUSTOM_REPORT_URL` must be a valid URL
- When any OIDC variable is set, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET` must all be present
- If `OIDC_SESSION_SECRET` is set, it must be at least 32 characters and must not be the placeholder of `.env.example`
- `OIDC_ISSUER` and `OIDC_REDIRECT_URI` must be valid URLs when set

If any variable is invalid, the server will fail to start with a descriptive error message.
