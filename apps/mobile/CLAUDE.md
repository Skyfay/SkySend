# Mobile app

Expo app for iOS and Android on the shared core. It sends files and notes, opens links, sends and receives links by a pairing code, and keeps the links it made. It has no file requests yet.

## Rules

- **Everything of the protocol stays in `packages/*`.** This app only hands in what the platform does differently, see the table in `docs/developer-guide/transfer.md`. Never copy crypto or API code in here.
- Pure modules of the web app (note editor, SSH keys, password generator, code input) are imported through `@web/*` instead of copied. Only modules without React and without the DOM. Before a real release they belong in a package.
- `index.ts` imports `src/crypto.ts` first, since Hermes has no Web Crypto and the core expects `globalThis.crypto`.
- **Never read a whole file into memory.** `src/lib/files.ts` reads and writes in pieces.
- No WebSocket for uploads: React Native never updates `bufferedAmount`, so there is no backpressure.
- A download goes through `File.createDownloadTask` to disk and is decrypted from there. The response body of `fetch` has no backpressure either.
- Received files lie decrypted in the cache until someone deletes them (`src/lib/received.ts`), so they are in no backup, but the system may clear them. A zip of several files is unpacked by `src/lib/unzip.ts` piece by piece and never beyond what the sender announced. A single file that is a zip itself stays as it is. `Paths.document` holds the settings and the list of links, so never open it to the Files app.
- `expo-media-library` is for iOS only and only adds, it never reads the library. `package.json` leaves it out of the Android build, so import it lazily behind a check of the platform.
- **Page or sheet.** Main steps are pages, what belongs to one of them is a sheet of the system (`formSheet` in `src/app/_layout.tsx`). Both use one set of colors: `page` below, `card` for what lies on it, `control` for what someone touches on a card. Never add a shade for a single screen.
- **The color of the instance lies over the whole ground**, on every tab, page and sheet alike (`ground` in `src/ui/page.tsx`), stronger at the top. It stays in place while the content scrolls, only below the picture of a sheet it scrolls along. What covers scrolling content at the top repeats that part of it (`strip`). A new full screen takes `ground`, never a plain color.
- **In the dark `card`, `control` and `line` are see-through.** So never use them to hide something: what floats takes `float`, a ring cut out of a card takes `solid`, a button on a picture `onPicture`, and a border nobody should see is `transparent`. `muted`, `danger` and `accentText` are moved until they read on the ground in any color, a test checks that.
- **Every screen starts with `TabPage`, `Page` or `Sheet` from `src/ui/page.tsx`.** They draw their own head and keep `contentInsetAdjustmentBehavior="never"`, so a list rests at offset zero. With the head of the system and automatic insets React Native restores a wrong offset, and the page jumps when it opens or when its content changes. For the same reason the tabs set `disableAutomaticContentInsets`.
- A sheet closes with its button or by pulling it down. It has no grabber.
- **The sides are not free either.** On an iPhone Duo the status bar and the tab bar can stand at the right. `TabPage`, `Page` and `Sheet` keep clear of them, anything drawn outside of these three has to add the insets itself. Nothing is reserved at the top then, so the distance there comes from `above`. A sheet measures its own sides, since it can stand in the middle of the window. Never lay out by the orientation or by the kind of device, and never take the width of the window for the width of the content. A menu as wide as its row is a `WideMenu`. In a wide window the content stays in the middle (`styles.column`), only the ground and the picture of a sheet fill it.
- The tab bar keeps its ground (`disableTransparentOnScrollEdge`). Before iOS 26 it would have none at the end of a page, and the text would show through.
- One transfer runs at a time (`src/lib/job.ts`). It outlives its sheet and goes on in the tile above the tabs: `BottomAccessory` on iOS 26 and later, drawn by the app elsewhere. Start one through `whenFree`. Its tile goes away with the link or the download it stands for.
- **A transfer goes on while the app is in the background**, since `modules/keep-running` keeps the app running, not since the system takes over the transfer. So no part of a file is written to disk for it, not even encrypted, and the server sees the same upload. iOS 26 does it with a `BGContinuedProcessingTask`, Android with a foreground service of the type `dataSync`. Older iOS gives about half a minute. What the system shows names no file, it shows on a locked screen.
- **A cancel leaves nothing on the server**, whenever it comes. Every way to stop a transfer goes through `cancelJob`.
- **What other apps share** comes in through `expo-sharing` and `src/lib/incoming.ts`, and only lands in the selection or in a note, never on a server by itself. The extension of iOS copies the files into the App Group and opens the app, which moves them into its cache and clears the group. On Android a shared address may point to a file of this app, so `isForeign` refuses those. Never resolve a shared text or address, Expo would open it.
- What someone puts together lives in `src/lib/outgoing.ts`, only in memory. The sheets of the note get the number of a block as a route parameter, never its content.
- Errors are alerts of the system. `Hint` and `Notice` are for what is true for as long as the page is open.
- Reports of abuse go to the address the operator set, to the website for servers on the public list, otherwise the app names the operator (`src/lib/report.ts`). A report holds the whole link, since nobody can check it without the key. The app only copies the link, and says before that whoever gets it can open the content. This is the only place where a link leaves the app without being shared or copied on purpose.
- What new links start with is saved per server, for files and notes apart. A value the server no longer offers goes back to its suggestion (`defaultsThatFit`), and a password the server requires cannot be switched off.
- **A note is written right in its cards** (`src/ui/note-cards.tsx`), a sheet is only for what belongs to one field or part: its name, a generated password, a key pair. Whatever adds a field gives it the keyboard through `focusField`, which waits for a sheet that closes.
- A template (`src/lib/note-templates.ts`) is a block of fields with names. The format knows no templates, so the recipient sees the title, the fields and the sign of a key. What only the editor knows, like the template or a part of a key that stays here, lives in `NoteDraft` and never goes out. Count and send notes through `outgoing` or `measureNote`, never through `blocksToSend`.
- The kinds of blocks have colors of their own in `src/lib/palette.ts`, the same on every server. They mark the sign of a block and nothing else.
- A row that was moved by hand must not animate to its new place again. `useBlockDrag` gives a dropped row a new key for that. While a card is held, the cards stay mounted below the short rows, since a gesture ends with its view.
- The frame of a video lies decrypted in the cache like the video, so it goes with it (`dropFrames`).
- Several files that someone looks at are all of the same size (`FileGrid`), only a single one is large. Where one small preview stands for all of them, it is a picture only when all are photos or videos (`isAlbum`), otherwise a stack called ZIP. Words never lie on a picture that may have words itself.
- What someone saved is confirmed by an alert, like an error. A mail to the support (`src/lib/support.ts`) names only the app, the system and the model of the device, never a link, a file or a server. The diagnostic log goes along only when the person says so. iOS attaches a file only in Apple Mail with an account, for any other mail app the log is the text of the mail (`src/lib/mailto.ts`), since the share menu cannot name a recipient. Some mail apps drop that text without a word, so the log is copied too and the person is told before to paste it if it is missing.
- **The diagnostic log takes no free text** (`src/lib/diagnostics.ts`). It knows a fixed list of events with fixed values, everything else is dropped. A new event needs a line in its schema, never a field for a message, a name or an address. An error goes in through `failureOf`, an action through `noted`. It lies in the cache, and the app never sends it on its own.
- Previews of sent files are small pictures in the encrypted list of links (`src/lib/preview.ts`). They never leave the device.
- **Photos, files and folders come from `modules/pick-files`**, not from the pickers of Expo, which copy every file one after another before they answer. This one answers as soon as the picker closes. `takeOver` in `src/lib/picking.ts` then copies several at once, and the page of the selection shows how far it is. A cancel removes everything that came with the same choice.
- **The limits of the server count while someone chooses**, not on sending (`src/ui/use-add-files.ts`). The picker for photos knows the limit, for files the app asks right after, and a folder that does not fit stays out as a whole. What still gets beyond, like after a change of the server or from another app, is a `Notice` with a way out.
- A chosen folder is one tile (`src/lib/selection.ts`) and keeps its subfolders in the zip. Files whose name starts with a dot stay out, since the person did not see them.
- The camera takes photos only, so the app asks for no microphone. The photo picker needs no permission.
- Text fields sit in `Page` or `Sheet`, whose `KeyboardAwareScrollView` moves a field only as far as the keyboard needs. Never add `automaticallyAdjustKeyboardInsets`, it pushes the field to the top on iOS.
- **Choosing a server.** `welcome.tsx` asks on a start without a fixed server, the sheet `server.tsx` changes it later. Both lead to `server-community`, `server-official` and `server-own`, which work without a server in use as well: there a tap only selects (`selected` in `src/lib/servers.ts`), otherwise it changes the server at once (`src/ui/use-connect.ts`). Official is what runs on `skysend.app`, so a second official server shows up by itself once it is on the public list.
- **Nothing is selected on the first start**, the person decides who gets the files. Later the one used last is.
- **Official and community servers stand right on the page**, each under a heading of their own, up to `SUGGESTED` of a kind with a row to all of them once there are more (`useServersOf` in `src/ui/servers.tsx`). `nearestFirst` puts the ones close to the region of the device first and mixes the rest anew on every start of the app, so no server gets all the uploads. The region comes from the settings of the device and never leaves it. Never ask for the location or look up the IP address for this.
- **The server in use shows where it matters**, as a `ServerCard`: on the start page and on Receive as a flat row above the tiles, together with how much of its quota is used, and right above the button in the last step before sending.
- **Every row of a server has a button for its limits** (`server-info.tsx`), next to the row and never in it, so both can be hit and read out. The sheet shows what the public list knows at once and asks the server itself only after that tap. What nobody told stays open, never guess a limit (`src/lib/limits.ts`). Which server it is stands in `inspected`, not in the route, since other apps can open a route.
- **In the last step only a server that takes everything can be chosen** (`src/lib/fitting.ts`). `send-options.tsx` puts what waits into `waiting`. The sheets gray out what the public list already rules out, with the reason: the size, the number of files, the longest expiry, the most downloads and what is switched off. Everything else, like the quota that is left and the values between, the server tells once someone taps on it, and when something does not fit the server before stays. Never drop a file or change a setting to make it fit.
- **Another server counts for now.** `chooseServer` never touches `startWith`, only the switch does, and the app never changes the server by itself.
- **Nobody waits for a server longer than `CONNECT_MS`.** After that the start page offers others, while the request goes on and the page comes back by itself with a late answer. This is for the config only, never for a transfer.
- A server on the public list may be down, the list says so and is up to 30 minutes old. Those stand grayed out below the others and cannot be chosen, only the own ones can still be tried. **Never connect to a server only to see whether it answers**, not before someone chooses it.
- `offline` in `src/lib/network.ts` means no network at all. A server in the own network needs no internet, so never ask for `isInternetReachable`.
- A link holds its key. It never goes into a route parameter, a log or an unencrypted file. The list of links is encrypted with a key from the keychain (`src/lib/links.ts`).
- **A link from outside** opens the app in two ways, and `src/app/+native-intent.ts` takes both before the router sees them. The page of a share on any server calls `skysend://?link=<encoded link>`, which names no page, so version 3.7.0 shows its start page. The links of `*.skysend.app` open directly, which both systems check against the files in `website/public/.well-known`. The domains are part of the signed app, so servers of others can never be added, and the list of public servers has nothing to do with it. Never change the address of the first way, the pages of released servers call it. Any app or page can call it, so it only looks a link up and shows its server. Downloading and showing a note take a tap.
- Opening a link never changes the chosen server or the list of servers, and works before one is chosen. So `open`, `transfer` and `download/[id]` stand outside of the guards in `src/app/_layout.tsx`, below the tabs, and must work without `settings.server`.
- **Nothing may lose the list of links**, the owner tokens in it exist nowhere else. A read that fails never leads to a write, a list no key opens is set aside, and a new list replaces the old one only once it is complete.
- A link counts as gone only when its own server says so (`isGone`), since a proxy answers with 404 as well while the server is down. When a server does not confirm a delete, the person may remove the link from this device only, with a warning that it may keep working.
- The sign-in (`src/lib/session.ts`) runs in the authentication window of the system, never in a web view. The session lies in the keychain and goes only to its server, and only with a request that needs it. A server without `oidcAppLogin` in its config cannot sign the app in, the page then says so.
- Copy through `src/lib/clipboard.ts`, and what is secret with `copySecret`, so no preview shows it.
- **The app shows its content only while someone uses it.** `modules/hide-content` puts the launch screen over it in the app switcher of iOS and keeps Android from storing a picture of it.
- `react-native-quick-crypto` brings an OpenSSL without support. `withOpenSsl` in `app.config.ts` replaces it for Android, `scripts/openssl-ios.sh` builds the same version for iOS on the first `pod install`. Remove both once the package brings a supported version.
- `UNUSED_PERMISSIONS` in `app.config.ts` takes out what packages ask for and the app never uses. After adding a package, look at the permissions of the finished APK (`aapt2 dump permissions`).
- Colors come from `useColors()`, derived from the `customColor` of the chosen server and green without one, building blocks from `src/ui`, texts from `src/i18n`. Prefer the control of the system (tabs, menus, sheets) over a drawn one.
- **The language is the one of the system.** The app has no setting for it, iOS and Android offer one per app. A new language needs a file in `src/i18n`, a line in `src/i18n/index.ts` and one in `LANGUAGES` of `app.config.ts`. A new text goes into all 16 files.
- Hermes has no `Intl.PluralRules`. `src/i18n/plurals.ts` holds the rules, a test compares them with the ones of Node.
- A note comes from someone else: text stays text, images never load, and only `safeUrl` decides what a link may open. A link received by pairing opens only after a tap. A table beyond `tablesThatFit` stays text, since every cell is a view.
- Packages of Expo have to match the SDK. `pnpm dlx expo-doctor` in this folder checks that.
- `@babel/core` stays on 7. Without the pin pnpm resolves 8 as a peer, which Expo's Babel plugins refuse.

`android/` and `ios/` are generated by `expo prebuild` from `app.config.ts` and never committed.

## App Store

- **The ID `app.skysend` never changes**, on iOS and Android. The share extension (`app.skysend.share`), the App Group (`group.app.skysend`) and the task in the background (`app.skysend.transfer`) come from it. With another ID the system sees another app, and people lose their list of links.
- The version comes from `package.json`, which the release tool sets. Apple gets it without `-beta.N`. The build number comes from `SKYSEND_BUILD_NUMBER`, which the iOS workflow sets. It is 1 without it, and Xcode counts it up on an upload by hand.
- The signing team never goes into the repo. For a build in Xcode, after `expo prebuild --clean` it is chosen in Xcode for both targets.
- The app and the extension each have a privacy manifest (`app.config.ts`). `pod install` adds to the one of the app what the packages need, the extension gets nothing added. A package that uses such an API without a manifest of its own needs a line there.
- `ITSAppUsesNonExemptEncryption` is left out, so App Store Connect asks about the encryption for every build. The iOS workflow answers as for the version in the store. Those answers hold only while the app is not sold in France.
- The store takes a Release archive only. The dev client takes itself and its texts out of it.

## iOS release

`.github/workflows/release.yml` builds the app next to everything else of a release and submits it to Apple as its last step. `.github/workflows/ios.yml` does the same by hand on `dev` or `main`, for a test run in TestFlight for example, its head describes the modes. Both share `ios-build.yml` and `ios-store.yml`.

- **Only a changed app goes to the store**, with the same version as the server and the CLI. `APP_PATHS` in `scripts/app-store.mjs` says what the app is built from. A change in `apps/mobile` always counts. A change of code it shares with the web app and the CLI counts only when a pull request has a line with the scope `mobile`, so **a fix in `packages/` that people with the app need gets its own line `- mobile: ...` under `## Changelog`**. Without one, the comment on the release pull request names the pull requests that were left out, and they come with the next version of the app. It is compared with the newest version Apple got, whether that one is out or still in review. A version Apple has already is never submitted twice.
- **A newer version replaces the one Apple still reviews.** The release takes the old one back once everything is built, and submits the new one in its place, with what is new in both. When Apple refused a version and waits for an answer, a release with a changed app stops before it builds anything.
- `Actions > Release > Run workflow` on `main` with `without-ios` and without dry run releases without the iOS app, when Apple or a certificate is in the way. The next release makes up for it.
- A release submits only while the repository variable `IOS_AUTO_SUBMIT` is `true`, otherwise it only uploads the build. After the approval the app comes out by itself. Nobody waits for the review.
- Only a run by hand with `testflight` gives the build to the testers. Their internal group in App Store Connect must not have the automatic distribution, or Apple gives them every build, also the one of a release.
- What is new in a version comes from the release notes: the lines with the scope `mobile`, also of releases that never got to the store, in English for every language. So the title of a pull request, or its lines under `## Changelog`, are what people read in the store. Lines that name Android stay out, since Apple refuses them. The address of the support ends every text. Everything else in the store is taken over from the version before, so change it in App Store Connect.
- The same text stands in a comment on the release preparation and on the release pull request, updated after every merge into `dev` (job `app-store-notes` in `.github/workflows/release-bot.yml`).
- The notes for the reviewers get fresh links to a file and a note on every submission. The lines `File: https://...` and `Note: https://...` in them have to stay.
- One job builds without the certificate (`scripts/build-ios.sh`), another one signs (`scripts/sign-ios.sh`) and installs nothing. Keep them apart, like for Android.
- Certificate, profiles and the key of the API are only in the GitHub environment `app-store`, which gives them to `main` and `dev`. Certificate and profiles end after a year, the script warns 30 days before. A new capability of the app needs new profiles.

## Android release

`.github/workflows/release.yml` builds the app for every release and attaches it as `skysend.apk`.

- **The signing key never changes.** Android refuses an update with another one, and people would lose their list of links with the old app.
- The version comes from `package.json`, which the release tool sets, and the version code from the version (`androidVersionCode`). Never set either by hand.
- One job builds without the key, another one signs with `scripts/sign-apk.sh` and installs nothing, so no code of a dependency runs next to the key. Keep them apart.
- The key is only in the GitHub environment `android-signing` (secrets `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`, variable `ANDROID_CERT_SHA256`), which gives it to `main` and `dev`. The script refuses an APK with another ID, version or certificate, a debuggable one and one built with `SKYSEND_DEV_HTTP`. A missing key stops the release before anything is published.
- `Actions > Release > Run workflow` on `dev` with dry run builds and signs the APK without publishing it. It is the artifact `android-apk` of the run.

## Commands

```bash
pnpm --filter @skysend/crypto --filter @skysend/note-format --filter @skysend/transfer build
pnpm --filter @skysend/mobile ios:device   # Release build on a connected iPhone, needs a Mac
pnpm --filter @skysend/mobile android      # Development build on an emulator or a phone
pnpm --filter @skysend/mobile start        # Metro for a development build
```

The end-to-end tests run on an Android emulator, see [e2e/CLAUDE.md](../../e2e/CLAUDE.md). `e2e/` in this folder is the entry of their test build, and nothing of it is in the app people get. Run them after a change to the crypto, a transfer, the list of links or a label the flows in `e2e/flows/` tap on:

```bash
pnpm test:e2e:app:build
pnpm test:e2e:app
```

The app has no `build` and no `dev` script on purpose, so the root commands leave it out. An Android build talks to a server without TLS only when it was generated with `SKYSEND_DEV_HTTP=1`.
