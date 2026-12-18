#!/usr/bin/env node

import { Command } from "commander";
import { registerUploadCommand } from "./commands/upload.js";
import { registerDownloadCommand } from "./commands/download.js";
import { registerNoteCommand } from "./commands/note.js";
import { registerNoteViewCommand } from "./commands/note-view.js";
import { registerPairCommand, registerReceiveCommand } from "./commands/pair.js";
import { registerInboxCommand } from "./commands/inbox.js";
import { registerConfigCommand } from "./commands/config.js";
import { registerDeleteCommand } from "./commands/delete.js";
import { registerUpdateCommand } from "./commands/update.js";
import { registerInteractiveCommand } from "./commands/interactive.js";
import { registerLsCommand } from "./commands/ls.js";
import { registerAuthCommand } from "./commands/auth.js";
import { forTerminal } from "./lib/terminal.js";
import { APP_VERSION } from "./version.js";

// Windows looks for a program named without a path in the current folder first, where downloads
// land under the sender's name. Our own programs go by their full path (lib/windows-tool.ts), and
// this keeps the current folder out of the search for those a dependency starts, like the `tput`
// Ink runs without a console. Bun reads the variable on every spawn, and child processes inherit it.
if (process.platform === "win32") process.env["NoDefaultCurrentDirectoryInExePath"] = "1";

const program = new Command()
  .name("skysend")
  .description("")
  .addHelpText("beforeAll", "SkySend CLI - upload and download files with end-to-end encryption\n\nRun 'skysend' without arguments to start the interactive TUI.\n")
  .version(APP_VERSION);

registerUploadCommand(program);
registerDownloadCommand(program);
registerNoteCommand(program);
registerNoteViewCommand(program);
registerPairCommand(program);
registerReceiveCommand(program);
registerInboxCommand(program);
registerConfigCommand(program);
registerDeleteCommand(program);
registerLsCommand(program);
registerUpdateCommand(program);
registerAuthCommand(program);
registerInteractiveCommand(program);

await program.parseAsync().catch((err: unknown) => {
  console.error(forTerminal(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});

process.exit(0);
