import { execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  APP_PATHS,
  buildNumber,
  decide,
  filesOfTheApp,
  handedIn,
  lockedPackages,
  previewComment,
  whatsNew,
  withLinks,
  worthAVersion,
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

  it("stops a release with a changed app while Apple waits for an answer", () => {
    expect(() => decide({ ...release, refused: true })).toThrow("Nothing was published");
    const nothing = { build: false, submit: "" };
    expect(decide({ ...release, refused: true, changed: false })).toMatchObject(nothing);
    expect(decide({ ...release, refused: true, withoutApp: true })).toMatchObject(nothing);
  });

  it("compares the app with the newest version Apple got", () => {
    const next = (state: string) => handedIn([live, version("3.10.0", state)]);
    for (const state of [
      "WAITING_FOR_REVIEW",
      "IN_REVIEW",
      "REJECTED",
      "PROCESSING_FOR_DISTRIBUTION",
    ])
      expect(next(state)).toEqual(["3.10.0", "3.7.0"]);
    for (const state of ["PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED"])
      expect(next(state)).toEqual(["3.7.0"]);
  });

  it("numbers the builds so that a later one is always higher", () => {
    const numbers = [
      "2026-09-30T23:59:00Z",
      "2026-10-01T00:00:00Z",
      "2026-10-01T00:05:00Z",
      "2026-10-01T13:05:00Z",
      "2027-01-01T00:00:00Z",
    ].map((time) => buildNumber(new Date(time)));
    expect(numbers).toEqual(["26.930.2359", "26.1001.0", "26.1001.5", "26.1001.1305", "27.101.0"]);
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

  it("counts code it shares only with a line about the app", () => {
    const notes = (...lines: string[]) => [lines.join("\n")];
    const crypto = "- **crypto**: Protect requests by @Skyfay in #1";
    const mobile = "- **mobile**: Fix opening a file by @Skyfay in #2";
    const android = "- **mobile**: Fix the back button on Android by @Skyfay in #3";
    const shared = { own: [], shared: ["packages/crypto/src/request.ts"] };
    const left = { changed: false, shared: true };
    expect(worthAVersion(shared, notes(crypto))).toEqual(left);
    expect(worthAVersion(shared, notes(crypto, android))).toEqual(left);
    expect(worthAVersion(shared, notes(crypto, mobile))).toEqual({ changed: true, shared: false });
    // A change of the app itself needs no line, and a line alone brings no version.
    const own = { own: ["apps/mobile/src/app/note.tsx"], shared: [] };
    expect(worthAVersion(own, notes(crypto))).toEqual({ changed: true, shared: false });
    const none = { own: [], shared: [] };
    expect(worthAVersion(none, notes(mobile))).toEqual({ changed: false, shared: false });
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
    expect(unchanged).not.toContain("Please check");

    const left = { ...release, changed: false, shared: true, pullRequests: ["#1", "#2"] };
    const comment = previewComment(left);
    expect(comment).toContain("# No iOS app with v3.8.0");
    expect(comment).toContain("changes to the shared code (#1, #2)");
    expect(comment).not.toContain("@someone");
    expect(previewComment({ ...left, version: "3.8.0-beta.1" })).not.toContain("Please check");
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

  type Write = { call: string; body: { data: Record<string, unknown> } };

  /**
   * Stands in for App Store Connect, answers what `answers` holds and notes every write. An answer
   * may be a function of the writes so far, and `refuse` names a write it does not take.
   */
  async function run(
    command: string,
    change: Record<string, unknown> = {},
    { refuse = "", root = ROOT, args = ["7.1"], more = {} as Record<string, string> } = {},
  ) {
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
    const writes: Write[] = [];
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
        if (req.method === "GET") {
          const answer = answers[path];
          if (answer === undefined) return send(404, {});
          const data = typeof answer === "function" ? answer(writes) : answer;
          const states = new URL(req.url!, "http://apple").searchParams.get("filter[state]");
          const asked = (one: { attributes: { state: string } }) =>
            states!.split(",").includes(one.attributes.state);
          return send(200, { data: states ? data.filter(asked) : data });
        }
        writes.push({ call: `${req.method} ${path}`, body: JSON.parse(body) });
        if (writes.at(-1)!.call === refuse)
          return send(409, { errors: [{ detail: "Not in this state" }] });
        send(200, { data: { id: "new", attributes: {} } });
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const child = spawn(process.execPath, [join(root, "scripts/app-store.mjs"), command, ...args], {
      env: {
        ASC_BASE: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        ASC_KEY_P8: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
        ASC_KEY_ID: "KEY",
        ASC_ISSUER_ID: "ISSUER",
        REVIEW_FILE_URL: FILE,
        REVIEW_NOTE_URL: NOTE,
        WHATS_NEW: "• New",
        ASC_WAIT: "5",
        PATH: process.env.PATH,
        ...more,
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

  const taken = "PATCH /v1/reviewSubmissions/old";
  const live = version("0.1.0", "READY_FOR_DISTRIBUTION", "live");
  const has = (writes: Write[], call: string) => writes.some((write) => write.call === call);
  const item = (id: string) => ({
    id: `item-${id}`,
    relationships: { appStoreVersion: { data: { id } } },
  });
  /** An older version Apple reviews. `states` are the ones it goes through after it was taken back. */
  const inReview = (...states: string[]) => {
    let reads = 0;
    return {
      "/v1/apps/app/appStoreVersions": (writes: Write[]) => {
        const state = has(writes, taken)
          ? states[Math.min(reads++, states.length - 1)]!
          : "IN_REVIEW";
        return [version("0.2.0", state, state.startsWith("READY") ? "live" : "new"), live];
      },
      "/v1/reviewSubmissions": (writes: Write[]) =>
        has(writes, taken) ? [] : [{ id: "old", attributes: { state: "IN_REVIEW" } }],
      "/v1/reviewSubmissions/old/items": [item("new")],
    };
  };

  it("takes back an older version in review and submits the new one in its place", async () => {
    const { code, output, writes, calls } = await run(
      "submit",
      inReview("IN_REVIEW", "IN_REVIEW", "DEVELOPER_REJECTED"),
    );
    expect(output).toContain("0.2.0 is IN_REVIEW, taking it back");
    expect(code).toBe(0);
    expect(calls.filter((call) => call === taken)).toHaveLength(1);
    expect(writes.find((write) => write.call === taken)!.body.data.attributes).toEqual({
      canceled: true,
    });
    const renamed = writes.findIndex((write) => write.call === "PATCH /v1/appStoreVersions/new");
    expect(renamed).toBeGreaterThan(calls.indexOf(taken));
    expect(writes[renamed]!.body.data.attributes).toMatchObject({ versionString: VERSION });
    expect(calls.at(-1)).toBe("PATCH /v1/reviewSubmissions/new");
  });

  it("lets a version come out that Apple approves in that moment", async () => {
    const states = ["PROCESSING_FOR_DISTRIBUTION", "READY_FOR_DISTRIBUTION"];
    const { code, output, calls } = await run("fill", inReview(...states), { refuse: taken });
    expect(output).toContain("waiting for it");
    expect(code).toBe(0);
    expect(calls).toContain("POST /v1/appStoreVersions");
  });

  it("stops when Apple does not let the review be taken back", async () => {
    const { code, output, calls } = await run("fill", inReview("IN_REVIEW"), { refuse: taken });
    expect(code).toBe(1);
    expect(output).toContain("does not let it be taken back");
    expect(output).toContain("Not in this state");
    expect(calls.join()).not.toContain("appStoreVersions");
  });

  it("asks only once when an earlier attempt took the review back already", async () => {
    let reads = 0;
    const { code, calls } = await run("fill", {
      ...inReview(),
      "/v1/apps/app/appStoreVersions": () => [
        version("0.2.0", ++reads < 4 ? "IN_REVIEW" : "DEVELOPER_REJECTED", "new"),
        live,
      ],
      "/v1/reviewSubmissions": () =>
        reads < 4 && reads > 1 ? [{ id: "old", attributes: { state: "CANCELING" } }] : [],
    });
    expect(code).toBe(0);
    expect(calls).not.toContain(taken);
  });

  it("never touches a review for prepare, a newer version or a broken new one", async () => {
    const newer = {
      ...inReview("IN_REVIEW"),
      "/v1/apps/app/appStoreVersions": [version("999.0.0", "IN_REVIEW", "new"), live],
    };
    const cases = [
      ["prepare", inReview("IN_REVIEW"), "one version at a time"],
      ["fill", newer, "it stays as it is"],
      ["fill", { ...inReview("IN_REVIEW"), "/v1/builds": [] }, "no finished build"],
    ] as const;
    for (const [command, change, reason] of cases) {
      const { code, output, calls } = await run(command, change);
      server.close();
      expect(code).toBe(1);
      expect(output).toContain(reason);
      expect(calls).not.toContain(taken);
    }
  });

  it("fills in everything for a release and leaves the submission to the last step", async () => {
    const filled = await run("fill");
    server.close();
    expect(filled.code).toBe(0);
    expect(filled.calls.join()).not.toContain("reviewSubmission");

    const at = (state: string) => ({
      "/v1/apps/app/appStoreVersions": [version(VERSION, state, "new"), live],
    });
    const sent = await run("send", at("PREPARE_FOR_SUBMISSION"));
    server.close();
    expect(sent.code).toBe(0);
    expect(sent.calls).toEqual([
      "POST /v1/reviewSubmissions",
      "POST /v1/reviewSubmissionItems",
      "PATCH /v1/reviewSubmissions/new",
    ]);

    const again = await run("send", at("WAITING_FOR_REVIEW"));
    expect(again.code).toBe(0);
    expect(again.calls).toEqual([]);
  });

  it("gives a build to the testers only when it is told to", async () => {
    const group = (id: string, isInternalGroup: boolean, hasAccessToAllBuilds: boolean) => ({
      id,
      attributes: { isInternalGroup, hasAccessToAllBuilds },
    });
    const groups = {
      "/v1/betaGroups": [
        group("tests", true, false),
        group("all", true, true),
        group("public", false, false),
      ],
    };
    const release = await run("testflight", groups);
    server.close();
    expect(release.code).toBe(0);
    expect(release.calls).toEqual(["PATCH /v1/builds/build"]);
    const test = await run("testflight", groups, { more: { DISTRIBUTE: "true" } });
    expect(test.calls).toEqual([
      "PATCH /v1/builds/build",
      "POST /v1/betaGroups/tests/relationships/builds",
    ]);
  });

  describe("the check at the start of a release", () => {
    let root: string;
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    /** A repository with the releases 1.0.0 and 1.1.0, whose app changed only in the second one. */
    function repository(appOfTheNext: string, shared = "one", notes = "") {
      root = mkdtempSync(join(tmpdir(), "app-store-"));
      const git = (...args: string[]) =>
        execFileSync(
          "git",
          ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
          { cwd: root, stdio: "pipe" },
        );
      const commit = (number: string, app: string) => {
        const version = number.split(" ")[0];
        writeFileSync(join(root, "package.json"), JSON.stringify({ version }));
        writeFileSync(join(root, "apps/mobile/app.ts"), app);
        git("add", ".");
        git("commit", "--quiet", "--no-gpg-sign", "-m", number);
      };
      mkdirSync(join(root, "scripts"));
      mkdirSync(join(root, "packages/crypto/src"), { recursive: true });
      writeFileSync(join(root, "packages/crypto/src/index.ts"), "one");
      mkdirSync(join(root, "apps/mobile"), { recursive: true });
      cpSync(join(ROOT, "scripts/app-store.mjs"), join(root, "scripts/app-store.mjs"));
      writeFileSync(join(root, "pnpm-lock.yaml"), "");
      git("init", "--quiet");
      commit("1.0.0", "one");
      git("tag", "--no-sign", "v1.0.0");
      commit("1.1.0", "two");
      git("tag", "--no-sign", "v1.1.0");
      writeFileSync(join(root, "packages/crypto/src/index.ts"), shared);
      commit("1.1.1 (#7)", appOfTheNext);
      writeFileSync(join(root, "notes.md"), notes);
      return root;
    }
    const waiting = {
      "/v1/apps/app/appStoreVersions": [
        version("1.1.0", "WAITING_FOR_REVIEW"),
        version("1.0.0", "READY_FOR_DISTRIBUTION"),
      ],
    };
    const more = { MODE: "release", AUTO_SUBMIT: "true" };

    it("leaves a running review alone when only the server changed", async () => {
      const { code, output, writes } = await run("check", waiting, {
        root: repository("two"),
        more,
      });
      expect(output).toContain("did not change since 1.1.0. Build: no. Store: no.");
      expect(code).toBe(0);
      expect(writes).toEqual([]);
    });

    it("builds a changed app while an older one is in review", async () => {
      const { output, writes } = await run("check", waiting, { root: repository("three"), more });
      expect(output).toMatch(/The app changed\. Build: \d\d\.\d+\.\d+\. Store: submit\./);
      expect(writes).toEqual([]);
    });

    it("leaves out a change of shared code that no pull request calls one of the app", async () => {
      const server = "- **crypto**: Protect requests by @Skyfay in #7";
      const root = repository("two", "two", server);
      const args = [join(root, "notes.md")];
      const { code, output, writes } = await run("check", waiting, { root, args, more });
      expect(output).toContain("packages/crypto/src/index.ts (shared)");
      expect(output).toMatch(/only code changed that the app shares.* Build: no\. Store: no\./);
      expect(code).toBe(0);
      expect(writes).toEqual([]);

      const preview = ["preview", "1.1.0", "notes.md", "comment.md"];
      execFileSync(process.execPath, ["scripts/app-store.mjs", ...preview], { cwd: root });
      const comment = readFileSync(join(root, "comment.md"), "utf8");
      expect(comment).toContain("# No iOS app with v1.1.1");
      expect(comment).toContain("(#7)");
    });

    it("builds a change of shared code with a line about the app", async () => {
      const line = "- **mobile**: Fix opening a file by @Skyfay in #7";
      const root = repository("two", "two", line);
      const { output } = await run("check", waiting, {
        root,
        args: [join(root, "notes.md")],
        more,
      });
      expect(output).toMatch(/The app changed\. Build: \d\d\./);
    });

    it("goes on without Apple only when the app did not change", async () => {
      const gone = { "/v1/apps": [] };
      const server = await run("check", gone, { root: repository("two"), more });
      expect(server.output).toContain("the release goes on without it");
      expect(server.code).toBe(0);
      rmSync(root, { recursive: true, force: true });
      const app = await run("check", gone, { root: repository("three"), more });
      expect(app.code).toBe(1);
      rmSync(root, { recursive: true, force: true });
      const without = { ...more, WITHOUT_APP: "true" };
      const forced = await run("check", gone, { root: repository("three"), more: without });
      expect(forced.output).toContain("Started without the iOS app");
      expect(forced.code).toBe(0);
    });
  });
});
