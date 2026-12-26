# Toolbox

The commands for releasing and maintaining SkySend, behind one menu. Everything in this folder belongs to the toolbox. The scripts directly in `scripts/` stand on their own, like the setup scripts or the installers.

```bash
pnpm toolbox                    # the menu
pnpm toolbox <command> [args]   # one command, like pnpm toolbox release:preview patch
pnpm <command> [args]           # the same, every command is a script in package.json too
```

| Group | Command | What it does |
| :--- | :--- | :--- |
| Release | `release:preview [auto\|patch\|minor\|major\|x.y.z] [--beta]` | Prints the version, title and notes the next release would get |
| Release | `release:prepare [same]` | Sets that version in every workspace `package.json` and in `apps/client/src/version.ts` |
| Release | `release:labels` | Creates or updates the `changelog: …` and `release: …` labels on GitHub |
| Security | `codeql:check` | Lists the CodeQL alerts open on dev that main does not have |
| Security | `audit:check` | Runs `pnpm audit` for the whole workspace |
| Maintenance | `update:check` | Runs `pnpm outdated` for every workspace package |

## Releases

The release commands run the release tool of [Skyfay Workflows](https://github.com/Skyfay/Workflows) at the ref `.github/workflows/release.yml` calls (checked out under `~/.cache/skyfay-workflows`, `WORKFLOWS_DIR` runs a local checkout instead). They need git and a logged-in GitHub CLI. How a release works, and the rules for labels and titles, is in its [AGENTS.md](https://github.com/Skyfay/Workflows/blob/v1/AGENTS.md). The configuration of this repository is `.github/release.json`. Normally the release bot prepares the version, so `release:prepare` is only needed by hand.

## Files

| File | What it holds |
| :--- | :--- |
| `index.mjs` | The menu and `COMMANDS`, the list of every command |
| `cli.mjs` | What the commands share: running git and gh, asking on the terminal |
| `release.mjs` | The release commands, which run the release tool of Skyfay Workflows |
| `codeql.mjs` | The CodeQL alerts on dev |
| `audit.mjs` | The known vulnerabilities of the dependencies |
| `updates.mjs` | The outdated dependencies |

Each file has its test beside it, run by `pnpm test:scripts`.

## A new command

1. Write it as an exported function in a file of its own here, or in the file of its topic.
2. Add it to `COMMANDS` in `index.mjs`, with its group. A new group is just a new name there. When this folder gets too full, a group can move into a subfolder of its own.
3. Add the script `"<name>": "node scripts/toolbox/index.mjs <name>"` to package.json, in the block below `toolbox` and in the order of `COMMANDS`. A test fails while the two differ.
4. Test the parts that decide something, in a `.test.ts` beside the file.
