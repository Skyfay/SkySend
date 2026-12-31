# SkySend

Minimalist, self-hostable, end-to-end encrypted file and note sharing. Zero knowledge: the server stores ciphertext and never receives the key.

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
| Mobile app (Expo) | [apps/mobile/CLAUDE.md](apps/mobile/CLAUDE.md) |
| Admin CLI (runs on the server, direct DB access) | [apps/cli/CLAUDE.md](apps/cli/CLAUDE.md) |
| Docs site | [docs/CLAUDE.md](docs/CLAUDE.md) |
| Marketing website (skysend.app) | [website/CLAUDE.md](website/CLAUDE.md) |
| Cloudflare Workers | [workers/CLAUDE.md](workers/CLAUDE.md) |
| End-to-end tests (Playwright) | [e2e/CLAUDE.md](e2e/CLAUDE.md) |
| Toolbox commands | [scripts/toolbox/README.md](scripts/toolbox/README.md) |

## Non-negotiable rules

1. **Package manager is `pnpm`.** Never `npm install` or `yarn`. Workspace-scoped commands use `pnpm --filter @skysend/<pkg> <script>`.
2. **Never weaken the zero-knowledge boundary.** See the rule above and [packages/crypto/CLAUDE.md](packages/crypto/CLAUDE.md).
3. **Validate every external input with Zod** - request headers, request bodies, environment variables, API responses in the frontend. No hand-rolled parsing at a trust boundary.
4. **Write TypeScript, avoid `any`.** `@typescript-eslint/no-unused-vars` is an error, a leading `_` is the escape hatch.
5. **Every pull request is a line of the release notes.** It gets exactly one `changelog: …` label and a title `<scope>: <Text>`, by the rules in [Releases and pull requests](#releases-and-pull-requests).
6. **Typography**: No semicolons in text. Use a comma, or start a new sentence where a comma does not fit. This holds for docs, user-facing strings in every language, code comments, commit messages and pull requests, not for code. No em dashes either, use a hyphen.
7. **Language**: all code, comments, and documentation in English. User-facing strings go through i18n, never inline.
8. **Never log secrets, keys, tokens, plaintext, or IP addresses.** The request logger records method, path, status, and duration only. Quota tracking uses HMAC-hashed IPs with a daily rotating key.
9. **Branches: feature branch, then `dev`, then `main`.** Work happens on a feature branch off `dev`, its pull request goes into `dev`, and a release merges `dev` into `main`. A pull request or a base branch suggested to anyone points at `dev`, never at `main`.

## Architecture

```
apps/server/     Hono API + static SPA serving + SQLite. The only long-running process.
apps/web/        React 19 SPA. Owns all encryption and decryption in the browser.
apps/client/     End-user CLI + Ink TUI. Talks to the API the same way a browser does.
apps/mobile/     Expo app for iOS and Android.
apps/cli/        Admin CLI. Runs beside the server, reads the DB directly.
packages/crypto/ Shared Web Crypto library. Imported by web, client, and server.
packages/note-format/ What a note holds before encryption. Imported by web, client and mobile.
packages/transfer/ API client, zip and the transfer pipelines, shared by web, client and mobile (and the server's tests).
docs/            VitePress docs site (docs.skysend.app).
website/         Next.js marketing site (skysend.app).
workers/         Cloudflare Workers: instance registry and abuse reports.
e2e/             Playwright tests of the production build in Chromium, Firefox and WebKit.
```

Files, notes and file requests are gated by `ENABLED_SERVICES`, so no route may assume its service is enabled.

The server is single-instance by design. Rate limiting, upload sessions, and password lockout live in memory - reach for the reverse proxy before reaching for Redis.

## Commands

```bash
pnpm dev                  # All workspaces in parallel, except the two Cloudflare Workers
pnpm build                # Recursive build
pnpm validate             # Lint + typecheck + tests, same as CI (scripts/validate.sh)
pnpm test:mutation        # Mutation tests (Stryker) of the crypto package
pnpm test:e2e             # Build, then the Playwright tests (test:e2e:install first)
pnpm toolbox              # Menu of the release and maintenance commands, see scripts/toolbox/README.md
```

A single workspace: `pnpm --filter @skysend/web build`. First setup: [docs/developer-guide/setup.md](docs/developer-guide/setup.md).

`pnpm dev` runs the server against `.env.dev` at the repo root. `.env.dev.example` is its tracked template. Vite serves the SPA on `:5173` and proxies `/api`, `/auth`, and `/branding` to the server on `:3000`. `BASE_URL` and `CORS_ORIGINS` in `.env.dev` therefore point at the Vite origin, not the server one.

## Releases and pull requests

This repository uses the shared release flow of [Skyfay/Workflows](https://github.com/Skyfay/Workflows). Read [AGENTS.md](https://github.com/Skyfay/Workflows/blob/v1/AGENTS.md) before you open a pull request or prepare a release. It is the only source for labels, pull request titles, the lines `Issue:`, `Reported-by:` and `Advisory:` in a description, the release preparation pull request and the release pull request into `main`. Never tag or publish a release by hand.

Specific to this repository:
- Scopes, prereleases and the image are in `.github/release.json`: scopes `web`, `mobile`, `server`, `cli`, `crypto`, `self-hosting`, `docs`, `website`. The mobile app has no label of its own, only the scope.
- The version lives in every workspace `package.json` and in `apps/client/src/version.ts`, all set by the release tool. The Workers and `e2e` are versioned on their own.
- The release on `main` runs Validate again and then builds at the same time: the CLI binaries for five targets, the signed Android app, the image `skyfay/skysend` (Docker Hub and GHCR, amd64 and arm64) with its health check, and the iOS app when it changed. **Nothing is public before all of it is there** (job `Gate` in `.github/workflows/release.yml`), and then it waits for the environment `production`. After a failure, "Re-run failed jobs" repeats only what failed.
- The CLI binaries must stay on every release: `scripts/install.sh`, `scripts/install.ps1` and `skysend update` download them from `releases/latest`.
- The Android app is on every release as `skysend.apk`, also when it did not change, so `releases/latest/download/skysend.apk` always works. Never rename the file. Its signing is described in [apps/mobile/CLAUDE.md](apps/mobile/CLAUDE.md).
- The iOS app goes to the App Store as the last step of the release, only when it changed. A release of the server alone never touches a review that still runs, see [apps/mobile/CLAUDE.md](apps/mobile/CLAUDE.md).
- Prereleases are `X.Y.Z-beta.N`. They move only the `beta` image tag and are not `releases/latest`.
- `docs/changelog.md` shows the GitHub releases after v3.5.0 above the old blocks, which stay as they are (the website links to their anchors). Never edit it for a new release.

## File conventions

- **Naming**: `kebab-case` for server, CLI, crypto, and website files (`upload-validation.ts`, `report-form.tsx`). `PascalCase` for React components in `apps/web/src/components/` and `apps/client/src/tui/`, `camelCase` for web hooks (`useDownload.ts`).
- **Imports**: server, client, cli, and crypto are ESM and need the `.js` extension on relative imports (`./lib/config.js`). The web app and website use the `@/` alias with no extension.
- **Exports**: named exports. No barrel files except `packages/crypto/src/index.ts`, `packages/note-format/src/index.ts` and `packages/transfer/src/index.ts`, the public APIs of those packages.
- **Prettier**: double quotes, semicolons, 2-space indent, trailing commas, 100 columns. Run `pnpm format` instead of hand-aligning.
- **Keep functions short.** If something is used once, inline it - no abstractions for their own sake.

## Before finishing a change

1. `pnpm validate` passes (lint, typecheck, tests).
2. The pull request has its `changelog: …` label and a title `<scope>: <Text>` (see [Releases and pull requests](#releases-and-pull-requests)).
3. A new or changed env var exists in `apps/server/src/lib/config.ts`, `.env.example`, `.env.dev.example`, and the published env var reference.
4. New user-facing strings exist in `en.json` and `de.json`, plus the 14 AI-translated locales.
5. Nothing new is logged that identifies a user or reveals plaintext.
