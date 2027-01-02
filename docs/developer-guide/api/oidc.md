# OIDC Authentication

SkySend supports optional OIDC/SSO authentication to restrict who can create uploads and notes. Download and read access always remains public - consistent with the zero-knowledge design.

## Design Principles

- **Upload-only gate** - OIDC protects creation endpoints. Anyone with a share link can still download the encrypted content without an account.
- **Stateless sessions** - No session state is stored in the database. Sessions are HS256 JWTs verified on every guarded request.
- **Two client types** - The browser uses an HttpOnly session cookie. The CLI uses a `Bearer` token in the `Authorization` header.
- **PKCE mandatory** - Every login flow uses PKCE with S256 to prevent authorization code interception attacks.
- **Lazy discovery** - The OIDC provider metadata is fetched once on first use and cached for the lifetime of the process. The server starts normally even if the provider is temporarily unreachable.

## Auth Flow

```
Browser / CLI                  SkySend Server              OIDC Provider
     │                               │                            │
     │  GET /auth/login              │                            │
     │ ─────────────────────────────>│                            │
     │                               │  discovery (cached)        │
     │                               │ ──────────────────────────>│
     │                               │  provider metadata         │
     │                               │ <──────────────────────────│
     │                               │                            │
     │  302  →  provider auth URL    │                            │
     │ <─────────────────────────────│                            │
     │  (PKCE state stored in short-lived JWT cookie, 5 min)      │
     │                               │                            │
     │  User authenticates at provider                            │
     │  provider redirects to /auth/callback?code=...             │
     │ ─────────────────────────────────────────────────────────>│
     │                               │                            │
     │  GET /auth/callback           │                            │
     │ ─────────────────────────────>│                            │
     │                               │  token exchange (PKCE)     │
     │                               │ ──────────────────────────>│
     │                               │  ID token + access token   │
     │                               │ <──────────────────────────│
     │                               │  create session JWT        │
     │  Set-Cookie: session JWT      │                            │
     │ <─────────────────────────────│                            │
     │  302  →  /                    │                            │
```

For CLI clients the flow is identical except the session JWT is delivered as a redirect to `http://localhost:{port}?token=...` (the CLI starts a local server to receive it). The mobile app gets a one-time code instead, see [Mobile App Login Flow](#mobile-app-login-flow).

## Auth Endpoints

These routes live outside the `/api` prefix to avoid CORS complications during browser redirects. Every response carries `Cache-Control: no-store`, so no proxy or browser cache keeps a session or a redirect with a token in it.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/auth/login` | Start PKCE login flow, redirect to provider |
| `GET` | `/auth/callback` | Handle provider callback, issue session cookie |
| `GET` | `/auth/logout` | Clear session cookie, redirect to provider end-session if supported |
| `GET` | `/auth/session` | Return current user info or `401` |
| `POST` | `/auth/cli/describe`, `/auth/cli/confirm` | The page that allows or refuses a login of the CLI or the mobile app |
| `POST` | `/auth/app/token` | Exchange the code of an allowed app login for the session JWT |
| `POST` | `/auth/app/logout` | Revoke the session of the app |

### GET /auth/login

Initiates the OIDC authorization code + PKCE flow.

**Query parameters:**

| Parameter | Required | Description |
| --- | --- | --- |
| `cli_callback` | No | Local callback URL for CLI login (only `http://localhost` or `http://127.0.0.1` accepted) |
| `app_challenge` | No | S256 challenge of the mobile app: the SHA-256 hash of its verifier in base64url, 43 characters. Not together with `cli_callback` |

**Behavior:**

1. Fetches (or uses cached) provider metadata via OIDC Discovery.
2. Generates a fresh PKCE bundle (`state`, `nonce`, `code_verifier`, `code_challenge`).
3. Stores the PKCE bundle in a short-lived (5 min) HttpOnly JWT cookie (`__Host-skysend-pkce`, see [Cookie names](#cookie-names)).
4. Redirects the client to the provider authorization URL.

**Error responses:**

| Status | Reason |
| --- | --- |
| `400` | Invalid `cli_callback` (not localhost/127.0.0.1) or `app_challenge` |
| `503` | Provider unreachable during discovery |

### GET /auth/callback

Handles the redirect from the OIDC provider after authentication.

**Behavior:**

1. Reads and verifies the PKCE cookie (signed JWT, 5 min TTL).
2. Exchanges the authorization code for tokens (PKCE code verifier included).
3. Extracts user identity from the ID token claims via the configured adapter.
4. Creates a signed session JWT containing `sub`, `name`, and `email`.
5. If the PKCE cookie holds a `cli_callback` or an `app_challenge`, keeps the session in memory and redirects to the page `/cli-login`, where the user allows or refuses the login. Otherwise sets the `__Host-skysend-auth` HttpOnly session cookie and redirects to `/`.

**Error responses:**

| Status | Reason |
| --- | --- |
| `400` | Missing/invalid PKCE cookie or token exchange failure |
| `503` | Provider unreachable |

### GET /auth/logout

Clears the session cookie and optionally redirects to the provider's end-session endpoint (if the provider supports it and metadata is cached).

### GET /auth/session

Returns the currently authenticated user or `401`.

**Response (200):**

```json
{
  "sub": "user-id-from-provider",
  "name": "Jane Doe",
  "email": "jane@example.com"
}
```

### POST /auth/app/token

Exchanges the code of an allowed login of the mobile app.

**Request body:** `{ "code": "...", "verifier": "..." }`, both 43 characters in base64url.

**Response (200):** `{ "token": "<session JWT>" }`

A code works once and for 60 seconds. A wrong verifier uses it up as well. The answer is then `404`.

### POST /auth/app/logout

Revokes the session in `Authorization: Bearer <token>`. Always answers `200` with `{ "ok": true }`.

## Cookie names

| Cookie | `BASE_URL` with `https://` | `BASE_URL` with `http://` |
| --- | --- | --- |
| Session | `__Host-skysend-auth` | `skysend-auth` |
| PKCE state | `__Host-skysend-pkce` | `skysend-pkce` |

Browsers tie a `__Host-` cookie to the exact host and accept it only over HTTPS. Over plain HTTP they refuse the prefix, so the names stay without it there. Use HTTPS for every instance with OIDC.

## OIDC Guard Middleware

The `createOidcGuard` middleware is applied selectively to creation endpoints. It accepts credentials in two ways:

1. `__Host-skysend-auth` session cookie (browser)
2. `Authorization: Bearer <token>` header (CLI and mobile app)

If the token is absent or expired, the middleware returns `401` immediately.

## Protected vs. Public Endpoints

The key design principle: **OIDC only gates creation**. Fetch, info, and download endpoints are always accessible to anyone with a valid share link.

### Always public (no OIDC check)

| Endpoint | Why |
| --- | --- |
| `GET /api/config` | Server limits needed before login |
| `GET /api/health` | Monitoring |
| `GET /api/info/:id` | Lets the browser render the download page without login |
| `GET /api/exists/:id` | Lightweight existence check |
| `GET /api/download/:id` | Encrypted blob - useless without the key in the URL fragment. Still requires a valid **auth token** derived from the E2EE key. |
| `POST /api/password/:id` | Password verification for E2EE-password-protected files |
| `GET /api/note/:id` | Note metadata (type, views, expiry) |
| `POST /api/note/:id/view` | Returns encrypted note content. Requires **auth token** from E2EE key. |
| `POST /api/note/:id/password` | Password verification for notes |

::: info Auth token vs. OIDC session
The `X-Auth-Token` header used for downloads and note views is derived from the E2EE secret key in the URL fragment - it is entirely separate from OIDC. A valid auth token proves the requester knows the encryption key, not who they are.
:::

### Protected when configured

| Endpoint | Condition |
| --- | --- |
| `POST /api/upload` | `OIDC_PROTECT_FILES=true` |
| `POST /api/upload/init` | `OIDC_PROTECT_FILES=true` |
| `WS /api/upload/ws` | `OIDC_PROTECT_FILES=true` |
| `POST /api/note` | `OIDC_PROTECT_NOTES=true` |
| `POST /api/request` | `OIDC_PROTECT_REQUESTS=true` |
| `GET /api/request/limit` | `OIDC_PROTECT_REQUESTS=true` |

Chunk uploads (`POST /api/upload/:id/chunk`) and finalization (`POST /api/upload/:id/finalize`) are **not** individually re-guarded. Once the init step has been authorized, the upload session token acts as the credential for the rest of the sequence.

Only creating a file request and reading the daily limit of new ones need the login. Everything a sender does with the upload link (`/api/request/:id` and `/api/request/:id/upload/*`) and everything a requester does with the inbox link (`/api/inbox/*`) works without a session, the tokens from the links are the credential.

## Provider Adapters

| Adapter key | Provider | Notes |
| --- | --- | --- |
| `generic` | Any OIDC-compliant provider | Default. Uses standard `name`/`email` claims. |
| `pocketid` | PocketID | Same as generic. |
| `authentik` | Authentik | Maps `name` from `name` claim. |
| `keycloak` | Keycloak | Maps `name` from `preferred_username` if `name` is absent. |

The active adapter is selected via the `OIDC_PROVIDER` env var. All adapters implement the same `OidcAdapterProfile` interface and can be swapped without changing any route or middleware code.

## Session JWT

Sessions are stateless HS256 JWTs signed with `OIDC_SESSION_SECRET`.

**Payload:**

```json
{
  "sub": "provider-subject-id",
  "name": "Jane Doe",
  "email": "jane@example.com",
  "iat": 1715000000,
  "exp": 1715086400
}
```

Session lifetime is configured with `OIDC_SESSION_DURATION` (default: 86400 s / 24 h). There is no refresh - the user must log in again after expiry.

## CLI Login Flow

The CLI client uses a device-browser flow:

1. The CLI starts a temporary HTTP server on a random local port.
2. It opens the browser to `GET /auth/login?cli_callback=http://localhost:{port}/callback`.
3. The user authenticates in the browser as normal.
4. After callback, the server asks on its page `/cli-login` whether the CLI may sign in, and only then redirects to `http://localhost:{port}/callback?token=<jwt>`. It sets no cookie.
5. The CLI reads the JWT from the query parameter, stores it in `~/.config/skysend/tokens.json`, and closes the local server.
6. Subsequent CLI requests include the JWT as `Authorization: Bearer <token>`.

Only `http://localhost` and `http://127.0.0.1` are accepted as `cli_callback` values to prevent open redirect attacks.

## Mobile App Login Flow

`oidcAppLogin` in [`GET /api/config`](/developer-guide/api/) says that a server supports this flow. The app shows no login on a server without it.

1. The app creates a random verifier and keeps it. It opens `GET /auth/login?app_challenge=<SHA-256 of the verifier>` in the authentication window of the system.
2. The user authenticates as in any browser. The provider still redirects to `/auth/callback`, so it needs no other redirect URL.
3. The page `/cli-login` asks whether the app may sign in.
4. Allowed, the page opens `skysend://auth?code=<code>`. Refused, it opens `skysend://auth` without a code.
5. The app sends the code with its verifier to `POST /auth/app/token` and gets the session JWT, which it keeps in the keychain of the device.

Another app on the device can claim the same URL scheme. It would only get the code, which is worth nothing without the verifier. The address `skysend://auth` is fixed, so a login cannot name another one.
