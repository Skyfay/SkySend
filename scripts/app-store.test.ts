import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  APP_PATHS,
  decide,
  filesOfTheApp,
  lockedPackages,
  previewComment,
  whatsNew,
  withLinks,
} from "./app-store.mjs";

const ROOT = join(import.meta.dirname, "..");
const VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version as string;
const FILE = "https://ch.skysend.app/file/new#file-key";
const NOTE = "https://ch.skysend.app/note/new#note-key";
const SUPPORT = "\n\nQuestions or problems? Write to support@skysend.app";

const version = (versionString: string, appVersionState: string, id = versionString) => ({
  id,
  attributes: { versionString, appVersionState, copyright: "2026 Someone", releaseType: "MANUAL" },
});

describe("what a run does", () => {
  const live = version("3.7.0", "READY_FOR_DISTRIBUTION");
  const release = { mode: "release", version: "3.8.0", versions: [live], changed: true };

  it("submits a changed app after a release only when that is switched on", () => {
    expect(decide({ ...release, autoSubmit: true })).toMatchObject({
      build: true,
      submit: "submit",
    });
    expect(decide({ ...release, autoSubmit: false })).toMatchObject({ build: true, submit: "" });
  });

  it("leaves out an app that did not change, a beta and a version Apple has already", () => {
    const nothing = { build: false, submit: "" };
    expect(decide({ ...release, changed: false })).toMatchObject(nothing);
    expect(decide({ ...release, version: "3.8.0-beta.1" })).toMatchObject(nothing);
    for (const state of ["WAITING_FOR_REVIEW", "IN_REVIEW", "READY_FOR_DISTRIBUTION"])
      expect(decide({ ...release, versions: [live, version("3.8.0", state)] })).toMatchObject(
        nothing,
      );
  });

  it("goes on with a version that is only filled in or was refused", () => {
    for (const state of ["PREPARE_FOR_SUBMISSION", "REJECTED"])
      expect(decide({ ...release, versions: [version("3.8.0", state), live] }).build).toBe(true);
  });

  it("says why a run by hand cannot work", () => {
    const by = (mode: string, number: string) => () =>
      decide({ mode, version: number, versions: [live] });
    expect(by("testflight", "3.7.0")).toThrow("release preparation");
    expect(by("testflight", "3.6.9")).toThrow("not higher");
    expect(by("submit", "3.8.0-beta.1")).toThrow("beta");
    expect(by("testflight", "3.8.0-beta.1")()).toMatchObject({ build: true, submit: "" });
    expect(by("submit", "3.10.0")()).toMatchObject({ build: false, submit: "submit" });
  });
});

describe("whether the app changed", () => {
  it("counts only what is in the app people get", () => {
    const inside = [
      "apps/mobile/src/app/note.tsx",
      "apps/mobile/app.config.ts",
      "apps/mobile/modules/pick-files/ios/PickFilesModule.swift",
      "packages/crypto/src/index.ts",
      "apps/web/src/lib/note-editor.ts",
    ];
    const outside = [
      "apps/mobile/CLAUDE.md",
      "apps/mobile/package.json",
      "apps/mobile/tests/lib.test.ts",
      "apps/mobile/e2e/run.ts",
      "apps/mobile/modules/pick-files/android/build.gradle",
      "packages/crypto/tests/kdf.test.ts",
    ];
    expect(filesOfTheApp([...inside, ...outside])).toEqual(inside);
  });

  it("knows every module of the web app that the app imports", () => {
    const source = join(ROOT, "apps/mobile/src");
    const names = readdirSync(source, { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name))
      .flatMap((name) => [
        ...readFileSync(join(source, name), "utf8").matchAll(/["']@web\/([^"']+)["']/g),
      ])
      .map((match) => `apps/web/src/lib/${match[1]}.ts`);
    expect(names).not.toEqual([]);
    expect(APP_PATHS).toEqual(expect.arrayContaining([...new Set(names)]));
  });

  it("reads the packages of one workspace out of the lockfile", () => {
    const lock = readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8");
    const mobile = lockedPackages(lock, "apps/mobile");
    expect(mobile).toContain("react-native:");
    expect(mobile).not.toContain("better-sqlite3");
    expect(lockedPackages(lock, "apps/nothing")).toBe("");
  });
});

describe("the texts for Apple", () => {
  const line = (scope: string, text: string) => `- **${scope}**: ${text} by @Skyfay in #1`;

  it("takes only the lines about the app, without names, numbers and Markdown", () => {
    const notes = [
      "Hello\n\n## What's Changed\n\n### Features\n",
      line("web", "Show a button"),
      line("mobile", "Open links of `*.skysend.app` directly"),
      "- **mobile**: Read the [guide](https://a.b/c) by `@Skyfay` in [`#2`](https://a.b/2) requested by @anna",
      "- **mobile**: Check it ([GHSA-1-2-3](https://a.b/3)) by @Skyfay and @ben in #3",
      line("mobile", "Sort links by name"),
      line("mobile", "Fix the back button on Android"),
      line("mobile", "Download the APK"),
    ].join("\n");
    expect(whatsNew([notes, line("mobile", "Older")])).toBe(
      `• Open links of *.skysend.app directly\n• Read the guide\n• Check it\n• Sort links by name\n• Older${SUPPORT}`,
    );
  });

  it("has a general text without such a line and stays below the limit of Apple", () => {
    expect(whatsNew([line("web", "Show a button")])).toBe(`Improvements and bug fixes.${SUPPORT}`);
    const many = Array.from({ length: 200 }, (_, i) =>
      line("mobile", `Change number ${i} of the app`),
    );
    const text = whatsNew([many.join("\n")]);
    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text.length).toBeGreaterThan(3900);
    expect(text.endsWith(` of the app${SUPPORT}`)).toBe(true);
  });

  it("shows the text on the pull requests of a release, or why the store gets nothing", () => {
    const release = { version: "3.8.0", live: "3.7.0", changed: true, text: "• Ask @someone" };
    // In a code block, so nobody is mentioned.
    expect(previewComment(release)).toContain("```text\n• Ask @someone\n```");
    const unchanged = previewComment({ ...release, changed: false });
    expect(unchanged).toContain("The app did not change since 3.7.0.");
    expect(previewComment({ ...release, version: "3.8.0-beta.1" })).toContain("is a beta");
    expect(unchanged).not.toContain("@someone");
  });

  it("changes only the two links in the notes for the reviewers", () => {
    const notes = "3. Note: tap Note\nFile: https://a/file/1#x\nNote: https://a/note/1#y\nEnd";
    expect(withLinks(notes, { File: FILE, Note: NOTE })).toBe(
      `3. Note: tap Note\nFile: ${FILE}\nNote: ${NOTE}\nEnd`,
    );
    expect(() => withLinks("Nothing", { File: FILE })).toThrow("exactly one line");
    expect(() => withLinks(notes, { File: undefined })).toThrow("No link");
  });
});

describe("a submission", () => {
  let server: Server;
  afterEach(() => server?.close());

  /** Stands in for App Store Connect, answers what `answers` holds and notes every write. */
  async function run(command: string, change: Record<string, unknown> = {}) {
    const old = {
      contactFirstName: "First",
      contactLastName: "Last",
      contactPhone: "secret-phone",
      contactEmail: "secret-mail",
      demoAccountRequired: false,
      notes: "File: https://ch.skysend.app/file/old#a\nNote: https://ch.skysend.app/note/old#b",
    };
    const answers: Record<string, unknown> = {
      "/v1/apps": [{ id: "app", attributes: { bundleId: "app.skysend" } }],
      "/v1/apps/app/appStoreVersions": [version("0.1.0", "READY_FOR_DISTRIBUTION", "live")],
      "/v1/builds": [
        {
          id: "build",
          attributes: { version: "7.1", processingState: "VALID", usesNonExemptEncryption: null },
        },
      ],
      "/v1/appStoreVersions/live/build": {
        id: "old",
        attributes: { usesNonExemptEncryption: false },
      },
      "/v1/apps/app/appAvailabilityV2": { id: "where" },
      "/v2/appAvailabilities/where/territoryAvailabilities": [
        { attributes: { available: true }, relationships: { territory: { data: { id: "CHE" } } } },
        { attributes: { available: false }, relationships: { territory: { data: { id: "FRA" } } } },
      ],
      "/v1/appStoreVersions/new/appStoreVersionLocalizations": [
        { id: "en", attributes: { locale: "en-US" } },
        { id: "de", attributes: { locale: "de-DE" } },
      ],
      "/v1/appStoreVersions/live/appStoreReviewDetail": { id: "notes", attributes: old },
      "/v1/reviewSubmissions": [],
      "/v1/reviewSubmissions/new/items": [],
      ...change,
    };
    const writes: { call: string; body: { data: Record<string, unknown> } }[] = [];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (part) => (body += part));
      req.on("end", () => {
        const path = req.url!.split("?")[0]!;
        const send = (status: number, value: unknown) => {
          res.statusCode = status;
          res.end(JSON.stringify(value));
        };
        if (req.headers.authorization?.split(".").length !== 3) return send(401, {});
        if (req.method === "GET")
          return path in answers ? send(200, { data: answers[path] }) : send(404, {});
        writes.push({ call: `${req.method} ${path}`, body: JSON.parse(body) });
        send(200, { data: { id: "new", attributes: {} } });
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const child = spawn(process.execPath, [join(ROOT, "scripts/app-store.mjs"), command, "7.1"], {
      env: {
        ASC_BASE: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        ASC_KEY_P8: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
        ASC_KEY_ID: "KEY",
        ASC_ISSUER_ID: "ISSUER",
        REVIEW_FILE_URL: FILE,
        REVIEW_NOTE_URL: NOTE,
        WHATS_NEW: "• New",
      },
    });
    let output = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (part) => (output += part));
    const code = await new Promise((done) => child.on("close", done));
    return { code, output, writes, calls: writes.map((write) => write.call) };
  }

  it("fills in a new version like the one before and submits it as the last step", async () => {
    const { code, output, writes, calls } = await run("submit");
    expect(output).toContain("is submitted");
    expect(code).toBe(0);
    expect(calls).toEqual([
      "PATCH /v1/builds/build",
      "POST /v1/appStoreVersions",
      "PATCH /v1/appStoreVersionLocalizations/en",
      "PATCH /v1/appStoreVersionLocalizations/de",
      "POST /v1/appStoreReviewDetails",
      "PATCH /v1/appStoreVersions/new/relationships/build",
      "POST /v1/reviewSubmissions",
      "POST /v1/reviewSubmissionItems",
      "PATCH /v1/reviewSubmissions/new",
    ]);
    expect(writes[0]!.body.data.attributes).toEqual({ usesNonExemptEncryption: false });
    expect(writes[1]!.body.data.attributes).toMatchObject({
      versionString: VERSION,
      releaseType: "AFTER_APPROVAL",
    });
    expect(writes[2]!.body.data.attributes).toEqual({ whatsNew: "• New" });
    expect(writes[4]!.body.data.attributes).toMatchObject({
      contactPhone: "secret-phone",
      notes: `File: ${FILE}\nNote: ${NOTE}`,
    });
    expect(output).not.toMatch(/secret|file-key|note-key/);
  });

  it("submits nothing when it only prepares the version", async () => {
    const { code, calls } = await run("prepare");
    expect(code).toBe(0);
    expect(calls.at(-1)).toBe("PATCH /v1/appStoreVersions/new/relationships/build");
    expect(calls.join()).not.toContain("reviewSubmission");
  });

  it("writes nothing while the app is open in France", async () => {
    const { code, output, writes } = await run("submit", {
      "/v2/appAvailabilities/where/territoryAvailabilities": [
        { attributes: { available: true }, relationships: { territory: { data: { id: "FRA" } } } },
      ],
    });
    expect(code).toBe(1);
    expect(output).toContain("France");
    expect(writes).toEqual([]);
  });

  it("writes no version while another one is with Apple", async () => {
    const { code, output, calls } = await run("submit", {
      "/v1/apps/app/appStoreVersions": [
        version("0.2.0", "IN_REVIEW", "waiting"),
        version("0.1.0", "READY_FOR_DISTRIBUTION", "live"),
      ],
    });
    expect(code).toBe(1);
    expect(output).toContain("one version at a time");
    expect(calls.join()).not.toContain("appStoreVersions");
  });
});
