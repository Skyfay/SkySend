# Contributing to SkySend

Contributions are welcome! Before submitting a pull request, please:

1. Check existing issues and discussions to avoid duplicates
2. Send a bug fix straight as a pull request, without an issue. Describe the bug, how you reproduced it and how you tested the fix in the pull request itself
3. Open an issue first for a new feature, a larger change or anything that needs a discussion before code is written, and wait for an answer there before you start the pull request
4. Never open an issue and a pull request for the same change
5. More information can be found in the [Developer Guide](https://docs.skysend.app/developer-guide/) for setup instructions

Small fixes (bug fixes, language translations, typos, documentation improvements) can be submitted directly as PRs.

## Branches

| Branch | What it holds |
| :--- | :--- |
| `main` | The released code. Each release merges `dev` into `main` and is tagged `vX.Y.Z` |
| `dev` | Everything that is finished, waiting for the next release |
| Feature branches | One feature or fix each, branched off `dev` |

**Pull requests go into `dev`, never into `main`.** Branch off `dev`, and open the pull request against `dev`. Only the maintainer merges `dev` into `main` for a release.

## Development Setup

### Prerequisites

- Node.js 24, the version CI and the Docker image use
- pnpm 10

### Getting Started

```bash
git clone https://github.com/Skyfay/SkySend.git
cd SkySend
git checkout dev
pnpm install
cp .env.dev.example .env.dev
pnpm dev
```

This starts both the backend (Hono) and frontend (Vite) in development mode. The server reads `.env.dev`, which git ignores, so change values there. `.env.dev.example` is its template and the one to update when a variable is added. On macOS, `bash scripts/setup-dev-macos.sh` installs Node, pnpm and the dependencies and creates `.env.dev` as well.

Start your work on a branch of its own:

```bash
git checkout -b fix/short-description dev
```

Working from a fork, add this repository as `upstream` and branch off `upstream/dev`, so your branch starts from the newest state.

### Project Structure

```
apps/
  server/    # Hono backend (API + static file serving)
  web/       # React SPA (Vite + Shadcn UI)
  cli/       # Admin CLI tool
  client/    # Official CLI client for uploads and notes
packages/
  crypto/    # Shared encryption library (Web Crypto API)
docs/        # VitePress documentation
website/     # Next.js marketing site
workers/     # Cloudflare Workers for the instance list and abuse reports
```

### Commands

```bash
pnpm dev          # Start development servers
pnpm build        # Build all packages
pnpm validate     # Run all tests (unit, lint, typecheck)
pnpm lint         # Run linters
pnpm typecheck    # Run TypeScript type checks
pnpm test         # Run unit tests
pnpm test:e2e     # Run end-to-end tests in Chromium, Firefox and WebKit (pnpm test:e2e:install first)
```

## Guidelines

### Code

- Write TypeScript, no `any` unless absolutely necessary
- Keep functions small and focused
- No unnecessary abstractions - if it is used once, inline it
- Test crypto code thoroughly

### Commits

- Write the subject in imperative English without a type prefix, like `Show the upload progress per file`. Commits never reach the release notes, the pull request title does
- Keep commits focused on a single change

### Pull Requests

- Open it against `dev`. A pull request against `main` is retargeted or closed
- One feature/fix per PR
- Include tests for new functionality
- Update documentation if relevant
- Title it as the line of the release notes, see [Pull request titles](#pull-request-titles)
- Ensure all CI checks pass. Every pull request into `dev` or `main` runs lint, type check, unit tests and the builds of the docs and the website

## Pull request titles

The title of a pull request is copied into the release notes, so it describes the change for someone who uses SkySend or runs it. There is no changelog file to edit. It has two parts, `<scope>: <Text>`, like `web: Show the upload progress per file`. The scope tells which part changed and groups the lines of the notes. A maintainer adds one `changelog: …` label, which says what kind of change it is (feature, fix, ...).

### Scopes

| Scope | What it covers |
| :--- | :--- |
| `web` | The web app: uploads, notes, downloads, the share and admin pages |
| `mobile` | The mobile app for iOS and Android |
| `server` | The server: API, storage, limits, sign-in and its configuration |
| `cli` | The skysend command line client and the admin CLI |
| `crypto` | Encryption, key derivation and the transfer format |
| `self-hosting` | Docker image, deploy, reverse proxies and operator settings |
| `docs` | Documentation site |
| `website` | The website skysend.app |

Only with the label `changelog: internal`, for changes nobody using SkySend notices:

| Scope | What it covers |
| :--- | :--- |
| `ci` | GitHub Actions |
| `tests` | Unit and end-to-end tests |
| `release` | Release notes and tooling |
| `repo` | README, CONTRIBUTING and other repository files |
| `refactor` | Code changes nobody notices |

The scope `deps` belongs to `changelog: dependencies` only. Pick the scope where a user notices the change. When it touches several, take the main one, or split the pull request. The list lives in [`.github/release.json`](.github/release.json).

### The text

- Imperative English starting with a capital letter, like a commit subject: "Add …", "Show …", "Fix …", "Let …".
- Say what a user notices, not how it is built (files, functions, workflows, libraries).
- No type prefix (`feat:`), no tag in brackets, no full stop. The `Changelog` check refuses these and unknown scopes.
- For a fix, name what was wrong from the user's side.
- If one line cannot say it, keep the title short and add a `## Changelog` section with one bullet per change to the description. Its bullets replace the title in the notes.
- An issue the pull request resolves goes on a line `Issue: #123` in the description, never `Fixes #123`. Issues are closed by hand.

| Instead of | Write |
| :--- | :--- |
| `feat: upload progress` | `web: Show the upload progress per file` |
| Refactor download stream | `web: Resume a download that broke off halfway` |
| Fix bug in cli | `cli: Keep the original file name when uploading a folder` |
| Update compose | `self-hosting: Add a health check to the compose file` |

Maintainers adjust the title or add the `## Changelog` section of a contributor's pull request before merging it. The full rules are in the [AGENTS.md of Skyfay Workflows](https://github.com/Skyfay/Workflows/blob/v1/AGENTS.md).

## AI-assisted contributions

Using AI for code or issues is fine. What matters is that you checked the result yourself before anyone else has to.

- Only report what you reproduced on a running instance, not what reading the code suggests
- Test a pull request on a running instance before you open it, and say in its description how you tested it
- Open issues through the web interface with one of the templates. A few at a time are fine, but not a whole batch within an hour

Issues and pull requests that were not tested, or arrive in such a batch, are closed without a review.

## Security

If you discover a security vulnerability, **do not** open a public issue or pull request. See [SECURITY.md](SECURITY.md) for how to report it privately.

## Philosophy

Please read [PHILOSOPHY.md](PHILOSOPHY.md) before proposing new features. Contributions that conflict with the project philosophy will be respectfully declined.
