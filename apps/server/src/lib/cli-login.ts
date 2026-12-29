import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { OidcUser } from "../auth/types.js";

/**
 * CLI logins that finished at the provider and wait for the user to allow them on a page of
 * the instance. Before, the callback sent the session token straight on to whatever loopback
 * URL the login request named, so any web page could start a login in a signed-in browser and
 * hand a session to a program listening on a port of its choice, without a click
 * (GHSA-8m5x-35mm-7jmw). The code reaches only the browser that finished the login, in the
 * fragment of the page that asks, and a page on another site can neither read it nor send the
 * JSON request that confirms it. In memory only, like every other short-lived state here.
 *
 * A login of the mobile app waits here the same way. It comes back through the URL scheme of the
 * app, which any other app may claim as well, so the address carries no token but a code. Only
 * who knows the verifier behind the challenge of the login can exchange it, like in PKCE.
 */

/** How long a login waits for the user to allow it. */
export const CLI_LOGIN_TTL_MS = 5 * 60 * 1000;
/** Logins that wait at the same time, so a flood of finished logins cannot fill the memory. */
const MAX_PENDING = 1000;

/** How long the app has to exchange the code of an allowed login. */
export const APP_CODE_TTL_MS = 60 * 1000;
/** Where the app waits for its login. Fixed, so a login can name no other address. */
export const APP_CALLBACK = "skysend://auth";

/** Who gets the session: the loopback URL of a CLI, or the app that knows the verifier. */
export type LoginTarget = { callback: string } | { challenge: string };

interface PendingLogin {
  token: string;
  target: LoginTarget;
  user: OidcUser;
  expiresAt: number;
}

interface AppGrant {
  token: string;
  challenge: string;
  expiresAt: number;
}

const pending = new Map<string, PendingLogin>();
const grants = new Map<string, AppGrant>();

/** Adds an entry under a new code. The oldest one goes when there are too many. */
function keep<T extends { expiresAt: number }>(entries: Map<string, T>, entry: T): string {
  const now = Date.now();
  for (const [code, { expiresAt }] of entries) {
    if (expiresAt <= now) entries.delete(code);
  }
  if (entries.size >= MAX_PENDING) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) entries.delete(oldest);
  }
  const code = randomBytes(32).toString("base64url");
  entries.set(code, entry);
  return code;
}

/** Keeps a finished login until the user allows or refuses it. Returns its code. */
export function holdLogin(token: string, target: LoginTarget, user: OidcUser): string {
  return keep(pending, { token, target, user, expiresAt: Date.now() + CLI_LOGIN_TTL_MS });
}

function find(code: string): PendingLogin | null {
  const login = pending.get(code);
  if (!login) return null;
  if (login.expiresAt <= Date.now()) {
    pending.delete(code);
    return null;
  }
  return login;
}

/** What the page shows before the user decides: who signs in, and the port of a CLI. */
export function describeLogin(
  code: string,
): { name: string; email: string; client: "cli" | "app"; port?: string } | null {
  const login = find(code);
  if (!login) return null;
  const { name, email } = login.user;
  return "callback" in login.target
    ? { name, email, client: "cli", port: new URL(login.target.callback).port }
    : { name, email, client: "app" };
}

/**
 * Ends a waiting login and returns where the browser goes. Allowed, the URL delivers the token to
 * a CLI or a code to the app. Refused, the app only learns that it is over, and a CLI gets null.
 * Either way the code works only once.
 */
export function settleLogin(code: string, allow: boolean): string | null | undefined {
  const login = find(code);
  if (!login) return undefined;
  pending.delete(code);
  const { target, token } = login;
  if ("challenge" in target) {
    if (!allow) return APP_CALLBACK;
    const { challenge } = target;
    const grant = keep(grants, { token, challenge, expiresAt: Date.now() + APP_CODE_TTL_MS });
    return `${APP_CALLBACK}?code=${grant}`;
  }
  if (!allow) return null;
  const url = new URL(target.callback);
  url.searchParams.set("token", token);
  return url.href;
}

/** The session behind a code of the app, for whoever knows the verifier. One try per code. */
export function redeemAppCode(code: string, verifier: string): string | null {
  const grant = grants.get(code);
  if (!grant) return null;
  grants.delete(code);
  if (grant.expiresAt <= Date.now()) return null;
  const given = createHash("sha256").update(verifier).digest();
  const expected = Buffer.from(grant.challenge, "base64url");
  return given.length === expected.length && timingSafeEqual(given, expected) ? grant.token : null;
}

/** Forgets every waiting login, for tests. */
export function clearLogins(): void {
  pending.clear();
  grants.clear();
}
