#!/usr/bin/env node
// Talks to App Store Connect for .github/workflows/release.yml, ios.yml, ios-build.yml and
// ios-store.yml. Without any package, since it runs next to the key of the API.
//
//   node scripts/app-store.mjs check [NOTES]      decides what the run does, for GITHUB_OUTPUT. A
//                                                 release hands over its notes.
//   node scripts/app-store.mjs testflight BUILD   waits until Apple has processed the build, and with
//                                                 DISTRIBUTE=true gives it to the internal testers
//   node scripts/app-store.mjs prepare [BUILD]    fills in the version in the store, with the
//                                                 newest build if none is named
//   node scripts/app-store.mjs submit [BUILD]     the same, and submits it for review. Takes back an
//                                                 older version that Apple still reviews.
//   node scripts/app-store.mjs fill BUILD         what submit does up to the submission, for a release
//   node scripts/app-store.mjs send               submits the version that fill left, as the last step
//                                                 of a release
//   node scripts/app-store.mjs whats-new SINCE NOTES
//                                                 makes the text "What's New" out of the release
//                                                 notes in the file NOTES and those of the releases
//                                                 since the version in the store, needs no key
//   node scripts/app-store.mjs preview SINCE NOTES COMMENT
//                                                 writes a comment with that text into the file
//                                                 COMMENT, for the pull requests of a release
//
// The version comes from package.json. Texts, pictures, the contact and the answers about the
// encryption are taken over from the version in the store, nothing of it is made up here.
import { execFileSync } from "node:child_process";
import { createPrivateKey, randomUUID, sign } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "..");
const BUNDLE_ID = "app.skysend";

/** Versions Apple still lets us change. */
const EDITABLE = [
  "PREPARE_FOR_SUBMISSION",
  "READY_FOR_REVIEW",
  "DEVELOPER_REJECTED",
  "REJECTED",
  "METADATA_REJECTED",
  "INVALID_BINARY",
];
const LIVE = ["READY_FOR_DISTRIBUTION", "READY_FOR_SALE"];
/** Versions that are over. Any other one is on its way, and Apple takes only one at a time. */
const OVER = [...LIVE, "REPLACED_WITH_NEW_VERSION"];

/** Approved, on the way into the store. */
const COMING_OUT = ["ACCEPTED", "PENDING_APPLE_RELEASE", "PROCESSING_FOR_DISTRIBUTION"];
/** Can be taken back before Apple is done with it. */
const IN_REVIEW = ["WAITING_FOR_EXPORT_COMPLIANCE", "WAITING_FOR_REVIEW", "IN_REVIEW"];
/** Never got to Apple, or was taken back: what changed in it still has to go there. */
const NOT_HANDED_IN = [
  "PREPARE_FOR_SUBMISSION",
  "READY_FOR_REVIEW",
  "DEVELOPER_REJECTED",
  "INVALID_BINARY",
];

/**
 * What the app is built from. A test compares the modules of the web app with its imports. Only the
 * first one is the app itself. The others are shared with the web app and the CLI, so a change there
 * says nothing about the app, see `worthAVersion`.
 */
export const APP_PATHS = [
  "apps/mobile",
  "packages/crypto",
  "packages/note-format",
  "packages/transfer",
  "apps/web/src/lib/code-languages.ts",
  "apps/web/src/lib/note-editor.ts",
  "apps/web/src/lib/pair-code-input.ts",
  "apps/web/src/lib/password-generator.ts",
  "apps/web/src/lib/ssh-keygen.ts",
];
const OWN = APP_PATHS[0];
const LOCKED = APP_PATHS.slice(0, 4);
const NOT_IN_THE_APP = [
  /(^|\/)(CLAUDE\.md|stryker\.config\.mjs|vitest\.config\.\w+|tsconfig\.test\.json)$/,
  /^(apps|packages)\/[^/]+\/(tests|e2e|android)\//,
  /^apps\/mobile\/modules\/[^/]+\/android\//,
];

/** For a version whose release notes have no line about the app. */
const NOTHING_TOLD = "Improvements and bug fixes.";
/** Ends every text, after an empty line. */
const SUPPORT = "\n\nQuestions or problems? Write to support@skysend.app";
/** The most characters Apple takes. */
const MAX_TEXT = 4000;
/** Release bot finds its comment by this line. */
const PREVIEW_MARKER = "<!-- skysend:app-store-notes -->";

const stateOf = (version) => version.attributes.appVersionState ?? version.attributes.appStoreState;
const nameOf = (version) => version.attributes.versionString;

export function compareVersions(a, b) {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  return x[0] - y[0] || (x[1] ?? 0) - (y[1] ?? 0) || (x[2] ?? 0) - (y[2] ?? 0);
}

/** The version people have now. */
export function liveVersion(versions) {
  return versions
    .filter((version) => LIVE.includes(stateOf(version)))
    .sort((a, b) => compareVersions(nameOf(b), nameOf(a)))[0];
}

/** The versions Apple got, the newest first. The app is compared with the first one. */
export function handedIn(versions) {
  return versions
    .filter((version) => !NOT_HANDED_IN.includes(stateOf(version)))
    .map(nameOf)
    .sort((a, b) => compareVersions(b, a));
}

/**
 * Tells the builds of one version apart for Apple, which wants a higher one every time. Made of the
 * time in UTC, since a release and a run by hand count their runs on their own: 26.1230.2352.
 */
export function buildNumber(now) {
  const two = (value) => String(value).padStart(2, "0");
  const day = Number(`${now.getUTCMonth() + 1}${two(now.getUTCDate())}`);
  const time = Number(`${now.getUTCHours()}${two(now.getUTCMinutes())}`);
  return `${now.getUTCFullYear() % 100}.${day}.${time}`;
}

/**
 * What a run does. `mode` is `release` after a release, otherwise what someone chose by hand. A
 * release may leave out the app, a run by hand that cannot work fails and says why. `since` is the
 * version the app was compared with, `shared` says that code it shares changed but not the app, `refused` says that Apple waits for an answer to a refusal,
 * and `withoutApp` that someone started the release without the iOS app.
 */
export function decide({
  mode,
  version,
  versions,
  changed = true,
  shared = false,
  since,
  autoSubmit = false,
  refused = false,
  withoutApp = false,
}) {
  const beta = version.includes("-");
  const number = version.replace(/-.*/, "");
  const same = versions.find((v) => nameOf(v) === number);
  const live = liveVersion(versions);
  let taken;
  if (same && !EDITABLE.includes(stateOf(same)))
    taken = `${number} is with Apple already (${stateOf(same)}).`;
  else if (live && compareVersions(number, nameOf(live)) <= 0)
    taken = `${number} is not higher than ${nameOf(live)}, the version in the store.`;

  if (mode === "release") {
    const reason =
      (withoutApp && "Started without the iOS app, the next release makes up for it.") ||
      (beta && `${version} is a beta, the store gets releases only.`) ||
      taken ||
      (!changed &&
        (shared
          ? `Since ${since ?? nameOf(live)} only code changed that the app shares with the web app and the CLI, and no pull request has a line about the app.`
          : `The app did not change since ${since ?? nameOf(live)}.`));
    if (reason) return { build: false, submit: "", reason };
    if (refused)
      throw new Error(
        "Apple refused an earlier version and waits for an answer. Answer it in App Store Connect and run the failed jobs again, or start the release by hand without the iOS app. Nothing was published.",
      );
    return { build: true, submit: autoSubmit ? "submit" : "", reason: `The app changed.` };
  }
  if (taken)
    throw new Error(`${taken} The release preparation sets the next version, merge it first.`);
  if (beta && mode !== "testflight")
    throw new Error(`${version} is a beta, the store gets releases only.`);
  const known = {
    testflight: { build: true, submit: "" },
    "testflight-submit": { build: true, submit: "submit" },
    prepare: { build: false, submit: "prepare" },
    submit: { build: false, submit: "submit" },
  }[mode];
  if (!known) throw new Error(`Unknown mode ${mode}`);
  return { ...known, reason: `Started by hand (${mode}).` };
}

/** The part of pnpm-lock.yaml that names the packages of a workspace. */
export function lockedPackages(lock, workspace) {
  const lines = lock.split("\n");
  const start = lines.indexOf(`  ${workspace}:`);
  if (start < 0) return "";
  const end = lines.findIndex((line, i) => i > start && /^( {2})?\S/.test(line));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

/** The files of a diff that change the app people get. A package.json counts by its content. */
export function filesOfTheApp(files) {
  return files.filter(
    (file) => !file.endsWith("/package.json") && !NOT_IN_THE_APP.some((other) => other.test(file)),
  );
}

function git(...args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 });
}

/** A package.json without its version, which every release changes. */
function manifest(commit, file) {
  try {
    return JSON.stringify({ ...JSON.parse(git("show", `${commit}:${file}`)), version: "" });
  } catch {
    return undefined;
  }
}

/**
 * Whether the changes of the app are worth a version in the store. A change of the app itself always
 * is. Code it shares may change for the web app or the CLI alone, and no tool can tell, so there the
 * pull request says it with a line about the app in the release notes.
 */
export function worthAVersion({ own, shared }, notes) {
  const changed = own.length > 0 || (shared.length > 0 && mobileLines(notes).length > 0);
  return { changed, shared: !changed && shared.length > 0 };
}

/** What changed in the app since a release, apart for the app itself and the code it shares. */
function changesOfTheApp(since) {
  const files = git("diff", "--name-only", since, "HEAD", "--", ...APP_PATHS)
    .split("\n")
    .filter(Boolean);
  const [before, now] = [since, "HEAD"].map((commit) => git("show", `${commit}:pnpm-lock.yaml`));
  const found = [
    ...filesOfTheApp(files),
    ...files.filter(
      (file) => file.endsWith("/package.json") && manifest(since, file) !== manifest("HEAD", file),
    ),
    ...LOCKED.filter((path) => lockedPackages(before, path) !== lockedPackages(now, path)).map(
      (path) => `pnpm-lock.yaml (${path})`,
    ),
  ];
  const isOwn = (file) => file.startsWith(`${OWN}/`) || file.includes(`(${OWN})`);
  const own = found.filter(isOwn);
  const shared = found.filter((file) => !isOwn(file));
  for (const file of own) console.log(`  ${file}`);
  for (const file of shared) console.log(`  ${file} (shared)`);
  return { own, shared };
}

/** The pull requests that changed code the app shares, like "#195". */
function sharedPullRequests(since) {
  const subjects = git(
    "log",
    "--first-parent",
    "--format=%s",
    `${since}..HEAD`,
    "--",
    ...APP_PATHS.filter((path) => path !== OWN),
  );
  // Of a squash at the end, of a merge commit at the start.
  const numbers = subjects
    .split("\n")
    .map(
      (subject) => (/^Merge pull request (#\d+)/.exec(subject) ?? /\((#\d+)\)$/.exec(subject))?.[1],
    );
  return [...new Set(numbers.filter(Boolean))];
}

/**
 * The `mobile` lines of release notes without names, numbers and Markdown. Lines about Android stay
 * out, Apple refuses texts that name it.
 */
function mobileLines(notes) {
  return notes
    .flatMap((text) => [...text.matchAll(/^- \*\*mobile\*\*: (.+)$/gm)])
    .map((match) =>
      match[1]
        .replace(/ by `?@.*$/, "")
        .replace(/\s*\(\[GHSA-[^)]*\)\)/g, "")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/`|\*\*/g, "")
        .trim(),
    )
    .filter((line) => line && !/android|google play|\bapk\b/i.test(line));
}

/** What is new in the app, from release notes with the newest first. The address of the support comes last. */
export function whatsNew(notes) {
  const unique = [...new Set(mobileLines(notes).map((line) => `• ${line}`))];
  while (unique.join("\n").length + SUPPORT.length > MAX_TEXT) unique.pop();
  return (unique.join("\n") || NOTHING_TOLD) + SUPPORT;
}

/** The comment on a pull request of a release: the text for the store, or why it gets nothing. */
export function previewComment({
  version,
  live,
  changed,
  shared = false,
  pullRequests = [],
  text,
  unchangedSince,
}) {
  const versions = [
    { attributes: { versionString: live, appVersionState: "READY_FOR_DISTRIBUTION" } },
  ];
  const { build, reason } = decide({ mode: "release", version, versions, changed, shared });
  const from = pullRequests.length ? ` (${pullRequests.join(", ")})` : "";
  return [
    PREVIEW_MARKER,
    build ? `# App Store release notes of v${version}` : `# No iOS app with v${version}`,
    "",
    ...(build
      ? [
          ...(unchangedSince
            ? [
                `The app did not change since ${unchangedSince}. If Apple has that version already, the App Store gets nothing with this release.`,
                "",
              ]
            : []),
          `The text "What's New" as the app gets it in the App Store, in every language. It is made of the \`mobile\` lines of the release notes and updated after every merge into \`dev\`. Lines that name Android are left out.`,
          "",
          "```text",
          text,
          "```",
        ]
      : [
          `${reason} The App Store gets nothing with this release.`,
          ...(shared && !version.includes("-")
            ? [
                "",
                `**Please check:** if one of the changes to the shared code${from} matters to people with the iPhone app, add a line like \`- mobile: Fix ...\` under \`## Changelog\` in the description of its pull request, merged or not. Then the release brings the iOS app too. Otherwise the change comes with the next version of the app.`,
              ]
            : []),
        ]),
    "",
  ].join("\n");
}

/** The notes for the reviewers with fresh links to a file and a note, since the old ones expire. */
export function withLinks(notes, links) {
  let text = notes;
  for (const [label, url] of Object.entries(links)) {
    if (!/^https:\/\/[^\s#]+#\S+$/.test(url ?? "")) throw new Error(`No link for "${label}"`);
    const line = new RegExp(`^${label}: https://\\S+[ \\t]*$`, "gm");
    if (text.match(line)?.length !== 1)
      throw new Error(`The notes for the reviewers need exactly one line "${label}: https://..."`);
    text = text.replace(line, () => `${label}: ${url}`);
  }
  return text;
}

// ─── App Store Connect ───────────────────────────────────────

function env(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function token() {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = [
    part({ alg: "ES256", kid: env("ASC_KEY_ID"), typ: "JWT" }),
    part({ iss: env("ASC_ISSUER_ID"), iat: now, exp: now + 600, aud: "appstoreconnect-v1" }),
  ].join(".");
  const key = createPrivateKey(env("ASC_KEY_P8"));
  const signature = sign("sha256", Buffer.from(head), { key, dsaEncoding: "ieee-p1363" });
  return `${head}.${signature.toString("base64url")}`;
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** How long to wait before asking Apple again. */
const WAIT = Number(process.env.ASC_WAIT ?? 30_000);

/** What Apple says about a request it refused. What is missing for a review stands in `meta`. */
function reasonsOf(text) {
  try {
    const errors = JSON.parse(text).errors ?? [];
    const more = errors.flatMap((error) =>
      Object.values(error.meta?.associatedErrors ?? {}).flat(),
    );
    return [...errors, ...more].map((error) => error.detail ?? error.title).join(" | ");
  } catch {
    return "";
  }
}

/** Reads again when Apple is busy, but never repeats a write. */
async function api(method, path, body) {
  const url = new URL(path, process.env.ASC_BASE ?? "https://api.appstoreconnect.apple.com");
  for (let attempt = 1; ; attempt++) {
    const last = method !== "GET" || attempt === 5;
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    }).catch((error) => {
      if (last) throw new Error(`${method} ${url.pathname}: ${error.cause?.code ?? error.message}`);
    });
    const text = await res?.text();
    if (res?.ok) return text ? JSON.parse(text) : null;
    if (res?.status === 404 && method === "GET") return null;
    if (res && (last || (res.status !== 429 && res.status < 500)))
      throw new Error(`${method} ${url.pathname}: ${res.status} ${reasonsOf(text)}`);
    await pause((attempt * WAIT) / 6);
  }
}

async function all(path) {
  const data = [];
  for (let next = path; next;) {
    const page = await api("GET", next);
    data.push(...(page?.data ?? []));
    next = page?.links?.next;
  }
  return data;
}

const ref = (type, id) => ({ data: { type, id } });
const patch = (type, id, attributes) =>
  api("PATCH", `/v1/${type}/${id}`, { data: { type, id, attributes } });
const create = async (type, attributes, relationships) =>
  (await api("POST", `/v1/${type}`, { data: { type, attributes, relationships } })).data;

async function readApp() {
  const found = await all(`/v1/apps?filter[bundleId]=${BUNDLE_ID}`);
  const app = found.find((a) => a.attributes.bundleId === BUNDLE_ID);
  if (!app) throw new Error(`The key does not see ${BUNDLE_ID}`);
  return app;
}

const readVersions = (app) => all(`/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS`);

function readBuilds(app, version, build) {
  const filter = build ? `&filter[version]=${build}` : "";
  return all(
    `/v1/builds?filter[app]=${app.id}&filter[preReleaseVersion.version]=${version}${filter}&sort=-uploadedDate`,
  );
}

/** Answers the question about the encryption as for the version in the store, which Apple took. */
async function answerEncryption(build, live) {
  if (typeof build.attributes.usesNonExemptEncryption === "boolean") return;
  const before = live && (await api("GET", `/v1/appStoreVersions/${live.id}/build`))?.data;
  const answer = before?.attributes.usesNonExemptEncryption;
  if (typeof answer !== "boolean")
    throw new Error("No earlier answer about the encryption, answer it in App Store Connect");
  if (answer) {
    const declaration = (await api("GET", `/v1/builds/${before.id}/appEncryptionDeclaration`))
      ?.data;
    if (!declaration)
      throw new Error("The build in the store has no declaration, answer it in App Store Connect");
    await api(
      "PATCH",
      `/v1/builds/${build.id}/relationships/appEncryptionDeclaration`,
      ref("appEncryptionDeclarations", declaration.id),
    );
  } else await patch("builds", build.id, { usesNonExemptEncryption: false });
  console.log(`Answered the question about the encryption as for ${nameOf(live)}.`);
}

/** The answers about the encryption hold only while the app is not sold in France. */
async function checkCountries(app) {
  const availability = (await api("GET", `/v1/apps/${app.id}/appAvailabilityV2`))?.data;
  const countries = availability
    ? await all(
        `/v2/appAvailabilities/${availability.id}/territoryAvailabilities?include=territory&limit=50`,
      )
    : [];
  const france = countries.find((country) => country.relationships.territory.data.id === "FRA");
  if (france?.attributes.available !== false)
    throw new Error("The app is open in France, which needs a declaration of its encryption first");
}

/** The version in the store that can be filled in, a new one if there is none. */
async function editableVersion(app, versions, live, number) {
  const wanted = { versionString: number, releaseType: "AFTER_APPROVAL" };
  const editable = versions.find((version) => EDITABLE.includes(stateOf(version)));
  if (editable) {
    if (nameOf(editable) !== number)
      console.log(`${nameOf(editable)} never came out, it becomes ${number}.`);
    if (Object.entries(wanted).some(([key, value]) => editable.attributes[key] !== value))
      await patch("appStoreVersions", editable.id, wanted);
    return editable;
  }
  const waiting = versions.find((version) => !OVER.includes(stateOf(version)));
  if (waiting)
    throw new Error(`${nameOf(waiting)} is ${stateOf(waiting)}, Apple takes one version at a time`);
  const { copyright } = live.attributes;
  return create(
    "appStoreVersions",
    { platform: "IOS", ...wanted, copyright },
    { app: ref("apps", app.id) },
  );
}

async function fillReviewNotes(version, live) {
  const links = { File: process.env.REVIEW_FILE_URL, Note: process.env.REVIEW_NOTE_URL };
  const read = async ({ id }) =>
    (await api("GET", `/v1/appStoreVersions/${id}/appStoreReviewDetail`))?.data;
  const own = await read(version);
  if (own?.attributes.notes)
    return patch("appStoreReviewDetails", own.id, {
      notes: withLinks(own.attributes.notes, links),
    });

  const old = (await read(live))?.attributes;
  if (!old?.notes) throw new Error("The version in the store has no notes for the reviewers");
  const attributes = {
    contactFirstName: old.contactFirstName,
    contactLastName: old.contactLastName,
    contactPhone: old.contactPhone,
    contactEmail: old.contactEmail,
    demoAccountRequired: old.demoAccountRequired,
    notes: withLinks(old.notes, links),
  };
  if (own) return patch("appStoreReviewDetails", own.id, attributes);
  return create("appStoreReviewDetails", attributes, {
    appStoreVersion: ref("appStoreVersions", version.id),
  });
}

const readSubmissions = (app, ...states) =>
  all(
    `/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=IOS&filter[state]=${states.join()}`,
  );
const readItems = (submission) =>
  all(`/v1/reviewSubmissions/${submission.id}/items?include=appStoreVersion`);
const holds = (item, version) => item.relationships?.appStoreVersion?.data?.id === version.id;

/** Asks Apple to stop the review of a version. */
async function cancelReview(app, version) {
  const states = ["WAITING_FOR_REVIEW", "IN_REVIEW", "CANCELING"];
  for (const submission of await readSubmissions(app, ...states)) {
    // An earlier attempt of this run asked already.
    if (submission.attributes.state === "CANCELING") return;
    const items = await readItems(submission);
    if (!items.some((item) => holds(item, version))) continue;
    if (items.some((item) => !holds(item, version)))
      throw new Error("The submission holds something else too, look at it in App Store Connect");
    await api("PATCH", `/v1/reviewSubmissions/${submission.id}`, {
      data: { type: "reviewSubmissions", id: submission.id, attributes: { canceled: true } },
    });
    return;
  }
  throw new Error("There is no submission that can be taken back");
}

/**
 * Makes room for a new version, since Apple takes one at a time: takes back one that is still in
 * review, and lets one come out that was approved already. Returns the versions as they are then.
 */
async function makeRoom(app, name) {
  const end = Date.now() + 60 * WAIT;
  let refusal;
  let canceled = false;
  for (;;) {
    const versions = await readVersions(app);
    const waiting = versions.find((v) => ![...OVER, ...EDITABLE].includes(stateOf(v)));
    if (!waiting) return versions;
    const what = `${nameOf(waiting)} is ${stateOf(waiting)}`;
    if (compareVersions(nameOf(waiting), name) > 0)
      throw new Error(`${what} and newer than ${name}, it stays as it is`);
    if (IN_REVIEW.includes(stateOf(waiting))) {
      // Refused, and not because Apple approved it in this very moment.
      if (refusal)
        throw new Error(
          `${what} and Apple does not let it be taken back (${refusal}). Look at it in App Store Connect and run the failed jobs again.`,
        );
      if (!canceled) {
        console.log(`${what}, taking it back.`);
        await cancelReview(app, waiting).then(
          () => (canceled = true),
          (error) => (refusal = error.message),
        );
      }
    } else if (COMING_OUT.includes(stateOf(waiting))) console.log(`${what}, waiting for it.`);
    else throw new Error(`${what}, finish it in App Store Connect first`);
    if (Date.now() > end)
      throw new Error(`${what} for too long. Run the failed jobs again once it is over.`);
    await pause(WAIT);
  }
}

async function sendToReview(app, version) {
  const open = await readSubmissions(app, "READY_FOR_REVIEW", "UNRESOLVED_ISSUES");
  if (open.some((submission) => submission.attributes.state === "UNRESOLVED_ISSUES"))
    throw new Error("Apple refused an earlier submission, answer it in App Store Connect first");
  const submission =
    open[0] ??
    (await create("reviewSubmissions", { platform: "IOS" }, { app: ref("apps", app.id) }));
  const items = await readItems(submission);
  if (items.some((item) => !holds(item, version)))
    throw new Error("The open submission holds something else, look at it in App Store Connect");
  if (!items.length)
    await create("reviewSubmissionItems", undefined, {
      reviewSubmission: ref("reviewSubmissions", submission.id),
      appStoreVersion: ref("appStoreVersions", version.id),
    });
  await patch("reviewSubmissions", submission.id, { submitted: true });
}

// ─── Commands ────────────────────────────────────────────────

const packageVersion = () => JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;

function report(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n`);
}

const tags = () =>
  git("tag", "--list", "v*")
    .split("\n")
    .map((tag) => tag.slice(1))
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
    .sort((a, b) => compareVersions(b, a));

/** The release before this one. */
const releasedBefore = (version) =>
  tags().find((tag) => compareVersions(tag, version.replace(/-.*/, "")) < 0);

async function askApple(mode) {
  const app = await readApp();
  const versions = await readVersions(app);
  const live = liveVersion(versions);
  if (mode !== "release") return { versions, live };
  const known = tags();
  const since = handedIn(versions).find((v) => known.includes(v));
  const refused = (await readSubmissions(app, "UNRESOLVED_ISSUES")).length > 0;
  return { versions, live, since, refused };
}

/** Whether the app of this release belongs in the store, seen from a version that is there. */
function compare(since, file) {
  console.log(`Changes of the app since ${since}:`);
  const changes = changesOfTheApp(`v${since}`);
  // Only then, since the notes of other releases come from GitHub.
  const notes = !changes.own.length && changes.shared.length ? notesSince(since, file) : [];
  return worthAVersion(changes, notes);
}

async function check(file) {
  const mode = env("MODE");
  const version = packageVersion();
  if (mode === "release" && !file) throw new Error("Name the file with the notes of the release");
  const withoutApp = process.env.WITHOUT_APP === "true";
  let apple;
  try {
    apple = await askApple(mode);
  } catch (error) {
    // A release that does not touch the app never hangs on Apple.
    const before = releasedBefore(version);
    if (mode !== "release" || !(withoutApp || (before && !compare(before, file).changed)))
      throw error;
    console.log(
      `::warning::Apple did not answer, the release goes on without it: ${error.message}`,
    );
    apple = { versions: [], since: before };
  }
  const { versions, live, since, refused } = apple;
  const { changed, shared } =
    mode === "release" && since ? compare(since, file) : { changed: true, shared: false };
  const autoSubmit = process.env.AUTO_SUBMIT === "true";
  const { build, submit, reason } = decide({
    mode,
    version,
    versions,
    changed,
    shared,
    since,
    autoSubmit,
    refused,
    withoutApp,
  });
  const number = buildNumber(new Date());
  report(`${version}: ${reason} Build: ${build ? number : "no"}. Store: ${submit || "no"}.`);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `build=${build}\nsubmit=${submit}\nsince=${live ? nameOf(live) : ""}\nnumber=${number}\n`,
    );
}

/** From the notes of this version, and of the releases before it that never got to the store. */
function notesSince(since, file) {
  if (!since || !file) throw new Error("Name the version in the store and the file with the notes");
  const version = packageVersion();
  const between = tags()
    .filter((v) => compareVersions(v, since) > 0 && compareVersions(v, version) < 0)
    .map((v) =>
      execFileSync("gh", ["release", "view", `v${v}`, "--json", "body", "--jq", ".body"], {
        cwd: ROOT,
        encoding: "utf8",
      }),
    );
  return [readFileSync(file, "utf8"), ...between];
}

function tellWhatsNew(since, file) {
  const text = whatsNew(notesSince(since, file));
  report(`What's New in ${packageVersion()}:\n\n${text}`);
  if (!process.env.GITHUB_OUTPUT) return;
  const end = randomUUID();
  appendFileSync(process.env.GITHUB_OUTPUT, `whats-new<<${end}\n${text}\n${end}\n`);
}

function preview(since, file, comment) {
  if (!comment) throw new Error("Name the file for the comment");
  const version = packageVersion();
  const text = whatsNew(notesSince(since, file));
  // Submitted before the release and out already: the comment stays as it was.
  if (compareVersions(version.replace(/-.*/, ""), since) <= 0)
    return report(`The store has ${since} already.`);
  const { changed, shared } = compare(since, file);
  const before = releasedBefore(version);
  const body = previewComment({
    version,
    live: since,
    changed,
    shared,
    pullRequests: shared ? sharedPullRequests(`v${since}`) : [],
    unchangedSince:
      changed && before && before !== since && !compare(before, file).changed ? before : undefined,
    text,
  });
  writeFileSync(comment, body);
  report(body);
}

/**
 * Gives a build to the internal testers. Only for a run by hand: Apple gives every build to the
 * groups with automatic distribution by itself, so the group of the testers must not have it.
 */
async function distribute(app, build) {
  const groups = (await all(`/v1/betaGroups?filter[app]=${app.id}&limit=200`)).filter(
    ({ attributes }) => attributes.isInternalGroup,
  );
  const own = groups.filter(({ attributes }) => !attributes.hasAccessToAllBuilds);
  if (!groups.length)
    console.log("::warning::There is no internal group, so nobody gets the build.");
  for (const group of own)
    await api("POST", `/v1/betaGroups/${group.id}/relationships/builds`, {
      data: [{ type: "builds", id: build.id }],
    });
}

async function testflight(number) {
  if (!number) throw new Error("Name the build");
  const version = packageVersion().replace(/-.*/, "");
  const app = await readApp();
  const end = Date.now() + 60 * 60_000;
  while (Date.now() < end) {
    const [build] = await readBuilds(app, version, number);
    const state = build?.attributes.processingState;
    if (state === "VALID") {
      await answerEncryption(build, liveVersion(await readVersions(app)));
      if (process.env.DISTRIBUTE === "true") await distribute(app, build);
      return report(`${version} (${number}) is processed.`);
    }
    if (state && state !== "PROCESSING")
      throw new Error(`Apple refused ${version} (${number}), ${state}. Its mail says why.`);
    console.log(state ? "Apple is processing the build." : "The build is not at Apple yet.");
    await pause(WAIT);
  }
  throw new Error(
    `${version} (${number}) is not ready after an hour. Look for a mail from Apple, or run this job again.`,
  );
}

async function fillIn(number, mode) {
  const name = packageVersion();
  const text = env("WHATS_NEW");
  const app = await readApp();
  let versions = await readVersions(app);
  // Once more, since a lot can have happened after the check at the start of the run.
  decide({ mode: mode === "fill" ? "submit" : mode, version: name, versions });
  let live = liveVersion(versions);
  if (!live) throw new Error("There is no version in the store to take the texts from");
  const build = (await readBuilds(app, name, number)).find(
    ({ attributes }) => attributes.processingState === "VALID" && !attributes.expired,
  );
  if (!build) throw new Error(`Apple has no finished build of ${name} ${number ?? ""}`);
  await checkCountries(app);
  await answerEncryption(build, live);
  // Only now, when nothing is known that would keep the new version from being submitted.
  if (mode !== "prepare") {
    if ((await readSubmissions(app, "UNRESOLVED_ISSUES")).length)
      throw new Error("Apple refused an earlier submission, answer it in App Store Connect first");
    versions = await makeRoom(app, name);
    live = liveVersion(versions);
  }

  const version = await editableVersion(app, versions, live, name);
  const languages = await all(`/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`);
  if (!languages.length) throw new Error(`${name} has no texts in App Store Connect`);
  for (const { id } of languages)
    await patch("appStoreVersionLocalizations", id, {
      whatsNew: text,
    });
  await fillReviewNotes(version, live);
  await api(
    "PATCH",
    `/v1/appStoreVersions/${version.id}/relationships/build`,
    ref("builds", build.id),
  );
  const title = `${name} (${build.attributes.version})`;
  if (mode !== "submit") return report(`${title} is filled in, but not submitted.`);
  await sendToReview(app, version);
  report(`${title} is submitted. It comes out by itself once Apple approves it.`);
}

/** The last step of a release. Safe to run again. */
async function send() {
  const name = packageVersion();
  const app = await readApp();
  const version = (await readVersions(app)).find((v) => nameOf(v) === name);
  if (!version) throw new Error(`${name} is not filled in yet`);
  if (!EDITABLE.includes(stateOf(version)))
    return report(`${name} is with Apple already (${stateOf(version)}).`);
  await sendToReview(app, version);
  report(`${name} is submitted. It comes out by itself once Apple approves it.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, build, file, comment] = process.argv.slice(2);
  const run = {
    check: () => check(build),
    testflight: () => testflight(build),
    prepare: () => fillIn(build, "prepare"),
    submit: () => fillIn(build, "submit"),
    fill: () => fillIn(build, "fill"),
    send,
    "whats-new": () => tellWhatsNew(build, file),
    preview: () => preview(build, file, comment),
  }[command];
  try {
    if (!run)
      throw new Error("Use check, testflight, prepare, submit, fill, send, whats-new or preview");
    await run();
  } catch (error) {
    console.log(`::error::${error.message.replaceAll("\n", " ")}`);
    process.exitCode = 1;
  }
}
