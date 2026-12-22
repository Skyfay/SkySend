# Documentation

VitePress site published at docs.skysend.app, deployed to Cloudflare from `.vitepress/dist`. Content language is English. Tone is clear, concise, and practical - written for self-hosters and sysadmins. No marketing fluff, no restating the obvious.

```bash
pnpm --filter @skysend/docs dev     # local preview
pnpm --filter @skysend/docs build   # build:local skips the git fetch used for lastUpdated
```

---

# Part 1 - Wiki pages

## Structure

Two sidebars, defined in `.vitepress/config.mts`. A new page must be added there or it is unreachable.

```
/user-guide/       Getting Started, Self-Hosting, Configuration, Admin CLI, CLI Client, Security, Help
/developer-guide/  Introduction, API Reference, Cryptography, Reference
/                  index, instances, screenshots, benchmarks, changelog
```

`instances.md` documents the public instance list and `public/instances.json` is the machine-readable registry behind it, served at `docs.skysend.app/instances.json`. Both Cloudflare Workers and the marketing site read that file, so changing its shape breaks all three. Adding an instance means editing the JSON and the page together.

## Content principles

- **Verify every claim against the code.** Config fields, defaults, headers, and status codes must match `apps/server/src/lib/config.ts` and the route that implements them. Do not document a field that does not exist, and do not leave one documented after it is removed.
- **One source of truth.** Link instead of repeating. The environment variable reference is the canonical list, other pages link into its anchors.
- **Do not document external products.** Link to the official docs for AWS IAM, Cloudflare R2, Keycloak, or Nginx rather than explaining them.
- **The Nginx example is executed.** `e2e/scripts/nginx.mjs` runs the `nginx` block of `user-guide/self-hosting/reverse-proxy.md` in the end-to-end tests, replacing only `listen 443 ssl http2;`, the two certificate lines and `proxy_pass http://localhost:3000;`, and dropping the port 80 redirect block. Reword those lines and the patterns in that script have to follow, everything else in the block is tested as written.
- **Anchors are contracts.** `apps/web/src/lib/toast.tsx` links directly at troubleshooting anchors. Renaming such a heading breaks a link that ships inside the app, so update both together.
- **Screenshots are optional.** Only when a UI flow is genuinely confusing.

## Page conventions

- One `#` H1 per page, matching the sidebar label closely enough to be recognisable.
- Config tables carry a Required column and the real default, and field names match what the operator actually types.
- YAML examples use the `docker compose` `environment:` shape, since that is how nearly everyone runs this.
- Callouts: `::: tip`, `::: warning`, `::: danger`, `::: info`. `::: code-group` for multi-variant blocks, `<details>` for optional provider-specific setup.
- Troubleshooting entries cover errors users actually hit. Each one states the symptom, the cause, and the fix, in that order.

---

# Part 2 - Changelog (`docs/changelog.md`)

GitHub Releases are the changelog. The release (Skyfay Workflows, see the root CLAUDE.md) writes the notes from the titles and `changelog: …` labels of the pull requests merged since the last tag. Nobody writes changelog entries by hand.

`changelog.md` shows the GitHub releases after v3.5.0 through `<Releases after="v3.5.0" />` (`.vitepress/theme/Releases.vue`, loaded in the browser, each release with its tag as anchor), and below them the blocks of every version up to v3.5.0. Keep those blocks and their headings as they are: the website links to their anchors.
