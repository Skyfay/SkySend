import { randomBytes } from "node:crypto";
import type { OidcUser } from "../auth/types.js";

/**
 * CLI logins that finished at the provider and wait for the user to allow them on a page of
 * the instance. Before, the callback sent the session token straight on to whatever loopback
 * URL the login request named, so any web page could start a login in a signed-in browser and
 * hand a session to a program listening on a port of its choice, without a click
 * (GHSA-8m5x-35mm-7jmw). The code reaches only the browser that finished the login, in the
 * fragment of the page that asks, and a page on another site can neither read it nor send the
 * JSON request that confirms it. In memory only, like every other short-lived state here.
 */

/** How long a login waits for the user to allow it. */
export const CLI_LOGIN_TTL_MS = 5 * 60 * 1000;
/** Logins that wait at the same time, so a flood of finished logins cannot fill the memory. */
const MAX_PENDING = 1000;

interface PendingCliLogin {
  token: string;
  callback: string;
  user: OidcUser;
  expiresAt: number;
}

const pending = new Map<string, PendingCliLogin>();

function sweep(now: number): void {
  for (const [code, login] of pending) {
    if (login.expiresAt <= now) pending.delete(code);
  }
}

/** Keeps a finished CLI login until the user allows or refuses it. Returns its code. */
export function holdCliLogin(token: string, callback: string, user: OidcUser): string {
  const now = Date.now();
  sweep(now);
  if (pending.size >= MAX_PENDING) {
    const oldest = pending.keys().next().value;
    if (oldest !== undefined) pending.delete(oldest);
  }
  const code = randomBytes(32).toString("base64url");
  pending.set(code, { token, callback, user, expiresAt: now + CLI_LOGIN_TTL_MS });
  return code;
}

function find(code: string): PendingCliLogin | null {
  const login = pending.get(code);
  if (!login) return null;
  if (login.expiresAt <= Date.now()) {
    pending.delete(code);
    return null;
  }
  return login;
}

/** What the page shows before the user decides: who signs in, and the port of the client. */
export function describeCliLogin(
  code: string,
): { name: string; email: string; port: string } | null {
  const login = find(code);
  if (!login) return null;
  return { name: login.user.name, email: login.user.email, port: new URL(login.callback).port };
}

/**
 * Ends a waiting login. Allowed, it returns the URL that delivers the token to the client,
 * refused it returns null. Either way the code works only once.
 */
export function settleCliLogin(code: string, allow: boolean): string | null | undefined {
  const login = find(code);
  if (!login) return undefined;
  pending.delete(code);
  if (!allow) return null;
  const url = new URL(login.callback);
  url.searchParams.set("token", login.token);
  return url.href;
}

/** Forgets every waiting login, for tests. */
export function clearCliLogins(): void {
  pending.clear();
}
