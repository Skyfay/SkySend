# Client CLI

`@skysend/client` - the end-user CLI, shipped as `skysend`. Commander for flags, Ink (React in the terminal) for the TUI, which starts without arguments. Compiled to a standalone binary with Bun. ESM with `.js` extensions on relative imports.

This is an **untrusted-server client**, exactly like the browser. It never sends the secret, a derived key or a plaintext filename to a server.

## Adding a command

1. Create `src/commands/<name>.ts` exporting `register<Name>Command(program: Command)`.
2. Register it in `src/index.ts` in the order it should appear in `--help`.
3. Support `--server` and `--json` if a script might consume the output.
4. Resolve the server through `resolveServer()` from `lib/config.ts`.
5. Throw `ApiError` for HTTP failures. `src/index.ts` prints the message and exits 1.
6. Add the command to `docs/user-guide/client-cli/commands.md`.

## Parity with the web app

Uploads, downloads, notes, file requests, links and pairing run through the same functions of `@skysend/transfer` as in the SPA, so logic goes there and not into a job or a view.

- The CLI talks to servers of every version. A field the server gains goes into `packages/transfer/src/api.ts` with `.optional().default(...)` or `.catch(...)`.
- `apiFor(server, oidcToken)` passes `forTerminal` as `cleanMessage`, so the message of an `ApiError` is already disarmed, and sends the token only to the routes that create something.
- Making a file request stays in the web. A request that asks for a note is left to the browser, which sends files and note as one submission.
- `toLegacyNote()` serves servers without `noteBlocks`. It is marked `LEGACY(notes-v1)` and goes with the legacy content types.

Device pairing: `receive` prints a link and never opens it, since opening a note uses up a view. `pair` asks `Send the link? [y/N]`, and anything but y or yes is a no. That question is the only guard against someone who saw the code, so no flag answers it. `pair-kem.ts` is imported only when a pairing starts.

## Local state

`config.json` and `history.json` live under `$XDG_CONFIG_HOME/skysend/` or `~/.config/skysend/` and hold session and owner tokens. Never print their raw contents. Every file there is written through `writePrivateFile()` from `lib/private-file.ts` (mode `0600` in a `0700` folder).

## OIDC

- `lib/oidc.ts` listens on loopback only for `/callback/<32 random bytes>`, since any local program or web page can reach the port.
- `openBrowser` opens http and https only, on Windows through `rundll32 url.dll,FileProtocolHandler`, never `cmd /c start`, which reads `&` and `|` in an address as its own syntax.
- The local JWT decode reads `exp` and never verifies, the server does.
- Commands call `ensureOidcAuth()`, only where the server enforces auth (upload init, note creation), never on read paths.

## TUI

Ink 8, full screen, in the Graphite colors of the web.

- **Every screen is a `Form`** (`components/Form.tsx`) of rows with one cursor. The form owns the keys: ↑ ↓ move, ← → change, enter does what the row says, esc goes back, typing goes into the field. Do not add letter shortcuts or keys only one screen knows, add a row.
- `App.tsx` is the shell. Esc, or ↑ on the first row, moves the cursor to the tab bar. `q` quits only from there, so a stray q never kills an upload. Hidden tabs stay mounted in `Activity`: their transfers run on, their effects are dropped.
- A screen over a tab passes `upExits={false}`, so only esc leaves it. A button that throws work away asks for a second enter.
- **No timer may render while a download runs.** A render between two reads stalls downloads over loopback for seconds. A spinner turns with the progress events, and the pairing screen shows until when its code is valid, not a countdown.
- Colors come from `theme.tsx`, and every text sets its color, since the terminal's own may be dark. The accent is the server's `customColor`. No colored frames for focus.
- Layout is `<Box>` and `<Text>`, never raw ANSI escapes. The exceptions are OSC 8 in `LinkText` and OSC 52 in `lib/clipboard.ts`, which is always sent besides a system tool, since that can copy on the wrong machine.
- One column, at most 100 wide. Check a new screen at 80 by 30 and at 100 by 40, with arrows, enter, esc, space, typing and pasting only. Take screenshots with xterm.js.
- Progress outside the TUI goes through `lib/progress.ts`.
- `stubs/react-devtools-core` is an empty stub on purpose, so the binary does not pull in devtools.

## Build

`pnpm client:run` runs from source, `pnpm client:build` compiles with tsc, `pnpm client:compile` makes the binary for this platform, and `pnpm --filter @skysend/client build:all` the five of a release.

- Every `bun build --compile` carries `--no-compile-autoload-bunfig --no-compile-autoload-dotenv` (a test checks it). Without them the binary reads `bunfig.toml` from the folder it runs in, which can preload a script, and downloads land there under the sender's name.
- What only works under Node breaks the binary. Prefer Web APIs (`fetch`, `WebSocket`, Web Streams).
- `src/version.ts` is set by the release tool. Never edit it by hand.

## Output

- `console.log` for output, `console.error` for failures, no logger. `--json` prints one JSON object and nothing else.
- Never print a secret, a fragment on its own or an owner token in a diagnostic message. The full share URL as the result of `upload` is the exception.
- Text from another party goes through `forTerminal()` from `lib/terminal.ts`: a file name, a note, a server's message or title, the name in a session token. Ink passes OSC sequences, which can write to the clipboard.

## Files on disk

- A file name from a sender goes through `sanitizeFilename()` from `lib/filename.ts`, and `availablePath()` picks a name that replaces nothing. Only a path the user typed may overwrite.
- A program the CLI starts on Windows goes by its full path through `systemTool()` from `lib/windows-tool.ts`. Windows searches the current folder first, so a received `clip.exe` would run.
- Plaintext never touches the disk on the way up. Files are read through `fs.openAsBlob`.
- A download writes into a hidden `.skysend-<uuid>.part` file and renames it at the end, so a cut download never looks complete. It waits for `drain`.

## Tests

`pnpm --filter @skysend/client test`, files in `apps/client/tests/`. They cover the pure helpers of `src/lib/` and how a command hands its flags to a mocked job. The transfer logic is tested in `packages/transfer`, the CLI end to end in `e2e/tests/cli.spec.ts` and `cli-requests.spec.ts`. TUI views have no unit tests.
