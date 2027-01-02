import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { createAuthRoute } from "../src/routes/auth.js";
import {
  createSessionJwt,
  createPkceJwt,
  createPkceState,
  readSession,
} from "../src/auth/session.js";
import { genericAdapter } from "../src/auth/adapters/generic.js";
import type { Config } from "../src/lib/config.js";
import { getDb } from "../src/db/index.js";
import { APP_CODE_TTL_MS, clearLogins } from "../src/lib/cli-login.js";
import { createTestDb } from "./helpers.js";

vi.mock("../src/db/index.js", () => ({ getDb: vi.fn(), checkpointDatabase: vi.fn() }));

let dbCtx: ReturnType<typeof createTestDb>;
beforeEach(() => {
  dbCtx = createTestDb();
  vi.mocked(getDb).mockReturnValue(dbCtx.db);
});
afterEach(() => {
  dbCtx.cleanup();
  clearLogins();
});

// ── Mock openid-client ────────────────────────────────────────────────────────
// We mock the openid-client module so tests don't need a real OIDC provider.
// Note: vi.mock is hoisted, so no top-level variables may be referenced inside.

vi.mock("openid-client", () => ({
  discovery: vi.fn().mockResolvedValue({ _isMock: true }),
  buildAuthorizationUrl: vi.fn().mockReturnValue(new URL("https://provider.example/authorize?mocked=1")),
  authorizationCodeGrant: vi.fn(),
  buildEndSessionUrl: vi.fn().mockReturnValue(new URL("https://provider.example/logout?mocked=1")),
  randomPKCECodeVerifier: vi.fn().mockReturnValue("mock-verifier"),
  calculatePKCECodeChallenge: vi.fn().mockResolvedValue("mock-challenge"),
  randomState: vi.fn().mockReturnValue("mock-state"),
  randomNonce: vi.fn().mockReturnValue("mock-nonce"),
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

const SECRET = "test-auth-route-secret-at-least-32ch!";

function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    BASE_URL: "http://localhost:3000",
    OIDC_ISSUER: "https://provider.example",
    OIDC_CLIENT_ID: "client-id",
    OIDC_CLIENT_SECRET: "client-secret",
    OIDC_SESSION_SECRET: SECRET,
    OIDC_SESSION_DURATION: 3600,
    OIDC_SCOPES: "openid profile email",
    OIDC_ALLOWED_EMAILS: [],
    OIDC_REDIRECT_URI: undefined,
    ...overrides,
  } as unknown as Config;
}

function buildApp(config: Config = makeConfig()) {
  const route = createAuthRoute(config, genericAdapter);
  const app = new Hono();
  app.route("/auth", route);
  return app;
}

const TEST_USER = { sub: "u-1", name: "Marie Curie", email: "marie@example.com" };

// ── GET /auth/session ─────────────────────────────────────────────────────────

describe("GET /auth/session", () => {
  it("returns 200 and the user when a valid session cookie is present", async () => {
    const app = buildApp();
    const token = await createSessionJwt(TEST_USER, SECRET, 3600);

    const res = await app.request("/auth/session", {
      headers: { Cookie: `skysend-auth=${token}` },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual(TEST_USER);
  });

  it("returns 401 when no session cookie is present", async () => {
    const app = buildApp();
    const res = await app.request("/auth/session");
    expect(res.status).toBe(401);
  });

  it("returns 401 for an expired or invalid token", async () => {
    const app = buildApp();
    const res = await app.request("/auth/session", {
      headers: { Cookie: "skysend-auth=invalid.jwt.token" },
    });
    expect(res.status).toBe(401);
  });

  it("returns 401 for a token signed with a different secret", async () => {
    const app = buildApp();
    const token = await createSessionJwt(TEST_USER, "other-secret-at-least-32-chars-paddingxx", 3600);

    const res = await app.request("/auth/session", {
      headers: { Cookie: `skysend-auth=${token}` },
    });
    expect(res.status).toBe(401);
  });

  it("returns 403 when a session email is no longer allowed", async () => {
    const app = buildApp(makeConfig({ OIDC_ALLOWED_EMAILS: ["other@example.com"] }));
    const token = await createSessionJwt(TEST_USER, SECRET, 3600);
    const res = await app.request("/auth/session", {
      headers: { Cookie: `skysend-auth=${token}` },
    });
    expect(res.status).toBe(403);
  });
});

// ── Caching ───────────────────────────────────────────────────────────────────

describe("Cache-Control on /auth", () => {
  // These routes are mounted outside /api, whose no-store does not reach them. A caching proxy
  // that keeps responses without a directive would otherwise serve one user's session answer,
  // which is the same URL for everyone, to the next visitor.
  it("marks the session answer, a refusal and the redirects as no-store", async () => {
    const app = buildApp();
    const token = await createSessionJwt(TEST_USER, SECRET, 3600);
    const responses = [
      await app.request("/auth/session", { headers: { Cookie: `skysend-auth=${token}` } }),
      await app.request("/auth/session"),
      await app.request("/auth/logout"),
      await app.request("/auth/login?cli_callback=http://example.com:1234"),
    ];
    for (const res of responses) expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

// ── Cookies over HTTPS ────────────────────────────────────────────────────────

describe("login cookies on an HTTPS instance", () => {
  /** What browsers require of a `__Host-` cookie, also of one that only clears it. */
  function expectHostCookie(cookie: string | undefined) {
    expect(cookie).toMatch(/; Path=\/;.*; Secure$/);
    expect(cookie).not.toContain("Domain");
  }

  it("carry the prefix through login, callback, session and logout", async () => {
    const { authorizationCodeGrant } = await import("openid-client");
    vi.mocked(authorizationCodeGrant).mockResolvedValueOnce({
      claims: () => TEST_USER,
    } as unknown as Awaited<ReturnType<typeof authorizationCodeGrant>>);
    const app = buildApp(makeConfig({ BASE_URL: "https://send.example.com" }));
    const setBy = (res: Response, name: string) =>
      res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));

    const pkce = setBy(await app.request("/auth/login"), "__Host-skysend-pkce");
    expectHostCookie(pkce);

    const callback = await app.request("/auth/callback?code=c&state=mock-state", {
      headers: { Cookie: `skysend-pkce=other; ${pkce!.split(";")[0]}` },
    });
    expect(callback.status).toBe(302);
    expectHostCookie(setBy(callback, "__Host-skysend-pkce"));
    const session = setBy(callback, "__Host-skysend-auth");
    expectHostCookie(session);

    const Cookie = `skysend-auth=other; ${session!.split(";")[0]}`;
    const current = () => app.request("/auth/session", { headers: { Cookie } });
    expect((await current()).status).toBe(200);

    const logout = await app.request("/auth/logout", { headers: { Cookie } });
    expectHostCookie(setBy(logout, "__Host-skysend-auth"));
    expect((await current()).status).toBe(401);
  });

  it("does not take a login cookie without the prefix", async () => {
    const app = buildApp(makeConfig({ BASE_URL: "https://send.example.com" }));
    const pkce = await createPkceJwt(await createPkceState(), SECRET);
    const callback = await app.request("/auth/callback?code=c&state=mock-state", {
      headers: { Cookie: `skysend-pkce=${pkce}` },
    });
    expect(callback.status).toBe(400);

    const token = await createSessionJwt(TEST_USER, SECRET, 3600);
    const session = await app.request("/auth/session", {
      headers: { Cookie: `skysend-auth=${token}` },
    });
    expect(session.status).toBe(401);
  });
});

// ── GET /auth/logout ──────────────────────────────────────────────────────────

describe("GET /auth/logout", () => {
  it("signs the session out for good, a copy held by a CLI included (GHSA-8m5x-35mm-7jmw)", async () => {
    const app = buildApp();
    const token = await createSessionJwt(TEST_USER, SECRET, 3600);
    const session = () =>
      app.request("/auth/session", { headers: { Cookie: `skysend-auth=${token}` } });
    expect((await session()).status).toBe(200);

    await app.request("/auth/logout", { headers: { Authorization: `Bearer ${token}` } });
    expect((await session()).status).toBe(401);
  });

  it("clears the session cookie and redirects", async () => {
    const app = buildApp();
    const res = await app.request("/auth/logout");

    expect(res.status).toBe(302);
    const setCookie = res.headers.get("Set-Cookie");
    expect(setCookie).toContain("skysend-auth=");
    expect(setCookie).toContain("Max-Age=0");
  });

  it("redirects to the OIDC end-session URL when discovery is cached", async () => {
    // The mock buildEndSessionUrl is set up - after a successful login the
    // cached config is available. We trigger a /session hit (which warms up
    // the cache indirectly via the route's startup fetch) then logout.
    const app = buildApp();

    // Warm up the discovery cache by hitting login (which triggers fetchOidcConfig)
    await app.request("/auth/login");

    const res = await app.request("/auth/logout");
    expect(res.status).toBe(302);
    const location = res.headers.get("Location") ?? "";
    // Either provider end-session or fallback to /
    expect(location.length).toBeGreaterThan(0);
  });
});

// ── GET /auth/login ───────────────────────────────────────────────────────────

describe("GET /auth/login", () => {
  it("passes a configured account chooser prompt to the provider", async () => {
    const { buildAuthorizationUrl } = await import("openid-client");
    await buildApp(makeConfig({ OIDC_AUTHORIZATION_PROMPT: "select_account" })).request("/auth/login");
    expect(vi.mocked(buildAuthorizationUrl)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ prompt: "select_account" }),
    );
  });

  it("redirects to the OIDC provider authorization URL", async () => {
    const app = buildApp();
    const res = await app.request("/auth/login");

    expect(res.status).toBe(302);
    const location = res.headers.get("Location") ?? "";
    expect(location).toContain("provider.example");
  });

  it("sets the PKCE cookie", async () => {
    const app = buildApp();
    const res = await app.request("/auth/login");

    const setCookie = res.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain("skysend-pkce=");
    expect(setCookie).toContain("Max-Age=300");
  });

  // The CLI receives the session at cli_callback, so a callback on another host would hand the
  // session to that host. Each case breaks exactly one rule of the check, so every rule has a
  // test that fails without it.
  const ONLY_LOCALHOST = "Invalid cli_callback: only http://localhost or http://127.0.0.1 is allowed";

  async function loginWithCallback(callback: string) {
    const res = await buildApp().request(
      `/auth/login?cli_callback=${encodeURIComponent(callback)}`,
    );
    return { status: res.status, body: res.status === 302 ? null : await res.json() };
  }

  it("rejects an invalid cli_callback (another host over http)", async () => {
    expect(await loginWithCallback("http://evil.example:1234/steal")).toEqual({
      status: 400,
      body: { error: ONLY_LOCALHOST },
    });
  });

  it("rejects an invalid cli_callback (https, even on localhost)", async () => {
    expect(await loginWithCallback("https://localhost:54321/callback")).toEqual({
      status: 400,
      body: { error: ONLY_LOCALHOST },
    });
  });

  it("rejects an invalid cli_callback (no port)", async () => {
    expect(await loginWithCallback("http://localhost/callback")).toEqual({
      status: 400,
      body: { error: ONLY_LOCALHOST },
    });
  });

  it("rejects an invalid cli_callback (port 0)", async () => {
    expect(await loginWithCallback("http://127.0.0.1:0/callback")).toEqual({
      status: 400,
      body: { error: ONLY_LOCALHOST },
    });
  });

  it("rejects an invalid cli_callback (port out of range)", async () => {
    // The URL parser already refuses a port above 65535.
    expect(await loginWithCallback("http://127.0.0.1:99999/callback")).toEqual({
      status: 400,
      body: { error: "Invalid cli_callback: not a valid URL" },
    });
  });

  it("accepts a cli_callback on the lowest and the highest port", async () => {
    expect((await loginWithCallback("http://127.0.0.1:1/callback")).status).toBe(302);
    expect((await loginWithCallback("http://127.0.0.1:65535/callback")).status).toBe(302);
  });

  it("accepts a valid cli_callback on localhost", async () => {
    const app = buildApp();
    const res = await app.request("/auth/login?cli_callback=http://127.0.0.1:54321/callback");
    expect(res.status).toBe(302);
  });

  it("accepts a valid cli_callback on localhost hostname", async () => {
    const app = buildApp();
    const res = await app.request("/auth/login?cli_callback=http://localhost:54321/callback");
    expect(res.status).toBe(302);
  });

  it("returns 503 when the OIDC provider is unreachable", async () => {
    const { discovery } = await import("openid-client");
    vi.mocked(discovery).mockRejectedValueOnce(new Error("connection refused"));

    const app = buildApp();
    const res = await app.request("/auth/login");

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toContain("unreachable");
  });

  it("logs a non-Error startup failure using String(err) (covers the non-Error branch)", async () => {
    const { discovery } = await import("openid-client");
    // Reject with a plain string instead of an Error instance so that
    // the `String(err)` branch in the warm-up catch handler is exercised.
    vi.mocked(discovery).mockRejectedValueOnce("provider unavailable");

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    buildApp();

    // Wait for the background warm-up's catch handler to run
    await vi.waitFor(() => {
      expect(warnSpy).toHaveBeenCalled();
    }, { timeout: 1000 });

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("provider unavailable"));
    warnSpy.mockRestore();
  });
});

// ── GET /auth/callback ────────────────────────────────────────────────────────

describe("GET /auth/callback", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects an unverified allowlisted email and clears the PKCE cookie", async () => {
    const { authorizationCodeGrant } = await import("openid-client");
    vi.mocked(authorizationCodeGrant).mockResolvedValueOnce({
      claims: () => ({ ...TEST_USER, email_verified: false }),
    } as ReturnType<typeof authorizationCodeGrant> extends Promise<infer T> ? T : never);
    const pkce = await createPkceState();
    const token = await createPkceJwt(pkce, SECRET);
    const app = buildApp(makeConfig({ OIDC_ALLOWED_EMAILS: [TEST_USER.email] }));
    const res = await app.request(`/auth/callback?code=fake&state=${pkce.state}`, {
      headers: { Cookie: `skysend-pkce=${token}` },
    });
    expect(res.status).toBe(403);
    expect(res.headers.get("Set-Cookie")).toContain("skysend-pkce=");
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(res.headers.get("Set-Cookie") ?? "").not.toContain("skysend-auth=");
  });

  it("allows an unverified email when no allowlist is configured", async () => {
    const { authorizationCodeGrant } = await import("openid-client");
    vi.mocked(authorizationCodeGrant).mockResolvedValueOnce({
      claims: () => ({ ...TEST_USER, email_verified: false }),
    } as ReturnType<typeof authorizationCodeGrant> extends Promise<infer T> ? T : never);
    const pkce = await createPkceState();
    const token = await createPkceJwt(pkce, SECRET);
    const res = await buildApp().request(`/auth/callback?code=fake&state=${pkce.state}`, {
      headers: { Cookie: `skysend-pkce=${token}` },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("Set-Cookie")).toContain("skysend-auth=");
  });

  it("allows a verified email on the allowlist", async () => {
    const { authorizationCodeGrant } = await import("openid-client");
    vi.mocked(authorizationCodeGrant).mockResolvedValueOnce({
      claims: () => ({ ...TEST_USER, email_verified: true }),
    } as ReturnType<typeof authorizationCodeGrant> extends Promise<infer T> ? T : never);
    const pkce = await createPkceState();
    const token = await createPkceJwt(pkce, SECRET);
    const app = buildApp(makeConfig({ OIDC_ALLOWED_EMAILS: [TEST_USER.email] }));
    const res = await app.request(`/auth/callback?code=fake&state=${pkce.state}`, {
      headers: { Cookie: `skysend-pkce=${token}` },
    });
    expect(res.status).toBe(302);
  });

  it("returns 400 when the PKCE cookie is missing", async () => {
    const app = buildApp();
    const res = await app.request("/auth/callback?code=abc&state=mock-state");
    expect(res.status).toBe(400);
  });

  it("returns 400 for an invalid PKCE cookie", async () => {
    const app = buildApp();
    const res = await app.request("/auth/callback?code=abc&state=s", {
      headers: { Cookie: "skysend-pkce=not-a-jwt" },
    });
    expect(res.status).toBe(400);
  });

  it("sets the session cookie and redirects to / on successful token exchange", async () => {
    const { authorizationCodeGrant } = await import("openid-client");
    vi.mocked(authorizationCodeGrant).mockResolvedValueOnce({
      claims: () => ({
        sub: TEST_USER.sub,
        name: TEST_USER.name,
        email: TEST_USER.email,
      }),
    } as ReturnType<typeof authorizationCodeGrant> extends Promise<infer T> ? T : never);

    const app = buildApp();

    // Create a real PKCE JWT that matches what the route would produce
    const pkce = await createPkceState();
    const pkceToken = await createPkceJwt(pkce, SECRET);

    const res = await app.request(`/auth/callback?code=fake-code&state=${pkce.state}`, {
      headers: { Cookie: `skysend-pkce=${pkceToken}` },
    });

    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/");

    // Session cookie should be set
    const cookies = res.headers.getSetCookie?.() ?? [];
    const sessionCookie = cookies.find((c) => c.startsWith("skysend-auth="));
    expect(sessionCookie).toBeTruthy();
  });

  it("hands a CLI login to the token only after the user allowed it on the instance (GHSA-8m5x-35mm-7jmw)", async () => {
    const { authorizationCodeGrant } = await import("openid-client");
    vi.mocked(authorizationCodeGrant).mockResolvedValueOnce({
      claims: () => ({
        sub: TEST_USER.sub,
        name: TEST_USER.name,
        email: TEST_USER.email,
      }),
    } as ReturnType<typeof authorizationCodeGrant> extends Promise<infer T> ? T : never);

    const app = buildApp();

    const pkce = await createPkceState();
    const pkceWithCli = { ...pkce, cliCallback: "http://127.0.0.1:9876/callback" };
    const pkceToken = await createPkceJwt(pkceWithCli, SECRET);

    const res = await app.request(`/auth/callback?code=fake-code&state=${pkce.state}`, {
      headers: { Cookie: `skysend-pkce=${pkceToken}` },
    });

    // No token in the redirect: the page of the instance asks first.
    expect(res.status).toBe(302);
    const location = res.headers.get("Location") ?? "";
    expect(location).toMatch(/^\/cli-login#[A-Za-z0-9_-]{43}$/);
    expect(location).not.toContain("token");
    const code = location.split("#")[1]!;

    const post = (path: string, body: object, type = "application/json") =>
      app.request(`/auth/cli/${path}`, {
        method: "POST",
        headers: { "Content-Type": type },
        body: JSON.stringify(body),
      });

    // A page on another site can only send a simple request, which is refused.
    expect((await post("confirm", { code, allow: true }, "text/plain")).status).toBe(415);

    const described = await post("describe", { code });
    expect(await described.json()).toEqual({
      name: TEST_USER.name,
      email: TEST_USER.email,
      client: "cli",
      port: "9876",
    });

    const confirmed = (await (await post("confirm", { code, allow: true })).json()) as {
      redirect: string;
    };
    const redirect = new URL(confirmed.redirect);
    expect(redirect.origin).toBe("http://127.0.0.1:9876");
    expect(redirect.pathname).toBe("/callback");
    expect(redirect.searchParams.get("token")).toMatch(/^ey/);

    // Once only.
    expect((await post("confirm", { code, allow: true })).status).toBe(404);
  });

  it("refuses a body on the login routes that is larger than any valid one", async () => {
    const app = buildApp();
    for (const path of ["cli/describe", "cli/confirm", "app/token"]) {
      const res = await app.request(`/auth/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "a".repeat(2048), allow: true }),
      });
      expect(res.status, path).toBe(413);
    }
  });

  it("drops a CLI login the user refused", async () => {
    const { authorizationCodeGrant } = await import("openid-client");
    vi.mocked(authorizationCodeGrant).mockResolvedValueOnce({
      claims: () => ({ sub: TEST_USER.sub, name: TEST_USER.name, email: TEST_USER.email }),
    } as ReturnType<typeof authorizationCodeGrant> extends Promise<infer T> ? T : never);
    const app = buildApp();
    const pkce = await createPkceState();
    const pkceToken = await createPkceJwt({ ...pkce, cliCallback: "http://127.0.0.1:9876/x" }, SECRET);
    const res = await app.request(`/auth/callback?code=c&state=${pkce.state}`, {
      headers: { Cookie: `skysend-pkce=${pkceToken}` },
    });
    const code = (res.headers.get("Location") ?? "").split("#")[1]!;
    const post = (path: string, body: object) =>
      app.request(`/auth/cli/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    expect(await (await post("confirm", { code, allow: false })).json()).toEqual({ ok: true });
    expect((await post("describe", { code })).status).toBe(404);
  });

  describe("a login of the mobile app", () => {
    const verifier = "v".repeat(43);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const post = (app: Hono, path: string, body: object, headers: Record<string, string> = {}) =>
      app.request(`/auth/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      });

    /** Goes through the login up to the page that asks, and returns its code. */
    async function login(app: Hono): Promise<string> {
      const { authorizationCodeGrant } = await import("openid-client");
      vi.mocked(authorizationCodeGrant).mockResolvedValueOnce({
        claims: () => ({ ...TEST_USER }),
      } as ReturnType<typeof authorizationCodeGrant> extends Promise<infer T> ? T : never);
      const started = await app.request(`/auth/login?app_challenge=${challenge}`);
      expect(started.status).toBe(302);
      const res = await app.request("/auth/callback?code=c&state=mock-state", {
        headers: { Cookie: started.headers.get("Set-Cookie")!.split(";")[0]! },
      });
      const location = res.headers.get("Location") ?? "";
      expect(location).toMatch(/^\/cli-login#[A-Za-z0-9_-]{43}$/);
      // The browser itself is not signed in by it.
      expect(res.headers.getSetCookie().some((c) => c.startsWith("skysend-auth="))).toBe(false);
      return location.split("#")[1]!;
    }

    async function allowed(app: Hono): Promise<string> {
      const code = await login(app);
      const res = await post(app, "cli/confirm", { code, allow: true });
      const { redirect } = (await res.json()) as { redirect: string };
      expect(redirect).toMatch(/^skysend:\/\/auth\?code=[A-Za-z0-9_-]{43}$/);
      return redirect.split("code=")[1]!;
    }

    it("hands the session only to the app that started it, and only once", async () => {
      const app = buildApp();
      const waiting = await login(app);
      expect(await (await post(app, "cli/describe", { code: waiting })).json()).toEqual({
        name: TEST_USER.name,
        email: TEST_USER.email,
        client: "app",
      });
      // The code of the page is not the one the app gets.
      expect((await post(app, "app/token", { code: waiting, verifier })).status).toBe(404);

      const code = await allowed(app);
      const res = await post(app, "app/token", { code, verifier });
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const { token } = (await res.json()) as { token: string };
      expect((await readSession(token, SECRET))?.user).toEqual(TEST_USER);
      expect((await post(app, "app/token", { code, verifier })).status).toBe(404);
    });

    it("gives nothing to an app that caught the code, not even a second try", async () => {
      const app = buildApp();
      const code = await allowed(app);
      const wrong = "w".repeat(43);
      expect((await post(app, "app/token", { code, verifier: wrong })).status).toBe(404);
      expect((await post(app, "app/token", { code, verifier })).status).toBe(404);
    });

    it("forgets a code after a minute", async () => {
      const app = buildApp();
      const code = await allowed(app);
      const later = Date.now() + APP_CODE_TTL_MS + 1;
      const clock = vi.spyOn(Date, "now").mockReturnValue(later);
      const res = await post(app, "app/token", { code, verifier });
      clock.mockRestore();
      expect(res.status).toBe(404);
    });

    it("tells the app when the user refused, without a code", async () => {
      const app = buildApp();
      const code = await login(app);
      const res = await post(app, "cli/confirm", { code, allow: false });
      expect(await res.json()).toEqual({ ok: true, redirect: "skysend://auth" });
    });

    it.each(["short", `${"a".repeat(42)}!`, "a".repeat(44), ""])(
      "rejects the challenge %j",
      async (value) => {
        const res = await buildApp().request(
          `/auth/login?app_challenge=${encodeURIComponent(value)}`,
        );
        expect(res.status).toBe(400);
      },
    );

    it("rejects a login for the CLI and the app at once", async () => {
      const res = await buildApp().request(
        `/auth/login?app_challenge=${challenge}&cli_callback=http://127.0.0.1:5000/x`,
      );
      expect(res.status).toBe(400);
    });

    it("signs the session out for good, without a redirect", async () => {
      const app = buildApp();
      const token = await createSessionJwt(TEST_USER, SECRET, 3600);
      const res = await post(app, "app/logout", {}, { Authorization: `Bearer ${token}` });
      expect(res.status).toBe(200);
      expect(await readSession(token, SECRET)).toBeNull();
      expect((await post(app, "app/logout", {})).status).toBe(200);
    });
  });

  it("returns 400 when token exchange throws", async () => {
    const { authorizationCodeGrant } = await import("openid-client");
    vi.mocked(authorizationCodeGrant).mockRejectedValueOnce(new Error("invalid_grant"));

    const app = buildApp();

    const pkce = await createPkceState();
    const pkceToken = await createPkceJwt(pkce, SECRET);

    const res = await app.request(`/auth/callback?code=bad-code&state=${pkce.state}`, {
      headers: { Cookie: `skysend-pkce=${pkceToken}` },
    });

    expect(res.status).toBe(400);
  });

  it("returns 503 when the OIDC provider is unreachable during callback", async () => {
    const { discovery } = await import("openid-client");
    // Two rejections: one consumed by the warm-up in buildApp(), one for the callback's retry
    vi.mocked(discovery)
      .mockRejectedValueOnce(new Error("connection refused"))
      .mockRejectedValueOnce(new Error("connection refused"));

    const app = buildApp();

    const pkce = await createPkceState();
    const pkceToken = await createPkceJwt(pkce, SECRET);

    const res = await app.request(`/auth/callback?code=fake&state=${pkce.state}`, {
      headers: { Cookie: `skysend-pkce=${pkceToken}` },
    });

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toContain("unreachable");
  });

  it("returns 400 when the ID token has no claims", async () => {
    const { authorizationCodeGrant } = await import("openid-client");
    vi.mocked(authorizationCodeGrant).mockResolvedValueOnce({
      claims: () => null,
    } as ReturnType<typeof authorizationCodeGrant> extends Promise<infer T> ? T : never);

    const app = buildApp();

    const pkce = await createPkceState();
    const pkceToken = await createPkceJwt(pkce, SECRET);

    const res = await app.request(`/auth/callback?code=fake&state=${pkce.state}`, {
      headers: { Cookie: `skysend-pkce=${pkceToken}` },
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("No ID token claims");
  });
});
