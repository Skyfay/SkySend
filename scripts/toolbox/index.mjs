// @ts-check
/**
 * The toolbox: the commands for releasing and maintaining SkySend behind one menu.
 *
 *   pnpm toolbox                    shows the menu
 *   pnpm toolbox <command> [args]   runs a command, like `pnpm toolbox release:preview patch`
 *
 * Every command is a script of its own in package.json as well, listed right below `toolbox`, so
 * `pnpm release:preview` and `pnpm toolbox release:preview` are the same. How to add one: README.md.
 */

import path from "node:path";
import { pathToFileURL } from "node:url";
import { checkCommand as checkAudit } from "./audit.mjs";
import { ask, bold, closePrompt, fail, messageOf, out } from "./cli.mjs";
import { checkCommand as checkCodeql } from "./codeql.mjs";
import { labelsCommand, prepareCommand, previewCommand } from "./release.mjs";
import { checkCommand as checkUpdates } from "./updates.mjs";

/**
 * @typedef {{ name: string, group: string, title: string, run: (args: string[]) => unknown }} Command
 */

/**
 * Every command, in the order of the menu. The name is the script in package.json.
 *
 * @type {Command[]}
 */
export const COMMANDS = [
  { name: "release:preview", group: "Release", title: "Preview the version and notes of the next release", run: (args) => previewCommand(args) },
  { name: "release:prepare", group: "Release", title: "Set the version of the next release", run: (args) => prepareCommand(args) },
  { name: "release:labels", group: "Release", title: "Create the changelog labels on GitHub", run: () => labelsCommand() },
  { name: "codeql:check", group: "Security", title: "CodeQL alerts on dev that main does not have", run: () => checkCodeql() },
  { name: "audit:check", group: "Security", title: "Known vulnerabilities in the dependencies", run: () => checkAudit() },
  { name: "update:check", group: "Maintenance", title: "Outdated dependencies", run: () => checkUpdates() },
];

/**
 * The menu, one numbered line per command below the heading of its group.
 *
 * @param {Command[]} commands
 * @returns {string[]}
 */
export function menuLines(commands) {
  const width = Math.max(...commands.map((command) => command.title.length));
  /** @type {string[]} */
  const lines = [];
  let group = "";
  commands.forEach((command, index) => {
    if (command.group !== group) {
      group = command.group;
      lines.push("", ` ${bold(group)}`);
    }
    const number = String(index + 1).padStart(String(commands.length).length);
    lines.push(`   ${number}) ${command.title.padEnd(width)}   pnpm ${command.name}`);
  });
  return lines;
}

/** Shows the menu and runs the command picked. */
async function menu() {
  out(bold("SkySend toolbox"));
  for (const line of menuLines(COMMANDS)) out(line);
  out("");
  const choice = await ask(`Select [1-${COMMANDS.length}, Enter to quit]: `);
  if (choice === "") return;
  const command = COMMANDS[Number(choice) - 1];
  if (!command || !/^\d+$/.test(choice)) {
    fail(`No command ${choice}.`);
    return;
  }
  out("");
  await command.run([]);
}

async function main() {
  const [name, ...args] = process.argv.slice(2);
  try {
    if (name === undefined) {
      await menu();
      return;
    }
    const command = COMMANDS.find((candidate) => candidate.name === name);
    if (!command) {
      fail(`No command ${name}. The commands: ${COMMANDS.map((candidate) => candidate.name).join(", ")}`);
      return;
    }
    await command.run(args);
  } catch (error) {
    fail(messageOf(error));
  } finally {
    closePrompt();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) void main();
