// @ts-check
/**
 * The release commands: they run the release tool of Skyfay Workflows (https://github.com/Skyfay/Workflows)
 * in this repository, at the ref the release workflow calls, so the toolbox and GitHub Actions use
 * the same version. The rules of a release are in its AGENTS.md, the configuration of this
 * repository in .github/release.json.
 *
 *   pnpm release:preview [auto|patch|minor|major|x.y.z] [--beta]   the next version, title and notes
 *   pnpm release:prepare [auto|patch|minor|major|x.y.z] [--beta]   sets that version in the version files
 *   pnpm release:labels                                            creates the changelog labels
 *
 * Skyfay/Workflows is checked out once per ref under ~/.cache/skyfay-workflows (Node does not run
 * TypeScript inside node_modules). WORKFLOWS_DIR runs a local checkout instead. Needs git and a
 * logged-in GitHub CLI.
 */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./cli.mjs";

const REPOSITORY = "https://github.com/Skyfay/Workflows.git";

/**
 * The ref of the release workflow (`uses: Skyfay/Workflows/.github/workflows/release-build.yml@<ref>`).
 *
 * @param {string} workflow The text of .github/workflows/release.yml.
 * @returns {string}
 */
export function workflowRef(workflow) {
  const ref = /Skyfay\/Workflows\/\.github\/workflows\/release-build\.yml@([\w./-]+)/.exec(workflow)?.[1];
  if (!ref) throw new Error(".github/workflows/release.yml does not call the release workflow of Skyfay/Workflows.");
  return ref;
}

/**
 * @param {string} dir
 * @param {string[]} args
 */
function git(dir, args) {
  execFileSync("git", ["-C", dir, ...args], { stdio: ["ignore", "ignore", "inherit"] });
}

/**
 * @param {string} dir
 * @param {string} ref
 * @returns {string | null}
 */
function tryResolve(dir, ref) {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

/**
 * A checkout of Skyfay/Workflows at `ref`: a commit is fetched once, a tag or branch on every run
 * (they move).
 *
 * @param {string} ref
 * @returns {string}
 */
function checkout(ref) {
  const cache = path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache"), "skyfay-workflows");
  const dir = path.join(cache, ref.replace(/[^\w.-]/g, "_"));
  const isCommit = /^[0-9a-f]{40}$/.test(ref);
  if (fs.existsSync(path.join(dir, ".git")) && isCommit) return dir;
  if (!fs.existsSync(path.join(dir, ".git"))) {
    fs.mkdirSync(cache, { recursive: true });
    execFileSync("git", ["clone", "--quiet", "--filter=blob:none", "--no-checkout", REPOSITORY, dir], { stdio: ["ignore", "ignore", "inherit"] });
  }
  git(dir, ["fetch", "--quiet", "--force", "--tags", "origin", isCommit ? ref : "+refs/heads/*:refs/remotes/origin/*"]);
  const target = isCommit ? ref : (tryResolve(dir, `refs/tags/${ref}`) ?? tryResolve(dir, `refs/remotes/origin/${ref}`) ?? ref);
  git(dir, ["checkout", "--quiet", "--force", "--detach", target]);
  return dir;
}

/**
 * Runs a command of the release tool.
 *
 * @param {string[]} args
 */
function tool(args) {
  const dir = process.env.WORKFLOWS_DIR
    ? path.resolve(process.env.WORKFLOWS_DIR)
    : checkout(workflowRef(fs.readFileSync(path.join(ROOT, ".github", "workflows", "release.yml"), "utf8")));
  const result = spawnSync(process.execPath, [path.join(dir, "release-tool", "src", "cli.ts"), ...args], { cwd: ROOT, stdio: "inherit" });
  if (result.status !== 0) process.exitCode = result.status ?? 1;
}

/** `pnpm release:preview`: the version, title and notes the next release would get. @param {string[]} args */
export const previewCommand = (args) => tool(["prepare", ...args]);

/** `pnpm release:prepare`: sets that version in every package.json and in the CLI client. @param {string[]} args */
export const prepareCommand = (args) => tool(["prepare", "--write", ...args]);

/** `pnpm release:labels`: creates or updates the changelog and release labels on GitHub. */
export const labelsCommand = () => tool(["labels"]);
