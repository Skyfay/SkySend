# Developer Guide

Welcome to the SkySend developer documentation. This guide covers the codebase architecture, development setup, and technical details for contributors.

## Project Overview

SkySend is a monorepo managed with pnpm Workspaces, consisting of:

| Package | Path | Description |
| --- | --- | --- |
| `@skysend/server` | `apps/server` | Hono-based REST API |
| `@skysend/web` | `apps/web` | React SPA (Vite + Shadcn UI) |
| `@skysend/client` | `apps/client` | CLI client binary (Bun compile) |
| `@skysend/cli` | `apps/cli` | Admin CLI tool |
| `@skysend/crypto` | `packages/crypto` | Shared encryption library |
| `@skysend/note-format` | `packages/note-format` | What a note holds before it is encrypted |
| `@skysend/transfer` | `packages/transfer` | API client, zip, upload and download, shared by web and CLI |
| `@skysend/docs` | `docs` | VitePress documentation |

## Tech Stack

| Area | Technology |
| --- | --- |
| Runtime | Node.js 24 LTS |
| Backend | Hono |
| Frontend | Vite + React 19 + Shadcn UI |
| CLI Client | Commander.js + Bun compile |
| ORM | Drizzle ORM |
| Database | SQLite (via better-sqlite3) |
| Crypto | Web Crypto API (native) |
| Validation | Zod |
| i18n | react-i18next |
| Password KDF | Argon2id (WASM) |
| Zip | Own streaming writer in `@skysend/transfer`, for web and CLI |
| Monorepo | pnpm Workspaces |
| Tests | Vitest, Playwright |

## Quick Links

- [Architecture](/developer-guide/architecture) - System architecture and data flow
- [Transfer Core](/developer-guide/transfer) - The upload, download and API client shared by web and CLI
- [Download Modes](/developer-guide/download-modes) - Browser-specific download strategies
- [Toast System](/developer-guide/toast-system) - In-app toast notifications, `showToast()`, and known-error enrichment
- [Project Setup](/developer-guide/setup) - Set up a local development environment
- [API Reference](/developer-guide/api/) - REST API documentation
- [Cryptography](/developer-guide/crypto/) - Encryption library details
- [Database Schema](/developer-guide/reference/schema) - SQLite schema reference

## Contributing

### Branches and Pull Requests

| Branch | What it holds |
| :--- | :--- |
| `main` | The released code. Each release merges `dev` into `main` and is tagged `vX.Y.Z` |
| `dev` | Everything that is finished, waiting for the next release |
| Feature branches | One feature or fix each, branched off `dev` |

Pull requests go into `dev`, never into `main`. Only the maintainer merges `dev` into `main` for a release.

```bash
git checkout dev
git pull
git checkout -b feat/short-description
# ... commit your work
git push -u origin feat/short-description
# then open the pull request with dev as its base
```

Every pull request into `dev` or `main` runs lint, type check, unit tests and the builds of the docs and the website.

### Releasing

Only the maintainer releases. SkySend uses the shared release flow of [Skyfay Workflows](https://github.com/Skyfay/Workflows), whose [AGENTS.md](https://github.com/Skyfay/Workflows/blob/v1/AGENTS.md) describes it in full:

1. Every pull request gets one `changelog: …` label and a title `<scope>: <Text>`. The title is its line in the release notes, the label its section.
2. After every merge into `dev` the release bot keeps the pull request `skyfay/release-next` at the next version, with the notes as its description. A `release: major`, `release: minor`, `release: patch` or `release: beta` label on it chooses the version. Merging it opens the release pull request from `dev` into `main`.
3. Merging the release pull request (with a merge commit) runs the release workflow on `main`: the checks again, the CLI binaries, the signed Android app, the Docker image for amd64 and arm64 with its health check, the approval of the `production` environment, the image on Docker Hub and GHCR, and last the GitHub release with its tag, its notes, the CLI binaries and `skysend.apk`.

`pnpm release:preview` prints the version, title and notes the next release would get, `pnpm release:prepare` sets a version by hand and `pnpm codeql:check` lists the CodeQL alerts open on `dev` that `main` does not have. A version like `3.6.0-beta.1` is published as a prerelease and moves only the `beta` image tag.

### PR Guidelines

1. Create a feature branch off `dev`
2. Write tests for new features
3. Update documentation
4. Title the pull request `<scope>: <Text>`, the line it becomes in the release notes
5. Run `pnpm validate` before submitting
6. Open the pull request against `dev`

Security vulnerabilities are never reported in a pull request or an issue. See [SECURITY.md](https://github.com/Skyfay/SkySend/blob/main/SECURITY.md).

