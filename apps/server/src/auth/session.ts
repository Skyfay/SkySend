import { SignJWT, jwtVerify } from "jose";
import {
  randomPKCECodeVerifier,
  calculatePKCECodeChallenge,
  randomState,
  randomNonce,
} from "openid-client";
import type { OidcUser } from "./types.js";
import { isSessionRevoked } from "../lib/session-revocation.js";

// ── JWT session ────────────────────────────────────────

/** Whether browsers reach the instance over HTTPS. */
function isHttps(baseUrl: string): boolean {
  return new URL(baseUrl).protocol === "https:";
}

/**
 * Browsers accept a cookie named `__Host-` only from the host itself, with `Secure`, `Path=/`
 * and no `Domain`. Over plain HTTP they refuse the prefix, so the name stays without it there.
 * Never fall back to the plain name on HTTPS.
 */
function cookieName(name: string, baseUrl: string): string {
  return isHttps(baseUrl) ? `__Host-${name}` : name;
}

/**
 * Sign a session JWT containing the user's identity.
 * Uses HS256 with the provided secret.
 */
export async function createSessionJwt(
  user: OidcUser,
  secret: string,
  durationSec: number,
): Promise<string> {
  const key = await importSecret(secret);
  return new SignJWT({ sub: user.sub, name: user.name, email: user.email })
    .setProtectedHeader({ alg: "HS256" })
    // A random ID that logout can revoke, see lib/session-revocation.ts.
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${durationSec}s`)
    .sign(key);
}

/** A valid session: its user, and the ID and expiry logout revokes it by. */
export interface Session {
  user: OidcUser;
  id: string | null;
  expiresAt: Date;
}

/**
 * Verify a session JWT. Returns the session or null if invalid, expired or signed out. A token
 * from before 3.4 carries no ID and cannot be revoked, it expires within a day.
 */
export async function readSession(token: string, secret: string): Promise<Session | null> {
  try {
    const key = await importSecret(secret);
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    if (
      typeof payload["sub"] !== "string" ||
      typeof payload["name"] !== "string" ||
      typeof payload["email"] !== "string" ||
      typeof payload.exp !== "number"
    ) {
      return null;
    }
    const id = typeof payload.jti === "string" ? payload.jti : null;
    if (id !== null && isSessionRevoked(id)) return null;
    return {
      user: { sub: payload["sub"], name: payload["name"], email: payload["email"] },
      id,
      expiresAt: new Date(payload.exp * 1000),
    };
  } catch {
    return null;
  }
}

/**
 * Verify a session JWT. Returns the user payload or null if invalid, expired or signed out.
 */
export async function verifySessionJwt(
  token: string,
  secret: string,
): Promise<OidcUser | null> {
  return (await readSession(token, secret))?.user ?? null;
}

// ── PKCE helpers ───────────────────────────────────────

export interface PkceState {
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
  /** Optional CLI callback URL (only http://localhost or http://127.0.0.1). */
  cliCallback?: string;
  /** Optional S256 challenge of the mobile app, which alone can fetch the session. */
  appChallenge?: string;
}

/**
 * Generate a fresh PKCE state bundle (state, code_verifier, code_challenge).
 * Uses openid-client's crypto helpers which rely on the Web Crypto API.
 */
export async function createPkceState(): Promise<PkceState> {
  const state = randomState();
  const nonce = randomNonce();
  const codeVerifier = randomPKCECodeVerifier();
  const codeChallenge = await calculatePKCECodeChallenge(codeVerifier);
  return { state, nonce, codeVerifier, codeChallenge };
}

/**
 * Sign a short-lived PKCE JWT (5 minutes) for the state + codeVerifier.
 * Optionally embeds a CLI callback URL for the device-browser flow.
 */
export async function createPkceJwt(
  pkce: PkceState,
  secret: string,
): Promise<string> {
  const key = await importSecret(secret);
  const payload: Record<string, string> = {
    state: pkce.state,
    nonce: pkce.nonce,
    codeVerifier: pkce.codeVerifier,
  };
  if (pkce.cliCallback) {
    payload["cliCallback"] = pkce.cliCallback;
  }
  if (pkce.appChallenge) {
    payload["appChallenge"] = pkce.appChallenge;
  }
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);
}

/**
 * Verify the PKCE cookie JWT. Returns the state bundle or null.
 */
export async function verifyPkceJwt(
  token: string,
  secret: string,
): Promise<Omit<PkceState, "codeChallenge"> | null> {
  try {
    const key = await importSecret(secret);
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    if (
      typeof payload["state"] === "string" &&
      typeof payload["nonce"] === "string" &&
      typeof payload["codeVerifier"] === "string"
    ) {
      return {
        state: payload["state"],
        nonce: payload["nonce"],
        codeVerifier: payload["codeVerifier"],
        cliCallback: typeof payload["cliCallback"] === "string" ? payload["cliCallback"] : undefined,
        appChallenge:
          typeof payload["appChallenge"] === "string" ? payload["appChallenge"] : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

// ── Cookie helpers ─────────────────────────────────────

/** The name of the session cookie of this instance. */
export function sessionCookieName(baseUrl: string): string {
  return cookieName("skysend-auth", baseUrl);
}

/** The name of the cookie that carries the PKCE state through a login. */
export function pkceCookieName(baseUrl: string): string {
  return cookieName("skysend-pkce", baseUrl);
}

/**
 * Build the cookie attribute string for the session cookie.
 * Secure flag is set when BASE_URL is an https:// address.
 */
export function sessionCookieOptions(baseUrl: string, maxAgeSec: number): string {
  const parts = [
    `Max-Age=${maxAgeSec}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (isHttps(baseUrl)) parts.push("Secure");
  return parts.join("; ");
}

/**
 * Build a short-lived (5-minute) cookie attribute string for the PKCE cookie.
 */
export function pkceCookieOptions(baseUrl: string): string {
  return sessionCookieOptions(baseUrl, 300);
}

/**
 * Build a Set-Cookie header value that clears a cookie. It needs the same attributes, since
 * browsers ignore a `__Host-` cookie without `Secure`, also one that only clears it.
 */
export function clearCookieOptions(baseUrl: string): string {
  return sessionCookieOptions(baseUrl, 0);
}

// ── Internal ───────────────────────────────────────────

async function importSecret(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
