// Builds the mobile app for the end-to-end tests on Android, twice from the same native code:
//
//   test.apk  starts apps/mobile/e2e/index.tsx, which runs the commands of tests/app.spec.ts
//   app.apk   the app itself, for the clicks of tests/app-ui.spec.ts
//
// Both are release builds, so Hermes, R8 and the native crypto are the ones people get. Needs
// ANDROID_HOME and a JDK. Run it through `pnpm test:e2e:app:build`, again after every change to
// apps/mobile or a package it uses.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

if (!process.env.ANDROID_HOME) throw new Error("ANDROID_HOME is not set");

const e2e = join(import.meta.dirname, "..");
const mobile = join(e2e, "..", "apps", "mobile");
const android = join(mobile, "android");
const out = join(e2e, ".app");
mkdirSync(out, { recursive: true });

// The test server has no TLS, which only a build with this flag talks to.
const env = { ...process.env, SKYSEND_DEV_HTTP: "1", CI: "1" };
const run = (command, args, cwd, more = {}) =>
  execFileSync(command, args, { cwd, stdio: "inherit", env: { ...env, ...more } });

/** An emulator has the architecture of the computer it runs on. */
const abi = process.arch === "arm64" ? "arm64-v8a" : "x86_64";
const apk = join(android, "app", "build", "outputs", "apk", "release", "app-release.apk");
const build = (name, more) => {
  run(
    "./gradlew",
    [
      ...["app:assembleRelease", `-PreactNativeArchitectures=${abi}`],
      ...["--build-cache", "--console=plain", "--quiet"],
    ],
    android,
    more,
  );
  copyFileSync(apk, join(out, name));
  console.log(`[e2e] Built e2e/.app/${name}`);
};

run("pnpm", ["exec", "expo", "prebuild", "--platform", "android", "--no-install"], mobile);
build("test.apk", { ENTRY_FILE: "e2e/index.tsx" });
build("app.apk", {});
