import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { getCookie } from "hono/cookie";
import {
  discovery,
  allowInsecureRequests,
  buildAuthorizationUrl,
  authorizationCodeGrant,
  buildEndSessionUrl,
} from "openid-client";
import type { Config } from "../lib/config.js";
import type { OidcAdapterProfile } from "../auth/types.js";
import {
  createSessionJwt,
  readSession,
  verifySessionJwt,
  createPkceState,
  createPkceJwt,
  verifyPkceJwt,
  sessionCookieName,
  pkceCookieName,
  sessionCookieOptions,
  pkceCookieOptions,
  clearCookieOptions,
} from "../auth/session.js";
import { describeError } from "../lib/log-error.js";
import { requireJson } from "../middleware/require-json.js";
import { describeLogin, holdLogin, redeemAppCode, settleLogin } from "../lib/cli-login.js";
import { revokeSession } from "../lib/session-revocation.js";
import { isEmailAllowed, isVerifiedEmailAllowed } from "../auth/allowlist.js";

/** 32 bytes in base64url: a code, or the challenge and the verifier of the app. */
const secretSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** The body of the two requests of the page that allows a login of the CLI or the app. */
const cliLoginBodySchema = z.object({
  code: secretSchema,
  allow: z.boolean().optional(),
});

/** These bodies are at most two values of 43 characters, so 1 KiB is plenty. */
const cliLoginBodyLimit = bodyLimit({
  maxSize: 1024,
  onError: (c) => c.json({ error: "Request body too large" }, 413),
});

const appTokenBodySchema = z.object({ code: secretSchema, verifier: secretSchema });

/**
 * Create the OIDC auth route group (/auth/*).
 *
 * Discovery is lazy with caching:
 *   - A background warm-up is attempted immediately when the route is created.
 *   - If the provider is unreachable at startup, the server still starts normally.
 *   - On the first actual login request, discovery is retried if not yet cached.
 *   - Once cached, the result is reused for the lifetime of the process.
 *
 * Routes:
 *   GET /auth/login     - Redirect to OIDC provider (PKCE flow)
 *   GET /auth/callback  - Handle provider callback, set session cookie
 *   GET /auth/logout    - Revoke the session, clear its cookie, redirect home
 *   POST /auth/cli/describe, /auth/cli/confirm - The page that allows a login of a CLI or the app
 *   POST /auth/app/token  - The app exchanges the code of an allowed login for the session
 *   POST /auth/app/logout - The app revokes its session
 *   GET /auth/session   - Return current user or 401
 */
export function createAuthRoute(config: Config, adapter: OidcAdapterProfile): Hono {
  const app = new Hono();

  // These routes live outside /api, so the no-store of the /api group does not reach them. The
  // session answer carries the user's name and email under a URL that is the same for everyone,
  // and the redirects set cookies, so a caching proxy that stores responses without a directive
  // would hand one user's answer to the next.
  app.use("*", async (c, next) => {
    await next();
    c.res.headers.set("Cache-Control", "no-store");
  });

  const sessionCookie = sessionCookieName(config.BASE_URL);
  const pkceCookie = pkceCookieName(config.BASE_URL);
  const clearOpts = clearCookieOptions(config.BASE_URL);
  const redirectUri = config.OIDC_REDIRECT_URI ?? `${config.BASE_URL}/auth/callback`;

  // ── Discovery cache (lazy + single-flight) ────────────

  type OidcConfig = Awaited<ReturnType<typeof discovery>>;
  let cachedOidcConfig: OidcConfig | null = null;
  let pendingDiscovery: Promise<OidcConfig> | null = null;

  function fetchOidcConfig(): Promise<OidcConfig> {
    if (cachedOidcConfig) return Promise.resolve(cachedOidcConfig);
    if (pendingDiscovery) return pendingDiscovery;

    const discoveryOptions = config.OIDC_ALLOW_INSECURE_ISSUER
      ? { execute: [allowInsecureRequests] }
      : {};

    pendingDiscovery = discovery(
      new URL(config.OIDC_ISSUER!),
      config.OIDC_CLIENT_ID!,
      config.OIDC_CLIENT_SECRET!,
      undefined,
      discoveryOptions,
    )
      .then((cfg) => {
        cachedOidcConfig = cfg;
        pendingDiscovery = null;
        console.log(`[oidc] Provider metadata loaded from ${config.OIDC_ISSUER}`);
        return cfg;
      })
      .catch((err) => {
        pendingDiscovery = null; // allow retry on next request
        throw err;
      });

    return pendingDiscovery;
  }

  // Background warm-up: try at startup but don't block or crash if it fails
  fetchOidcConfig().catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[oidc] Startup discovery failed (will retry on first login): ${msg}`);
  });

  // ── Login ────────────────────────────────────────────

  app.get("/login", async (c) => {
    let oidcConfig: OidcConfig;
    try {
      oidcConfig = await fetchOidcConfig();
    } catch (err) {
      console.error("[oidc] Discovery failed:", describeError(err));
      return c.json({ error: "OIDC provider is currently unreachable - try again later" }, 503);
    }

    // Optional CLI callback URL - strictly validated to prevent open redirects.
    // Only http://localhost:{port} and http://127.0.0.1:{port} are accepted.
    // Port must be in the valid TCP range 1-65535.
    const cliCallbackParam = c.req.query("cli_callback");
    let cliCallback: string | undefined;
    if (cliCallbackParam !== undefined) {
      let parsedCallback: URL;
      try {
        parsedCallback = new URL(cliCallbackParam);
      } catch {
        return c.json({ error: "Invalid cli_callback: not a valid URL" }, 400);
      }
      const port = parseInt(parsedCallback.port, 10);
      if (
        parsedCallback.protocol !== "http:" ||
        (parsedCallback.hostname !== "localhost" && parsedCallback.hostname !== "127.0.0.1") ||
        !parsedCallback.port ||
        port < 1 ||
        port > 65535
      ) {
        return c.json(
          { error: "Invalid cli_callback: only http://localhost or http://127.0.0.1 is allowed" },
          400,
        );
      }
      cliCallback = cliCallbackParam;
    }

    // The mobile app sends the hash of a secret it keeps instead of an address.
    const appChallenge = c.req.query("app_challenge");
    if (appChallenge !== undefined) {
      if (cliCallback !== undefined || !secretSchema.safeParse(appChallenge).success) {
        return c.json({ error: "Invalid app_challenge" }, 400);
      }
    }

    const pkce = { ...(await createPkceState()), cliCallback, appChallenge };
    const scopes = config.OIDC_SCOPES.split(" ").filter(Boolean);

    const authUrl = buildAuthorizationUrl(oidcConfig, {
      redirect_uri: redirectUri,
      scope: scopes.join(" "),
      state: pkce.state,
      nonce: pkce.nonce,
      code_challenge: pkce.codeChallenge,
      code_challenge_method: "S256",
      ...(config.OIDC_AUTHORIZATION_PROMPT ? { prompt: config.OIDC_AUTHORIZATION_PROMPT } : {}),
    });

    const pkceToken = await createPkceJwt(pkce, config.OIDC_SESSION_SECRET!);
    const cookieOpts = pkceCookieOptions(config.BASE_URL);
    c.header("Set-Cookie", `${pkceCookie}=${pkceToken}; ${cookieOpts}`);

    return c.redirect(authUrl.href, 302);
  });

  // ── Callback ─────────────────────────────────────────

  app.get("/callback", async (c) => {
    const pkceToken = getCookie(c, pkceCookie);
    if (!pkceToken) {
      return c.json({ error: "Missing PKCE cookie - login session expired" }, 400);
    }

    const pkce = await verifyPkceJwt(pkceToken, config.OIDC_SESSION_SECRET!);
    if (!pkce) {
      return c.json({ error: "Invalid or expired PKCE cookie" }, 400);
    }

    let oidcConfig: OidcConfig;
    try {
      oidcConfig = await fetchOidcConfig();
    } catch (err) {
      console.error("[oidc] Discovery failed during callback:", describeError(err));
      return c.json({ error: "OIDC provider is currently unreachable - try again later" }, 503);
    }

    const callbackUrl = new URL(c.req.url);
    const expectedBase = new URL(redirectUri);
    callbackUrl.protocol = expectedBase.protocol;
    callbackUrl.host = expectedBase.host;

    let tokens: Awaited<ReturnType<typeof authorizationCodeGrant>>;
    try {
      tokens = await authorizationCodeGrant(oidcConfig, callbackUrl, {
        pkceCodeVerifier: pkce.codeVerifier,
        expectedState: pkce.state,
        expectedNonce: pkce.nonce,
      });
    } catch (err) {
      console.error("[oidc] Token exchange failed:", describeError(err));
      return c.json({ error: "Token exchange failed" }, 400);
    }

    const claims = tokens.claims();
    if (!claims) {
      return c.json({ error: "No ID token claims received" }, 400);
    }

    const user = adapter.extractUser(claims as Record<string, unknown>);
    if (!isVerifiedEmailAllowed(config, user, claims as Record<string, unknown>)) {
      c.header("Set-Cookie", `${pkceCookie}=; ${clearOpts}`, { append: true });
      return c.json({ error: "Email address is not authorized or verified" }, 403);
    }
    const sessionJwt = await createSessionJwt(
      user,
      config.OIDC_SESSION_SECRET!,
      config.OIDC_SESSION_DURATION,
    );

    c.header("Set-Cookie", `${pkceCookie}=; ${clearOpts}`, { append: true });

    // A login of the CLI or the app waits for the user to allow it on a page of the instance,
    // which then hands it over: the token to the client's loopback listener, a code to the app.
    // Any web page can start a login, so sending it on without asking handed a session to
    // whatever listened on the port it named (GHSA-8m5x-35mm-7jmw). The code goes in the
    // fragment, which no log and no server sees.
    const target = pkce.cliCallback
      ? { callback: pkce.cliCallback }
      : pkce.appChallenge
        ? { challenge: pkce.appChallenge }
        : null;
    if (target) {
      const code = holdLogin(sessionJwt, target, user);
      return c.redirect(`/cli-login#${code}`, 302);
    }

    const sessionOpts = sessionCookieOptions(config.BASE_URL, config.OIDC_SESSION_DURATION);
    c.header("Set-Cookie", `${sessionCookie}=${sessionJwt}; ${sessionOpts}`, { append: true });

    return c.redirect("/", 302);
  });

  // ── Logout ───────────────────────────────────────────

  app.get("/logout", async (c) => {
    c.header("Set-Cookie", `${sessionCookie}=; ${clearOpts}`);

    // The session ends for good, a copy of the token included. The CLI signs out with its
    // bearer token the same way.
    const bearer = c.req.header("Authorization");
    const token =
      getCookie(c, sessionCookie) ?? (bearer?.startsWith("Bearer ") ? bearer.slice(7) : undefined);
    const session = token ? await readSession(token, config.OIDC_SESSION_SECRET!) : null;
    if (session?.id) revokeSession(session.id, session.expiresAt);

    // Use cached config for end-session redirect if available
    if (cachedOidcConfig) {
      try {
        const endSessionUrl = buildEndSessionUrl(cachedOidcConfig, {
          post_logout_redirect_uri: config.BASE_URL + "/",
        });
        return c.redirect(endSessionUrl.href, 302);
      } catch {
        // Provider doesn't support end_session
      }
    }
    return c.redirect("/", 302);
  });

  // ── Login of the CLI or the app, allowed on a page of the instance ─────

  app.post("/cli/describe", requireJson, cliLoginBodyLimit, async (c) => {
    const body = cliLoginBodySchema.safeParse(await c.req.json().catch(() => null));
    const login = body.success ? describeLogin(body.data.code) : null;
    if (!login) return c.json({ error: "Login request expired or already used" }, 404);
    return c.json(login, 200);
  });

  app.post("/cli/confirm", requireJson, cliLoginBodyLimit, async (c) => {
    const body = cliLoginBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success || body.data.allow === undefined) {
      return c.json({ error: "Invalid request" }, 400);
    }
    const redirect = settleLogin(body.data.code, body.data.allow);
    if (redirect === undefined) {
      return c.json({ error: "Login request expired or already used" }, 404);
    }
    return c.json(redirect === null ? { ok: true } : { ok: true, redirect }, 200);
  });

  // ── Session of the app ───────────────────────────────

  app.post("/app/token", requireJson, cliLoginBodyLimit, async (c) => {
    const body = appTokenBodySchema.safeParse(await c.req.json().catch(() => null));
    const token = body.success ? redeemAppCode(body.data.code, body.data.verifier) : null;
    if (!token) return c.json({ error: "Login request expired or already used" }, 404);
    return c.json({ token }, 200);
  });

  // Unlike /logout it answers without a redirect, which React Native would follow.
  app.post("/app/logout", async (c) => {
    const bearer = c.req.header("Authorization");
    const session = bearer?.startsWith("Bearer ")
      ? await readSession(bearer.slice(7), config.OIDC_SESSION_SECRET!)
      : null;
    if (session?.id) revokeSession(session.id, session.expiresAt);
    return c.json({ ok: true }, 200);
  });

  // ── Session ──────────────────────────────────────────

  app.get("/session", async (c) => {
    const token = getCookie(c, sessionCookie);
    if (!token) {
      return c.json({ error: "Not authenticated" }, 401);
    }
    const user = await verifySessionJwt(token, config.OIDC_SESSION_SECRET!);
    if (!user) {
      return c.json({ error: "Session expired or invalid" }, 401);
    }
    if (!isEmailAllowed(config, user)) {
      return c.json({ error: "Email address is not authorized" }, 403);
    }
    return c.json(user, 200);
  });

  return app;
}
