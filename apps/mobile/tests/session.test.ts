import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({
  keychain: new Map<string, string>(),
  broken: false,
  /** What the window for the login does with the address it opens. */
  browser: (_url: string): { type: string; url?: string } => ({ type: "cancel" }),
}));

vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (name: string) => {
    if (phone.broken) throw new Error("Could not decrypt the value");
    if (!/^[\w.-]+$/.test(name)) throw new Error("Invalid key");
    return phone.keychain.get(name) ?? null;
  },
  setItemAsync: async (name: string, value: string) => void phone.keychain.set(name, value),
  deleteItemAsync: async (name: string) => void phone.keychain.delete(name),
}));
vi.mock("expo-web-browser", () => ({
  openAuthSessionAsync: async (url: string) => phone.browser(url),
}));

const SERVER = "https://send.example:8443";
const CODE = "c".repeat(43);

const tokenOf = (exp: number) => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = { sub: "1", name: "Zoë", email: "zoe@example.com", exp };
  return `${part({ alg: "HS256" })}.${part(claims)}.sig`;
};
const later = () => Math.floor(Date.now() / 1000) + 3600;

/** The server as the app sees it: it gives the session only for the right verifier. */
function serve(token: string) {
  const calls: Array<{ path: string; headers: Headers }> = [];
  let challenge = "";
  phone.browser = (url) => {
    const asked = new URL(url);
    expect(asked.origin + asked.pathname).toBe(`${SERVER}/auth/login`);
    challenge = asked.searchParams.get("app_challenge")!;
    return { type: "success", url: `skysend://auth?code=${CODE}` };
  };
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const path = new URL(input).pathname;
    calls.push({ path, headers: new Headers(init.headers) });
    if (path !== "/auth/app/token") return Response.json({ ok: true });
    const { code, verifier } = JSON.parse(init.body as string) as Record<string, string>;
    const right = createHash("sha256").update(verifier!).digest("base64url") === challenge;
    return code === CODE && right
      ? Response.json({ token })
      : Response.json({ error: "Login request expired or already used" }, { status: 404 });
  });
  return calls;
}

/** The app as it is right after a start. */
async function start() {
  vi.resetModules();
  return import("@/lib/session");
}

describe("the sign-in", () => {
  beforeEach(() => {
    phone.keychain.clear();
    phone.broken = false;
  });

  it("keeps a session across starts, for its server only", async () => {
    const token = tokenOf(later());
    serve(token);
    const app = await start();
    expect(await app.signIn(SERVER)).toBe(true);
    expect(app.signingIn.get()).toBe(false);

    const next = await start();
    expect(await next.tokenFor(SERVER)).toBe(token);
    expect(next.sessions.get()[SERVER]).toMatchObject({ name: "Zoë", email: "zoe@example.com" });
    expect(await next.tokenFor("https://other.example")).toBeUndefined();
  });

  it.each([
    ["closed", { type: "cancel" }],
    ["refused", { type: "success", url: "skysend://auth" }],
    ["answered with something else", { type: "success", url: "skysend://auth?code=short" }],
  ])("asks the server for nothing when the login was %s", async (_, result) => {
    const calls = serve(tokenOf(later()));
    phone.browser = () => result;
    const app = await start();
    expect(await app.signIn(SERVER)).toBe(false);
    expect(calls).toEqual([]);
    expect(phone.keychain.size).toBe(0);
  });

  it("fails without a session when the code belongs to another login", async () => {
    serve(tokenOf(later()));
    phone.browser = () => ({ type: "success", url: `skysend://auth?code=${CODE}` });
    const app = await start();
    await expect(app.signIn(SERVER)).rejects.toThrow();
    expect(app.signingIn.get()).toBe(false);
    expect(await app.tokenFor(SERVER)).toBeUndefined();
  });

  it("does not use a session that is over or unreadable", async () => {
    serve(tokenOf(Math.floor(Date.now() / 1000) + 10));
    const app = await start();
    await app.signIn(SERVER);
    expect(await app.tokenFor(SERVER)).toBeUndefined();
    for (const token of ["", "a.b.c", "nothing"]) expect(app.sessionFrom(token)).toBeNull();
  });

  it("asks to sign in again when the keychain cannot give the session out", async () => {
    serve(tokenOf(later()));
    await (await start()).signIn(SERVER);
    phone.broken = true;
    const app = await start();
    expect(await app.loadSession(SERVER)).toBeNull();
    expect(app.sessions.get()[SERVER]).toBeNull();
  });

  it("signs out here and on the server, and here even when the server is away", async () => {
    const token = tokenOf(later());
    const calls = serve(token);
    const app = await start();
    await app.signIn(SERVER);
    await app.signOut(SERVER);
    expect(calls.at(-1)?.path).toBe("/auth/app/logout");
    expect(calls.at(-1)?.headers.get("authorization")).toBe(`Bearer ${token}`);
    expect(phone.keychain.size).toBe(0);

    await app.signIn(SERVER);
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    await app.signOut(SERVER);
    expect(await app.tokenFor(SERVER)).toBeUndefined();
  });
});
