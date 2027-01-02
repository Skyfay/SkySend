import { createMiddleware } from "hono/factory";
import { getCookie } from "hono/cookie";
import type { Config } from "../lib/config.js";
import type { OidcUser } from "../auth/types.js";
import { verifySessionJwt, sessionCookieName } from "../auth/session.js";
import { isEmailAllowed } from "../auth/allowlist.js";

/**
 * Variables injected into the Hono context by the OIDC guard.
 */
export interface OidcGuardVariables {
  oidcUser: OidcUser;
}

/**
 * Factory that creates a Hono middleware which enforces OIDC authentication.
 *
 * Accepts authentication via:
 * 1. The session cookie, see `sessionCookieName` (browser / web clients)
 * 2. `Authorization: Bearer <token>` header (CLI clients)
 *
 * If the token is valid, the resolved user is placed in `c.var.oidcUser`
 * and the request continues. Otherwise a 401 JSON response is returned.
 */
export function createOidcGuard(config: Config) {
  const sessionCookie = sessionCookieName(config.BASE_URL);
  return createMiddleware<{ Variables: OidcGuardVariables }>(async (c, next) => {
    // Prefer the session cookie; fall back to Bearer token for CLI clients.
    let token = getCookie(c, sessionCookie);
    if (!token) {
      const authHeader = c.req.header("Authorization");
      if (authHeader?.startsWith("Bearer ")) {
        token = authHeader.slice(7);
      }
    }
    if (!token) {
      return c.json({ error: "Authentication required" }, 401);
    }
    const user = await verifySessionJwt(token, config.OIDC_SESSION_SECRET!);
    if (!user) {
      return c.json({ error: "Session expired or invalid" }, 401);
    }
    if (!isEmailAllowed(config, user)) {
      return c.json({ error: "Email address is not authorized" }, 403);
    }
    c.set("oidcUser", user);
    await next();
  });
}
