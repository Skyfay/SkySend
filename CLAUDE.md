# SkySend

Minimalist, self-hostable, end-to-end encrypted file and note sharing. Zero knowledge: the server stores ciphertext and never receives the key.

A pnpm monorepo built on **Hono** (backend), **React 19 + Vite + Shadcn UI** (SPA), **Drizzle + better-sqlite3** (storage), and a shared **Web Crypto** library. Two CLIs, a VitePress docs site, a Next.js marketing site, and two Cloudflare Workers live in the same tree.

Read [PHILOSOPHY.md](PHILOSOPHY.md) before proposing a feature. No accounts, no analytics, no persistent storage - features that add those are declined by design.

## The rule everything else serves

**The secret never reaches the server.** A 32-byte secret is generated in the client, all keys are derived from it via HKDF, and it is placed in the URL fragment (`/file/<id>#<secret>`) which browsers never transmit. The server sees an opaque ID, an encrypted blob, encrypted metadata, and two derived tokens.

Anything that would send the secret, a derived key, a plaintext filename, or note content to the server breaks the product's only promise. Treat such a change as a bug, not a trade-off, no matter how convenient it looks.

## Guide map

Claude Code loads the nearest `CLAUDE.md` when you touch files in a directory. Read the matching guide before working in that area:

| Working on | Guide |
| :--- | :--- |
| API routes, middleware, storage, database, OIDC | [apps/server/CLAUDE.md](apps/server/CLAUDE.md) |
| React SPA, UI components, hooks, i18n, toasts | [apps/web/CLAUDE.md](apps/web/CLAUDE.md) |
| Encryption, key derivation, ECE streams | [packages/crypto/CLAUDE.md](packages/crypto/CLAUDE.md) |
| Note content format, legacy notes | [packages/note-format/CLAUDE.md](packages/note-format/CLAUDE.md) |
| Shared transfer core, API client, zip | [packages/transfer/CLAUDE.md](packages/transfer/CLAUDE.md) |
| End-user CLI and the Ink TUI | [apps/client/CLAUDE.md](apps/client/CLAUDE.md) |
| Admin CLI (runs on the server, direct DB access) | [apps/cli/CLAUDE.md](apps/cli/CLAUDE.md) |
| Docs site | [docs/CLAUDE.md](docs/CLAUDE.md) |
| Marketing website (skysend.app) | [website/CLAUDE.md](website/CLAUDE.md) |
| Cloudflare Workers | [workers/CLAUDE.md](workers/CLAUDE.md) |
| End-to-end tests (Playwright) | [e2e/CLAUDE.md](e2e/CLAUDE.md) |
| Releases: labels, titles, the release bot | [AGENTS.md of Skyfay Workflows](https://github.com/Skyfay/Workflows/blob/v1/AGENTS.md), configured in [.github/release.json](.github/release.json) |
| Toolbox commands | [scripts/toolbox/README.md](scripts/toolbox/README.md) |

## Non-negotiable rules

1. **Package manager is `pnpm`.** Never `npm install` or `yarn`. Workspace-scoped commands use `pnpm --filter @skysend/<pkg> <script>`.
2. **Never weaken the zero-knowledge boundary.** See the rule above and [packages/crypto/CLAUDE.md](packages/crypto/CLAUDE.md).
3. **Validate every external input with Zod** - request headers, request bodies, environment variables, API responses in the frontend. No hand-rolled parsing at a trust boundary.
4. **Write TypeScript, avoid `any`.** `@typescript-eslint/no-unused-vars` is an error, a leading `_` is the escape hatch.
5. **Every pull request is a line of the release notes.** It gets exactly one `changelog: …` label and a title `<scope>: <Text>` with a scope from `.github/release.json`, written as the change a user notices (or `changelog: internal` for CI, tests, tooling, refactoring, follow-ups to unreleased work and changes to CLAUDE.md files and other AI tooling). The rules, including `Issue: #N` lines (never `Fixes #N`), are in Skyfay Workflows' [AGENTS.md](https://github.com/Skyfay/Workflows/blob/v1/AGENTS.md): follow them. GitHub Releases are the changelog. See [Releases and pull requests](#releases-and-pull-requests).
6. **Typography**: no em dashes, no semicolons joining clauses. Use a hyphen where a dash is needed, and end sentences with a period. Applies to code comments, docs, pull request titles, and commit messages.
7. **Language**: all code, comments, and documentation in English. User-facing strings go through i18n, never inline.
8. **Never log secrets, keys, tokens, plaintext, or IP addresses.** The request logger records method, path, status, and duration only. Quota tracking uses HMAC-hashed IPs with a daily rotating key.
9. **Branches: feature branch, then `dev`, then `main`.** Work happens on a feature branch off `dev`, its pull request goes into `dev`, and a release merges `dev` into `main`. A pull request or a base branch suggested to anyone points at `dev`, never at `main`.

## Architecture

```
apps/server/     Hono API + static SPA serving + SQLite. The only long-running process.
apps/web/        React 19 SPA. Owns all encryption and decryption in the browser.
apps/client/     End-user CLI + Ink TUI. Talks to the API the same way a browser does.
apps/cli/        Admin CLI. Runs beside the server, reads the DB directly.
packages/crypto/ Shared Web Crypto library. Imported by web, client, and server.
packages/note-format/ What a note holds before encryption. Imported by web and client.
packages/transfer/ API client, zip and the transfer pipelines, shared by web and client (and the server's tests).
docs/            VitePress docs site (docs.skysend.app).
website/         Next.js marketing site (skysend.app).
workers/         Cloudflare Workers: instance registry and abuse reports.
e2e/             Playwright tests of the production build in Chromium, Firefox and WebKit.
```

Data flow for an upload:

```
Browser: generateSecret -> deriveKeys (HKDF) -> encrypt file (ECE) + metadata (AES-GCM)
              |                                          |
              |                            authToken, ownerToken (derived)
              v                                          v
Server:  ciphertext blob (filesystem or S3) + a row in SQLite
              |
Link:    https://host/file/<id>#<secret>     <- fragment, never sent to the server
```

Notes follow the same shape with a single AES-GCM payload instead of a stream. Both services are gated by `ENABLED_SERVICES`, so no route may assume its service is enabled.

The server is single-instance by design. Rate limiting, upload sessions, and password lockout live in memory - reach for the reverse proxy before reaching for Redis.

## Commands

```bash
bash scripts/setup-dev-macos.sh  # First setup on a Mac: fnm, Node from .node-version, pnpm, dependencies
pnpm dev                  # All workspaces in parallel, except the two Cloudflare Workers
pnpm build                # Recursive build
pnpm validate             # Lint + typecheck + tests, same as CI (scripts/validate.sh)
pnpm lint                 # eslint . (lint:fix to autofix)
pnpm typecheck            # Builds crypto + server first, then tsc across the tree
pnpm test                 # Recursive vitest run
pnpm test:coverage        # Coverage for server, web, crypto, client
pnpm test:mutation        # Mutation tests (Stryker) of the crypto package, test:mutation:all for every package, see docs/developer-guide/reference/testing.md
pnpm test:e2e             # Build, then the Playwright tests in Chromium, Firefox and WebKit (test:e2e:install first)
pnpm test:e2e:ui          # Build, then the Playwright UI at http://localhost:9323
pnpm test:e2e:large       # Build, then a file of 5 GiB up and down behind Nginx (about 11 GB of disk)
pnpm format               # prettier --write .
```

Release and maintenance helpers, all in the toolbox:

```bash
pnpm toolbox              # Menu of the commands below, see scripts/toolbox/README.md
pnpm release:preview      # The version, title and notes the next release would get (needs gh)
pnpm release:prepare      # Set that version in every package.json and the CLI client (the release bot does it normally)
pnpm codeql:check         # CodeQL alerts open on dev that main does not have
pnpm update:check         # Outdated dependencies per workspace
```

Single workspace: `pnpm --filter @skysend/web build`, `pnpm --filter @skysend/docs dev`, and so on. Package names are `@skysend/server`, `-web`, `-client`, `-cli`, `-crypto`, `-docs`, `@skysend/website`, `@skysend/instances-worker`, `@skysend/report-worker`.

`pnpm dev` runs the server against `.env.dev` at the repo root. Git ignores it, `.env.dev.example` is its tracked template and `scripts/setup-dev-macos.sh` and `scripts/setup-worktree.sh` create it. Vite serves the SPA on `:5173` and proxies `/api`, `/auth`, and `/branding` to the server on `:3000`. `BASE_URL` and `CORS_ORIGINS` in `.env.dev` therefore point at the Vite origin, not the server one.

## Releases and pull requests

This repository uses the shared release flow of [Skyfay/Workflows](https://github.com/Skyfay/Workflows). Read [AGENTS.md](https://github.com/Skyfay/Workflows/blob/v1/AGENTS.md) before you open a pull request or prepare a release. It is the only source for labels, pull request titles, the lines `Issue:`, `Reported-by:` and `Advisory:` in a description, the release preparation pull request and the release pull request into `main`. Never tag or publish a release by hand.

Specific to this repository:
- Scopes, prereleases and the image are in `.github/release.json`: scopes `web`, `server`, `cli`, `crypto`, `self-hosting`, `docs`, `website`.
- The version lives in every workspace `package.json` and in `apps/client/src/version.ts`, all set by the release tool. The Workers and `e2e` are versioned on their own.
- The release on `main` runs Validate again, builds the CLI binaries for five targets with `checksums.txt` and the image `skyfay/skysend` (Docker Hub and GHCR, amd64 and arm64) with its health check, and waits for the environment `production` before it pushes anything.
- The CLI binaries must stay on every release: `scripts/install.sh`, `scripts/install.ps1` and `skysend update` download them from `releases/latest`.
- Prereleases are `X.Y.Z-beta.N`. They move only the `beta` image tag and are not `releases/latest`.
- `docs/changelog.md` shows the GitHub releases after v3.5.0 above the old blocks, which stay as they are (the website links to their anchors). Never edit it for a new release.

## File conventions

- **Naming**: `kebab-case` for server, CLI, crypto, and website files (`upload-validation.ts`, `report-form.tsx`). `PascalCase` for React components in `apps/web/src/components/` and `apps/client/src/tui/`, `camelCase` for web hooks (`useDownload.ts`).
- **Imports**: server, client, cli, and crypto are ESM and need the `.js` extension on relative imports (`./lib/config.js`). The web app and website use the `@/` alias with no extension.
- **Exports**: named exports. No barrel files except `packages/crypto/src/index.ts`, `packages/note-format/src/index.ts` and `packages/transfer/src/index.ts`, the public APIs of those packages.
- **Prettier**: double quotes, semicolons, 2-space indent, trailing commas, 100 columns. Run `pnpm format` instead of hand-aligning.
- **Keep functions short.** If something is used once, inline it - no abstractions for their own sake.

## Quick reference

| Concern | Location |
| :--- | :--- |
| Server config schema (all env vars) | [apps/server/src/lib/config.ts](apps/server/src/lib/config.ts) |
| Database schema | [apps/server/src/db/schema.ts](apps/server/src/db/schema.ts) |
| API routes | [apps/server/src/routes/](apps/server/src/routes/) |
| Storage backends | [apps/server/src/storage/](apps/server/src/storage/) |
| Crypto public API | [packages/crypto/src/index.ts](packages/crypto/src/index.ts) |
| API client and response schemas | [packages/transfer/src/api.ts](packages/transfer/src/api.ts), bound by [apps/web/src/lib/api.ts](apps/web/src/lib/api.ts) and [apps/client/src/lib/api.ts](apps/client/src/lib/api.ts) |
| Toast helpers | [apps/web/src/lib/toast.tsx](apps/web/src/lib/toast.tsx) |
| Translations | [apps/web/src/i18n/](apps/web/src/i18n/) |
| Release configuration | [.github/release.json](.github/release.json) |
| Changelog | [GitHub Releases](https://github.com/Skyfay/SkySend/releases), shown in [docs/changelog.md](docs/changelog.md) |
| Published env var reference | [docs/user-guide/configuration/environment-variables.md](docs/user-guide/configuration/environment-variables.md) |
| Dev environment | [.env.dev.example](.env.dev.example), [.env.example](.env.example) |
| CI | [.github/workflows/validate.yml](.github/workflows/validate.yml), [pr-build.yml](.github/workflows/pr-build.yml), [changelog.yml](.github/workflows/changelog.yml), [release-bot.yml](.github/workflows/release-bot.yml), [release.yml](.github/workflows/release.yml) |

## Before finishing a change

1. `pnpm validate` passes (lint, typecheck, tests).
2. The pull request has its `changelog: …` label and a title `<scope>: <Text>` (see [Releases and pull requests](#releases-and-pull-requests)).
3. A new or changed env var exists in `apps/server/src/lib/config.ts`, `.env.example`, `.env.dev.example`, and the published env var reference.
4. New user-facing strings exist in `en.json` and `de.json`, plus the 13 AI-translated locales.
5. Nothing new is logged that identifies a user or reveals plaintext.
