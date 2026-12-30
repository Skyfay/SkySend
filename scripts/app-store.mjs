#!/usr/bin/env node
// Talks to App Store Connect for .github/workflows/ios.yml. Without any package, since it runs next
// to the key of the API.
//
//   node scripts/app-store.mjs check              decides what the run does, for GITHUB_OUTPUT
//   node scripts/app-store.mjs testflight BUILD   waits until Apple has processed the build
//   node scripts/app-store.mjs prepare [BUILD]    fills in the version in the store, with the
//                                                 newest build if none is named
//   node scripts/app-store.mjs submit [BUILD]     the same, and submits it for review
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

/** What the app is built from. A test compares the modules of the web app with its imports. */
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

/**
 * What a run does. `mode` is `release` after a release, otherwise what someone chose by hand. A
 * release may leave out the app, a run by hand that cannot work fails and says why.
 */
export function decide({ mode, version, versions, changed = true, autoSubmit = false }) {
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
      (beta && `${version} is a beta, the store gets releases only.`) ||
      taken ||
      (!changed && `The app did not change since ${nameOf(live)}.`);
    if (reason) return { build: false, submit: "", reason };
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

function appChanged(since) {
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
  for (const file of found) console.log(`  ${file}`);
  return found.length > 0;
}

/**
 * What is new in the app, from release notes with the newest first: their `mobile` lines without
 * names, numbers and Markdown. Lines about Android stay out, Apple refuses texts that name it. The
 * address of the support comes last.
 */
export function whatsNew(notes) {
  const lines = notes
    .flatMap((text) => [...text.matchAll(/^- \*\*mobile\*\*: (.+)$/gm)])
    .map((match) =>
      match[1]
        .replace(/ by `?@.*$/, "")
        .replace(/\s*\(\[GHSA-[^)]*\)\)/g, "")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/`|\*\*/g, "")
        .trim(),
    )
    .filter((line) => line && !/android|google play|\bapk\b/i.test(line))
    .map((line) => `• ${line}`);
  const unique = [...new Set(lines)];
  while (unique.join("\n").length + SUPPORT.length > MAX_TEXT) unique.pop();
  return (unique.join("\n") || NOTHING_TOLD) + SUPPORT;
}

/** The comment on a pull request of a release: the text for the store, or why it gets nothing. */
export function previewComment({ version, live, changed, text }) {
  const versions = [
    { attributes: { versionString: live, appVersionState: "READY_FOR_DISTRIBUTION" } },
  ];
  const { build, reason } = decide({ mode: "release", version, versions, changed });
  return [
    PREVIEW_MARKER,
    `# App Store release notes of v${version}`,
    "",
    ...(build
      ? [
          `The text "What's New" as the app gets it in the App Store, in every language. It is made of the \`mobile\` lines of the release notes and updated after every merge into \`dev\`. Lines that name Android are left out.`,
          "",
          "```text",
          text,
          "```",
        ]
      : [`${reason} The App Store gets nothing with this release.`]),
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
    await pause(attempt * 5000);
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

async function sendToReview(app, version) {
  const open = await all(
    `/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW,UNRESOLVED_ISSUES`,
  );
  if (open.some((submission) => submission.attributes.state === "UNRESOLVED_ISSUES"))
    throw new Error("Apple refused an earlier submission, answer it in App Store Connect first");
  const submission =
    open[0] ??
    (await create("reviewSubmissions", { platform: "IOS" }, { app: ref("apps", app.id) }));
  const items = await all(`/v1/reviewSubmissions/${submission.id}/items?include=appStoreVersion`);
  if (items.some((item) => item.relationships?.appStoreVersion?.data?.id !== version.id))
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

async function check() {
  const mode = env("MODE");
  const version = packageVersion();
  const versions = await readVersions(await readApp());
  const live = liveVersion(versions);
  let changed = true;
  if (mode === "release" && live) {
    console.log(`Changes of the app since ${nameOf(live)}:`);
    changed = appChanged(`v${nameOf(live)}`);
  }
  const autoSubmit = process.env.AUTO_SUBMIT === "true";
  const { build, submit, reason } = decide({ mode, version, versions, changed, autoSubmit });
  report(`${version}: ${reason} Build: ${build ? "yes" : "no"}. Store: ${submit || "no"}.`);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `build=${build}\nsubmit=${submit}\nsince=${live ? nameOf(live) : ""}\n`,
    );
}

/** From the notes of this version, and of the releases before it that never got to the store. */
function readWhatsNew(since, file) {
  if (!since || !file) throw new Error("Name the version in the store and the file with the notes");
  const version = packageVersion();
  const between = git("tag", "--list", "v*")
    .split("\n")
    .map((tag) => tag.slice(1))
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
    .filter((v) => compareVersions(v, since) > 0 && compareVersions(v, version) < 0)
    .sort((a, b) => compareVersions(b, a))
    .map((v) =>
      execFileSync("gh", ["release", "view", `v${v}`, "--json", "body", "--jq", ".body"], {
        cwd: ROOT,
        encoding: "utf8",
      }),
    );
  return whatsNew([readFileSync(file, "utf8"), ...between]);
}

function tellWhatsNew(since, file) {
  const text = readWhatsNew(since, file);
  report(`What's New in ${packageVersion()}:\n\n${text}`);
  if (!process.env.GITHUB_OUTPUT) return;
  const end = randomUUID();
  appendFileSync(process.env.GITHUB_OUTPUT, `whats-new<<${end}\n${text}\n${end}\n`);
}

function preview(since, file, comment) {
  if (!comment) throw new Error("Name the file for the comment");
  const version = packageVersion();
  const text = readWhatsNew(since, file);
  // Submitted before the release and out already: the comment stays as it was.
  if (compareVersions(version.replace(/-.*/, ""), since) <= 0)
    return report(`The store has ${since} already.`);
  console.log(`Changes of the app since ${since}:`);
  const body = previewComment({ version, live: since, changed: appChanged(`v${since}`), text });
  writeFileSync(comment, body);
  report(body);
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
      return report(`${version} (${number}) is in TestFlight.`);
    }
    if (state && state !== "PROCESSING")
      throw new Error(`Apple refused ${version} (${number}), ${state}. Its mail says why.`);
    console.log(state ? "Apple is processing the build." : "The build is not at Apple yet.");
    await pause(30_000);
  }
  throw new Error(
    `${version} (${number}) is not ready after an hour. Look for a mail from Apple, or run this job again.`,
  );
}

async function fillIn(number, mode) {
  const name = packageVersion();
  const text = env("WHATS_NEW");
  const app = await readApp();
  const versions = await readVersions(app);
  // Once more, since a lot can have happened after the check at the start of the run.
  decide({ mode, version: name, versions });
  const live = liveVersion(versions);
  if (!live) throw new Error("There is no version in the store to take the texts from");
  const build = (await readBuilds(app, name, number)).find(
    ({ attributes }) => attributes.processingState === "VALID" && !attributes.expired,
  );
  if (!build) throw new Error(`Apple has no finished build of ${name} ${number ?? ""}`);
  await checkCountries(app);
  await answerEncryption(build, live);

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
  if (mode === "prepare") return report(`${title} is filled in, but not submitted.`);
  await sendToReview(app, version);
  report(`${title} is submitted. It comes out by itself once Apple approves it.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, build, file, comment] = process.argv.slice(2);
  const run = {
    check,
    testflight: () => testflight(build),
    prepare: () => fillIn(build, "prepare"),
    submit: () => fillIn(build, "submit"),
    "whats-new": () => tellWhatsNew(build, file),
    preview: () => preview(build, file, comment),
  }[command];
  try {
    if (!run) throw new Error("Use check, testflight, prepare, submit, whats-new or preview");
    await run();
  } catch (error) {
    console.log(`::error::${error.message.replaceAll("\n", " ")}`);
    process.exitCode = 1;
  }
}
