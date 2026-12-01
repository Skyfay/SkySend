import type { Command } from "commander";
import { resolveServer, clearStoredToken, getStoredToken } from "../lib/config.js";
import { performOidcLogin, decodeTokenUser, isTokenExpired } from "../lib/oidc.js";
import { writeLine } from "../lib/progress.js";
import { ApiError } from "../lib/errors.js";
import { forTerminal } from "../lib/terminal.js";

interface AuthOptions {
  server?: string;
}

function formatDate(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleString();
}

/**
 * Asks the server to end the session for good, so a copy of the token stops working too. A
 * server before 3.4 only clears a cookie, and an unreachable one keeps the session until it
 * expires, which the local logout cannot help.
 */
async function revokeSession(server: string, token: string): Promise<void> {
  try {
    await fetch(new URL("/auth/logout", server), {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    writeLine("The server could not be reached, the session stays valid there until it expires.");
  }
}

export function registerAuthCommand(program: Command): void {
  const auth = program
    .command("auth")
    .description("Manage OIDC authentication for a server");

  // ── auth login ─────────────────────────────────────

  auth
    .command("login")
    .description("Log in to a server via browser-based OIDC")
    .option("-s, --server <url>", "Server URL")
    .action(async (options: AuthOptions) => {
      try {
        const server = resolveServer(options.server);
        writeLine(`Logging in to ${server}...`);
        const token = await performOidcLogin(server);
        const user = decodeTokenUser(token);
        if (user) {
          writeLine(`Logged in as: ${forTerminal(user.name)}${user.email ? ` <${forTerminal(user.email)}>` : ""}`);
          writeLine(`Session expires: ${formatDate(user.exp)}`);
        } else {
          writeLine("Login successful.");
        }
      } catch (err) {
        if (err instanceof ApiError) {
          console.error(`Error: ${err.message} (HTTP ${err.status})`);
        } else {
          console.error(`Error: ${forTerminal(err instanceof Error ? err.message : String(err))}`);
        }
        process.exit(1);
      }
    });

  // ── auth logout ────────────────────────────────────

  auth
    .command("logout")
    .description("Sign out of a server and remove the stored OIDC session")
    .option("-s, --server <url>", "Server URL")
    .action(async (options: AuthOptions) => {
      try {
        const server = resolveServer(options.server);
        const token = getStoredToken(server);
        if (token) await revokeSession(server, token);
        clearStoredToken(server);
        writeLine(`Logged out from ${server}.`);
      } catch (err) {
        console.error(`Error: ${forTerminal(err instanceof Error ? err.message : String(err))}`);
        process.exit(1);
      }
    });

  // ── auth status ────────────────────────────────────

  auth
    .command("status")
    .description("Show current OIDC session status for a server")
    .option("-s, --server <url>", "Server URL")
    .action((options: AuthOptions) => {
      try {
        const server = resolveServer(options.server);
        const token = getStoredToken(server);
        if (!token) {
          writeLine(`Not logged in to ${server}.`);
          return;
        }
        const user = decodeTokenUser(token);
        if (!user) {
          writeLine("Stored token is malformed. Run 'skysend auth login' to re-authenticate.");
          return;
        }
        const expired = isTokenExpired(token);
        writeLine(`Server:  ${server}`);
        writeLine(`User:    ${forTerminal(user.name)}${user.email ? ` <${forTerminal(user.email)}>` : ""}`);
        writeLine(`Expires: ${formatDate(user.exp)}${expired ? " (expired)" : ""}`);
        writeLine(`Status:  ${expired ? "expired - run 'skysend auth login' to refresh" : "active"}`);
      } catch (err) {
        console.error(`Error: ${forTerminal(err instanceof Error ? err.message : String(err))}`);
        process.exit(1);
      }
    });
}
