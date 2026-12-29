# End-to-end tests

Playwright drives the production build in Chromium, Firefox and WebKit. Package name `@skysend/e2e`, versioned on its own. How to run them, the options and the benchmark are in [testing.md](../docs/developer-guide/reference/testing.md), which stays in step with this file.

```bash
pnpm test:e2e:install     # Browsers, apt libraries on Linux (sudo), Caddy into e2e/.tools
pnpm test:e2e             # Builds, then runs everything (test:e2e:ui for the Playwright UI)
pnpm test:e2e:large       # Builds, then only large.spec.ts with a file of 5 GiB
```

The mobile app has a run of its own, `pnpm test:e2e:app`, see below.

`pnpm validate` does not run these, CI does in the **E2E Tests** job. The Playwright UI only renders through `localhost`.

## How a run is wired

- `scripts/serve.mjs` wipes `DATA_DIR`, starts the built server and puts a recording proxy in front of it. The proxy records every request line, header, body and client WebSocket frame, and answers `POST /__e2e__/scan` with the needles it finds.
- The recording sits on the server side on purpose. Playwright misses Service Worker requests in Firefox and WebSocket frames in WebKit, so a check on `page.on("request")` passes where a leak happened.
- `TARGETS` in `playwright.config.ts` starts one server per setup, each with its own ports and data directory. `E2E_PORT_OFFSET=1000` shifts all of them, `E2E_BROWSER` narrows the engines. No web server is ever reused, a left-over one would serve its old configuration.
- `scripts/container.mjs` runs the Docker services. Every new container entry needs `gracefulShutdown`, or the container outlives the run. Images are pinned by digest in `scripts/images.mjs`, and a new one belongs into the matrix of `validate.yml` too.
- `proxies/Caddyfile` and `scripts/nginx.mjs` run the examples of the published docs. The Nginx script fails on purpose when an example is reworded, adjust its patterns with the docs. The docs keep `listen ... http2` despite the warning, since `http2 on;` breaks Nginx 1.24.
- `oidc` is the only server with `NODE_TLS_REJECT_UNAUTHORIZED=0`, since openid-client refuses an HTTP issuer.
- The **Changes** job of `validate.yml` skips these tests for a pull request into `dev` that misses its `PATHS` pattern. When the tests start to depend on another path, add it there.
- `scripts/install-browser.sh` runs `install-deps` as root under `timeout`. Keep it so, through Playwright's own sudo a timeout leaves apt-get running with its lock.

## Which tests run where

CI time is the budget. Before a spec goes into every engine and setup, ask which ones it adds something in, and run it only there.

- `direct` runs every spec but `compat.spec.ts` and `config.spec.ts`. App logic belongs there only.
- The proxies run the `WIRE` list, in Chromium and Firefox. WebKit on Linux uses a network stack no Safari has, so do not put it behind a proxy.
- `s3` runs files and requests against SeaweedFS in Chromium and WebKit, and checks with `watchPresigned` that a download came from the bucket.
- A server setting to test is a new `variant()` and a `[name]` block in `config.spec.ts`, in Chromium only, not a branch in a test.
- The CLI specs run the built CLI. Run them with `E2E_CLI=binary` against the Bun binary of `pnpm client:compile` before a change to the CLI is done.

## Writing tests

- Import `test` and `expect` from `./support/fixtures.js`. Its `guard` fixture fails a test when a needle reached the server. Feed it everything secret: `guard.secretOf(link)`, `guard.text(...)`, `guard.content(name, data)` and `guard.requestLinks(uploadLink, inboxLink)`.
- Generate data with `randomFile`, `randomText` and `randomPassword`. A fixed string could appear by chance, and content under 32 bytes is skipped.
- The recipient is `openRecipient()`, a fresh context. The sender's IndexedDB holds the link, and `page.goto` to the same URL reloads nothing.
- Every download goes through `watchTiers(page)` and asserts `expect(tiers).toEqual([expectedTier])`. A broken tier falls through and the file still arrives, only this assertion notices. WebKit on Linux takes tier 4, not Safari's tier 3.
- `uploadTransports` fails a test whose upload used another transport than its target expects.
- The app has no test ids. Select by role and the English label. Option pills open a `radiogroup`. A template field can share its name with a block, so use distinct labels.
- Flows live in `support/`: `requests.ts` for file requests, `rowMenu` and `confirm` for lists.
- A test that moves a large file calls `test.slow()`.
- Send one message per socket when a test needs frames on the wire. WebKit drops what it had not sent when the server rejects a WebSocket.
- Every browser of a pairing test gets its own address through `ownAddress`, since the relay limits by address.
- Cancelling a download is not covered, nothing slows one down reliably.

Quirks that are not bugs of the app:

- Chromium refuses a Service Worker from an origin with a certificate error even with `ignoreHTTPSErrors`, so the Chromium projects behind a proxy launch with `--ignore-certificate-errors`.
- Under Playwright, Firefox never answers the click after a `webkitdirectory` input, so the folder test skips it.
- WebKit on Linux rarely never answers the first navigation of a fresh context. CI retries once. Do not hide it with a retry in the helpers.

## Crafted notes and large files

- `crafted-note.spec.ts` checks the rendered `main` itself, not only that nothing ran. The CSP blocks most scripts even when the sanitizer fails.
- `large.spec.ts` needs about 11 GB of free disk and checks for it. Nothing large goes to the temp folder, which is often a tmpfs in memory. Its proxy records no bodies, so `scanServer` refuses a content needle there instead of passing.

## The mobile app

`app*.spec.ts` run on an Android emulator with `E2E_APP=1`, which `pnpm test:e2e:app` sets. Every other run leaves them out. In CI they are the workflow `e2e-app.yml`, apart from Validate since the release calls that one. A pull request runs it only when the app or something it is built from changes, a change to the server alone is tested on `dev` after the merge. What the app starts to depend on goes into its `paths` and into the key of its cache, otherwise CI tests an old build. The version of Maestro is pinned there with its checksum.

- Run `pnpm test:e2e:app:build` after a change to `apps/mobile` or a package it uses. The tests install what lies in `e2e/.app/` and cannot tell that it is old.
- `app.spec.ts` drives the modules of the app through `apps/mobile/e2e/`, with `device` from `support/device.ts`. A new command goes into `commands.ts` and `run.ts` there, and calls what the screens call instead of rebuilding it.
- Taps are flows of Maestro in `flows/`, started with `runFlow`, and only for the way through the screens. What the bytes and keys do belongs to `app.spec.ts`, which is many times faster.
- Always talk to the device through `adb` of `support/device.ts`. It names the device in every call and never picks a phone by itself, since the tests delete the app with its list of links.
- `support/stored.ts` plays a server that lies. It changes the announced size along with the ciphertext, otherwise the download breaks off and the checks of the stream never run.
- `duringOutage` lets the recording proxy answer like one whose server is down. A test of the screens ends with `harmlessLog`, which searches the diagnostic log of the app for everything the guard knows.
- In a flow, wait for the page before `inputText`, since the keys go to whatever has the focus. Submit a field with `pressKey: Enter`, the keyboard covers the button below it. After a copy, wait until the bar of the system is gone, it takes the taps on the tabs.
- `openInApp` opens an address with the app like the system does. Nothing on the emulator can check the domains of the app, so a direct link of skysend.app is only checked as far as Android offers the app for it.
- Maestro only asks the adb server on port 5037 for devices.

## Benchmark

`bench/` measures transfers and runs in no CI job, see `bench/README.md`. A run needs the machine to itself. Always `clear` `shape.sh` afterwards, its traffic shaping outlives the run.

## Snapshots of releases

`compat/snapshots/<version>/` holds the data of a server of that release and the links it shared, and `compat.spec.ts` opens them with the current build.

- Make a snapshot once, right after the release, with `pnpm --filter @skysend/e2e compat:seed <version>`, and commit it. Never reseed an existing version without a reason, that replaces every key.
- `scripts/serve.mjs` restores it and moves every expiry a year ahead, on any schema.
- All engines and retries share one copy, so find rows by name, never by count.

## Checking a check

A new assertion is only worth something if it can fail. Break what it guards once and put it back, for example move `apps/web/dist/download-sw.js` away, which must fail the tier assertion.
