import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { createTestDb, fakeBase64urlToken } from "./helpers.js";
import { notes } from "../src/db/schema.js";
import type { Config } from "../src/lib/config.js";

vi.mock("../src/db/index.js", () => ({ getDb: vi.fn(), checkpointDatabase: vi.fn() }));
vi.mock("../src/lib/config.js", () => ({ getConfig: vi.fn() }));

import { getDb } from "../src/db/index.js";
import { getConfig } from "../src/lib/config.js";
import { createPasswordLockout } from "../src/lib/password-lockout.js";
import { createNoteQuota, NOTE_STORAGE_FULL_MESSAGE } from "../src/middleware/note-quota.js";
import { createNoteRoute } from "../src/routes/note.js";

const KB = 1024;

/** An app with the real note route. The client address comes from the trusted proxy header. */
function createApp(limits: Partial<Config>) {
  vi.mocked(getConfig).mockReturnValue({
    NOTE_MAX_SIZE: 100 * KB,
    NOTE_UPLOAD_QUOTA_BYTES: 0,
    NOTE_UPLOAD_QUOTA_WINDOW: 3600,
    NOTE_STORAGE_MAX_SIZE: 0,
    NOTE_EXPIRE_OPTIONS_SEC: [3600],
    NOTE_VIEW_OPTIONS: [0],
    TRUST_PROXY: true,
    ...limits,
  } as Config);
  const quota = createNoteQuota(getConfig());
  const app = new Hono();
  app.route("/note", createNoteRoute(createPasswordLockout(10, 60_000), quota));
  app.get("/quota", (c) => c.json(quota.getStatus(c)));
  const headers = (ip: string) => ({ "Content-Type": "application/json", "X-Forwarded-For": ip });
  // getClientIp trusts the header only on a connection from a private address.
  const env = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };
  return {
    quota,
    send: (size: number, ip = "203.0.113.1", extra: Record<string, unknown> = {}) =>
      app.request(
        "/note",
        {
          method: "POST",
          headers: headers(ip),
          body: JSON.stringify({
            encryptedContent: Buffer.alloc(size).toString("base64"),
            nonce: Buffer.alloc(12).toString("base64"),
            salt: fakeBase64urlToken(),
            ownerToken: fakeBase64urlToken(),
            authToken: fakeBase64urlToken(),
            contentType: "blocks",
            maxViews: 0,
            expireSec: 3600,
            ...extra,
          }),
        },
        env,
      ),
    status: async (ip = "203.0.113.1") =>
      (await app.request("/quota", { headers: headers(ip) }, env)).json(),
  };
}

describe("limits of notes", () => {
  let dbCtx: ReturnType<typeof createTestDb>;
  const count = () => dbCtx.db.select({ id: notes.id }).from(notes).all().length;

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-26T12:00:00Z") });
    dbCtx = createTestDb();
    vi.mocked(getDb).mockReturnValue(dbCtx.db);
  });

  afterEach(() => {
    dbCtx.cleanup();
    vi.useRealTimers();
  });

  it("takes any number of notes while both limits are off", async () => {
    const app = createApp({});
    for (let i = 0; i < 3; i++) expect((await app.send(50 * KB)).status).toBe(201);
    expect(app.quota.storageLow()).toBe(false);
    expect(await app.status()).toMatchObject({ enabled: false });
  });

  it("caps what one sender stores and leaves others alone", async () => {
    const app = createApp({ NOTE_UPLOAD_QUOTA_BYTES: 10 * KB });
    expect((await app.send(8 * KB)).status).toBe(201);
    expect(await app.status()).toMatchObject({ used: 8 * KB, remaining: 2 * KB, limit: 10 * KB });

    const tooLarge = await app.send(3 * KB);
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toEqual({ error: "Note size exceeds remaining quota." });
    // A refused note counts nothing.
    expect((await app.send(2 * KB)).status).toBe(201);
    expect((await app.send(1)).status).toBe(429);
    expect((await app.send(8 * KB, "203.0.113.2")).status).toBe(201);
    expect(count()).toBe(3);
  });

  it("counts a tiny note as 1 KB", async () => {
    const app = createApp({ NOTE_UPLOAD_QUOTA_BYTES: 2 * KB });
    expect((await app.send(1)).status).toBe(201);
    expect((await app.send(1)).status).toBe(201);
    expect((await app.send(1)).status).toBe(429);
  });

  it("starts the quota afresh once the window is over", async () => {
    const app = createApp({ NOTE_UPLOAD_QUOTA_BYTES: 2 * KB });
    expect((await app.send(2 * KB)).status).toBe(201);
    vi.advanceTimersByTime(3599_000);
    expect((await app.send(1)).status).toBe(429);
    vi.advanceTimersByTime(2_000);
    expect(await app.status()).toMatchObject({ used: 0 });
    expect((await app.send(2 * KB)).status).toBe(201);
  });

  it("caps all notes together, whoever sends them", async () => {
    // Two notes of 9 KB with 1 KB each for the row fill it to the byte.
    const app = createApp({ NOTE_STORAGE_MAX_SIZE: 20 * KB, NOTE_MAX_SIZE: 5 * KB + 9 * KB });
    expect(app.quota.storageLow()).toBe(false);
    expect((await app.send(9 * KB)).status).toBe(201);
    expect(app.quota.storageLow()).toBe(true);
    expect((await app.send(9 * KB, "203.0.113.2")).status).toBe(201);

    const refused = await app.send(1, "203.0.113.3");
    expect(refused.status).toBe(507);
    expect(await refused.json()).toEqual({ error: NOTE_STORAGE_FULL_MESSAGE });
    expect(count()).toBe(2);

    dbCtx.db.delete(notes).run();
    vi.advanceTimersByTime(2_000);
    expect((await app.send(9 * KB)).status).toBe(201);
  });

  it("counts the notes that were there before the start", async () => {
    expect((await createApp({}).send(9 * KB)).status).toBe(201);
    const app = createApp({ NOTE_STORAGE_MAX_SIZE: 15 * KB });
    expect((await app.send(9 * KB)).status).toBe(507);
  });

  it("says nothing about the storage to a sender over the quota", async () => {
    const app = createApp({ NOTE_STORAGE_MAX_SIZE: 5 * KB, NOTE_UPLOAD_QUOTA_BYTES: 4 * KB });
    expect((await app.send(4 * KB)).status).toBe(201);
    expect((await app.send(KB)).status).toBe(429);
  });

  it("refuses a password algorithm that is no short label", async () => {
    const app = createApp({});
    const password = { hasPassword: true, passwordSalt: Buffer.alloc(16).toString("base64url") };
    const send = (passwordAlgo: string) => app.send(KB, undefined, { ...password, passwordAlgo });
    expect((await send("argon2id-v2")).status).toBe(201);
    expect((await send("x".repeat(33))).status).toBe(400);
  });
});
