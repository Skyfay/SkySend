/**
 * The sign-in with OpenID Connect. The login runs in a browser window of the system, so the app
 * never sees a password. The server sends a code back through the URL scheme of the app, which
 * another app may claim as well, so only the verifier that stays in here turns it into a session.
 */
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { fromBase64url, randomBytes, toBase64url } from "@skysend/crypto";
import { z } from "zod";
import { apiFor } from "./api";
import { createStore } from "./store";

const RETURN_URL = "skysend://auth";

/** What the app reads from the token. Only the server checks its signature. */
const claimsSchema = z.object({ name: z.string(), email: z.string(), exp: z.number() });

export interface Session {
  token: string;
  name: string;
  email: string;
  expiresAt: number;
}

/** The sessions by server, null for none. A server that nobody asked about yet is missing. */
export const sessions = createStore<Readonly<Record<string, Session | null>>>({});
/** Whether the window for the login is open. */
export const signingIn = createStore(false);

const keep = (server: string, session: Session | null) =>
  sessions.set({ ...sessions.get(), [server]: session });

/** Names in the keychain allow only a few characters, an address has others. */
const keyOf = (server: string) => `session-${toBase64url(new TextEncoder().encode(server))}`;

export function sessionFrom(token: string): Session | null {
  try {
    const payload = new TextDecoder().decode(fromBase64url(token.split(".")[1] ?? ""));
    const { name, email, exp } = claimsSchema.parse(JSON.parse(payload));
    return { token, name, email, expiresAt: exp * 1000 };
  } catch {
    return null;
  }
}

/** A session that ends within seconds would not live through the request it is for. */
export const isValid = (session: Session | null | undefined, now: number): session is Session =>
  !!session && session.expiresAt - 30_000 > now;

export async function loadSession(server: string): Promise<Session | null> {
  const known = sessions.get()[server];
  if (known !== undefined) return known;
  // A keychain that cannot give it out means to sign in again, which always works.
  const token = await SecureStore.getItemAsync(keyOf(server)).catch(() => null);
  // A login may have finished meanwhile.
  if (sessions.get()[server] === undefined) keep(server, token ? sessionFrom(token) : null);
  return sessions.get()[server] ?? null;
}

/** The token for a request, undefined without a session that still counts. */
export async function tokenFor(server: string): Promise<string | undefined> {
  const session = await loadSession(server);
  return isValid(session, Date.now()) ? session.token : undefined;
}

/** Forgets a session on this device, like one the server no longer takes. */
export async function dropSession(server: string): Promise<void> {
  keep(server, null);
  await SecureStore.deleteItemAsync(keyOf(server)).catch(() => {});
}

/** Opens the login of a server. False when the person closed or refused it. */
export async function signIn(server: string): Promise<boolean> {
  if (signingIn.get()) return false;
  signingIn.set(true);
  try {
    const verifier = toBase64url(randomBytes(32));
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = toBase64url(new Uint8Array(hash));
    const result = await WebBrowser.openAuthSessionAsync(
      `${server}/auth/login?app_challenge=${challenge}`,
      RETURN_URL,
    );
    const code =
      result.type === "success" ? /[?&]code=([A-Za-z0-9_-]{43})(?:[&#]|$)/.exec(result.url) : null;
    if (!code) return false;
    const token = await apiFor(server).redeemAppLogin(code[1]!, verifier);
    const session = sessionFrom(token);
    if (!session) throw new Error("The server sent no session");
    keep(server, session);
    // Without the keychain the session lasts until the app ends.
    await SecureStore.setItemAsync(keyOf(server), token, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }).catch(() => {});
    return true;
  } finally {
    signingIn.set(false);
  }
}

/** Ends a session here and on its server. Without a network the server lets it expire. */
export async function signOut(server: string): Promise<void> {
  const token = await tokenFor(server);
  await dropSession(server);
  if (token)
    await apiFor(server, token)
      .endAppSession()
      .catch(() => {});
}
