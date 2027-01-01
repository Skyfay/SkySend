# Web SPA

React 19 + Vite 8 + TypeScript, Tailwind CSS v4, **Shadcn UI** (Radix + cva), react-router 8, i18next, Sonner. Package name `@skysend/web`.

This app owns **all** encryption and decryption. A bug here is a privacy bug, not a rendering bug.

## The boundary

```
https://host/file/<id>#<secret>
https://host/note/<id>#<secret>
https://host/request/<id>#<keyHash+linkSecret>  upload link of a file request, for the sender
https://host/inbox/<id>#<inboxSecret>      inbox link of a file request, for the requester
```

- Never put the secret, a derived key, a filename or note content into a request path, query string, header or body, and never log one, also not in a `catch`.
- `<Navigate>` drops the hash, so a redirect of a share link forwards it by hand (see `/d/:id`).
- The public key of a request only ever comes out of `openRequestLink`, which takes it from the upload link or checks it against the hash in the link. Never use one from the server directly, it could swap in its own.
- "Open in the app" (`lib/open-in-app.ts`) hands the whole link to the mobile app on the same device, in an address no browser sends to a server. Only `appAddress` builds it, and it never goes into a request or a log. The app reads `skysend://?link=`, so this address never changes. With a page in it, version 3.7.0 of the app would show an empty one. No page can tell whether the app is installed.
- `upload-store.ts` keeps links, owner tokens and names for My Links in IndexedDB, and they never leave the browser. For a request with a password it stores no token beside the fragment, or anyone with the store could test passwords offline.
- Request templates never hold a value or a password. Every read goes through `readStoredTemplate`, the same check an import gets. `lib/defaults.ts` never holds a password either.
- The download Service Worker gets its config through `sw.postMessage` only, and the config holds the non-extractable file key, never the secret. The `skysend-download` BroadcastChannel reaches the whole origin, so it carries only ids, progress and cancels.
- Text from another party is untrusted: names go through `sanitizeFilename`, titles through `sanitizeTitle`, labels through `cleanLabel`, all before they are shown or saved.

## Server config and API

`useServerConfig()` gives the config the server writes into `index.html`, with a fetch of `/api/config` only on the Vite dev server. Never hardcode a limit or an option list the server sends. A new field goes into `configResponseSchema` in `packages/transfer/src/api.ts` with `.optional().default(...)`. File requests are reported as `fileRequestsEnabled`, not in `enabledServices`.

The server also writes the accent of `CUSTOM_COLOR` last into the head (`accentCss` of `@skysend/transfer`). Never apply it from React on a served page, or the built-in green shows until the bundle runs. The `[branding]` E2E test checks every frame.

`src/lib/api.ts` is the only place that talks to the server, through the shared client of `@skysend/transfer`, which parses every response with Zod. A raw `await res.json()` in a hook or component is a bug.

## Crypto pipeline

Key derivation and stream framing come from `@skysend/crypto`, the flows from `@skysend/transfer`, which the CLI runs too. Do not reimplement either here. The published guides are [transfer.md](../../docs/developer-guide/transfer.md) and [download-modes.md](../../docs/developer-guide/download-modes.md).

**Upload** (`hooks/useUpload.ts`, `lib/upload-worker.ts`)

- The worker is an adapter around `uploadEncrypted`. Keep its `[upload-worker] transport=` console line, the end-to-end tests read it.
- Several files go up as one stored zip, written while the upload reads it. Do not go back to packing before the upload, which held the whole zip in memory.
- Files go in through `fileSource` (`lib/file-source.ts`), never as they are. `File.stream()` in WebKit reads the whole file into memory, which made Safari on an iPhone reload the page.
- Names in the zip come from the metadata, since WebKit drops `webkitRelativePath` when it posts a File to a worker.
- Check the metadata against `MAX_ENCRYPTED_METADATA_BYTES` before the upload, the server only gets it at the end.

**File requests** (`hooks/useFileRequests.ts`, `useInbox.ts`, `useRequestUpload.ts`)

- A request for files and a note takes two uploads in one send, files first, tied by a random `submission`. The files reserve both slots and return a `hold` for the note, which a retry has to reuse.
- Every other upload gets a random `submission` too, so metadata lengths match.
- The inbox opens each upload on its own, so a damaged one does not hide the others, and opens a note in memory only.
- A 404 for a stored request forgets it only once `requestOutlived` says every upload ran out. The stored inbox link is often the only copy.

**Download** (`lib/download-tiers.ts`, `lib/sw-download.ts`, `public/download-sw.js`)

| Tier | `tier` | Used for |
| :--- | :--- | :--- |
| 1 | `sw` | The Service Worker fetches, decrypts and streams. All modern browsers except Safari |
| 2 | `file-picker` | Chrome and Edge, when tier 1 fails |
| 3 | `opfs` | Safari, and any browser without tiers 1 and 2 |
| 4 | `blob` | The whole file in memory, the last resort |

- `download-sw.js` cannot import the crypto package. Its ECE constants and header check stay in sync with it, in the same commit.
- Its scope is `/__skysend_download__/` alone. Do not widen it: a worker for the whole origin held the bodies of chunked uploads until Chromium ran out of blob memory.
- The config goes to the worker with `postMessage`, which starts a stopped worker. A BroadcastChannel message alone does not.
- Safari never streams a Service Worker response into a download, so it takes tier 3. Do not hand an OPFS file to the Service Worker.
- Tier 3 checks OPFS and the quota (`opfsFits`) before anything is fetched, since a fetch uses up a download of a limited share. A failure after the fetch must not fall through to another tier.
- The OPFS file holds plaintext. The tab holds a Web Lock on it until it is removed, and `sweepOpfsDownloads` removes every file whose lock nobody holds.
- Tier 4 makes its Blob `application/octet-stream` whatever the sender claims, and the worker's response carries `nosniff` and a sandboxing CSP. Keep both, together with `sanitizeFilename`.
- A tier that is passed over leaves its reason through `pass()`. A change to the tiers updates `download-modes.md`.

**Notes** (`components/NoteComposer.tsx`, `hooks/useNoteUpload.ts`, `useNoteView.ts`)

- The server only gets `contentType: "blocks"`. Never send a block type or a count beside it.
- Blocks come from someone else. `NoteBlocks.tsx` shows text as text, Markdown through `rehype-raw` and then `rehype-sanitize`, never the other order and never without the sanitizer, and code through `lib/highlight.ts`.

**Device pairing** (`hooks/usePairSender.ts`, `usePairReceiver.ts`)

- The receiving page shows the link without opening it, since opening a note uses up a view.
- The device the other side claims is shown from fixed lists, never as free text. The password of a share never goes along.
- The code field drops digits typed past the code length but keeps those of a paste, so a code is never cut into another one.
- ML-KEM (`lib/pair-kem.ts`) is imported dynamically, only once a pairing starts.

**Passwords** use Argon2id through `hash-wasm` (`lib/argon2.ts`), which is why the CSP allows `wasm-unsafe-eval`. Workers under `src/lib/` must not import from `src/components/`.

## Toasts

Never call `alert()` or `confirm()`. Use `toast` from `sonner` for a simple message, `showToast()` from `lib/toast.tsx` for one with a Copy or Docs button, and always `showKnownErrorToast(hook.error)` for a raw error of the crypto pipeline. It adds help to the errors it recognises. The `/add-known-error-toast` skill walks through a new pattern, [toast-system.md](../../docs/developer-guide/toast-system.md) describes the system. The look lives in `components/ui/sonner.tsx`, not in CSS against Sonner's `data-*` attributes.

## i18n

`en.json` and `de.json` in `src/i18n/` are the source of truth, add every key to both by hand. The other 14 locales are AI-translated and carry a top-level `__meta` block:

- `"aiGenerated": true`: the whole file is unreviewed. A new key needs no bookkeeping.
- `"aiGeneratedKeys": [...]`: only these keys are AI-generated. Append every new AI translation.

Never remove a `__meta` block and never clear `aiGenerated` yourself, only a native speaker who reviewed the whole file does. No user-facing string is hardcoded in a component, errors in toasts included.

## UI

### Use the Shadcn primitive

`src/components/ui/` holds the primitives. A native control looks wrong on Windows, in dark mode or against the operator's `CUSTOM_COLOR`.

| Do not use | Use |
| :--- | :--- |
| an `overflow-y-auto` div | `<ScrollArea>` |
| the native `title="..."` attribute | `<Tooltip>` |
| `<select>` | `<Select>` |
| an unstyled `<button>` for a real action | `<Button>` |
| a styled `<div>` as a card or panel | `<Card>` |
| `alert()`, `confirm()`, `window.prompt()` | a `<Dialog>` or a toast |
| a centered spinner while content loads | `<Skeleton>` shaped like the content |
| a row of hand-styled option buttons | `<ToggleGroup>` (`chips`, `segmented`, `cards`) or `<Tabs>` |
| a hand-made setting with a menu | `OptionPill`, a popover that becomes a sheet on a phone |

Native elements remain only for icon-only buttons and for input types `Input` does not cover, like `file` and `range`.

There is no `components.json` here, so `npx shadcn add` does not work. Copy a new primitive in by hand, adapt it to `@/lib/utils` and the tokens, and add its `@radix-ui/*` package. Never overwrite an existing one with an upstream copy, several are forked.

### ScrollArea

A max-height goes on the viewport, not on the root, where it only clips:

```tsx
<ScrollArea viewportClassName="max-h-60">…</ScrollArea>
```

A fixed `h-*` on the root works too. Inside a flex parent use `className="flex-1 min-h-0"`. Rendered Markdown and code keep plain `overflow-auto` with `scrollbar-thin`.

### Styling

- Use the semantic tokens of `src/index.css`: `bg-card`, `bg-well` (an inset area in a card), `bg-field` (inputs) and so on. Never hardcode the brand color, `CUSTOM_COLOR` overrides `--color-primary`. A raw palette color needs a `dark:` variant.
- No `blur-*` on a large element, it freezes iOS Safari. A soft light is `Glow`.
- Keep `touch-action: manipulation` and `scrollbar-gutter: stable` on `html`, and `overflow-clip` on the root of `Layout`.
- No inline `style`. The two computed ones that exist are the reason the CSP allows `unsafe-inline` styles.
- Compose classes with `cn()`. Extend a `cva` config instead of overriding a variant with many classes. Icons come from `lucide-react`.
- Look at a changed screen in dark mode and on a phone before you finish.

## Testing

`pnpm --filter @skysend/web test`, files in `apps/web/tests/`. A test that needs the DOM starts with `// @vitest-environment jsdom` on line 1.

- Mock `Worker`, `fetch` and OPFS, with `MockWorker` in `tests/hooks/useUpload.test.ts` as the pattern. A mocked API response matches the real Zod schema.
- Name the case, not the function: `it("falls back to HTTP when the WebSocket upgrade fails")`.
- Never put a real secret, token or instance URL into a test.
- **Never regenerate or edit `tests/fixtures/frozen-passwords.json`.** A failure there means links and exports people keep stop opening.
