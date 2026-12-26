import { afterEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { createAdaptorServer } from "@hono/node-server";
import { closeStalledResponses } from "../src/lib/stalled-responses.js";

const STALL_MS = 200;
/** More than the buffers of a loopback connection take, so the rest waits in the server. */
const LARGE = Buffer.alloc(32 * 1024 * 1024);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("closeStalledResponses", () => {
  let server: Server | undefined;
  let client: Socket | undefined;

  afterEach(() => {
    client?.destroy();
    server?.closeAllConnections();
    server?.close();
  });

  /** Requests `path` and stops reading. `closed` turns true once the server hung up. */
  async function request(path: string) {
    const state = { closed: false, received: 0 };
    // The same adapter as in src/index.ts, since it decides how an answer reaches the socket.
    const created = createAdaptorServer({ fetch: () => new Response(LARGE) }) as Server;
    server = created;
    created.timeout = 0;
    created.requestTimeout = 0;
    created.keepAliveTimeout = 5_000;
    closeStalledResponses(created, STALL_MS);
    created.on("connection", (socket) => socket.on("close", () => (state.closed = true)));
    await new Promise<void>((resolve) => created.listen(0, "127.0.0.1", resolve));
    const socket = connect((created.address() as AddressInfo).port, "127.0.0.1");
    client = socket;
    socket.on("error", () => {});
    socket.pause();
    socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\n\r\n`);
    return { state, socket };
  }

  it("hangs up on a client that does not read its answer", async () => {
    const { state } = await request("/api/inbox/abc");
    await wait(STALL_MS * 5);
    expect(state.closed).toBe(true);
  });

  it("leaves a paused download alone", async () => {
    const { state } = await request("/api/inbox/abc/file/def");
    await wait(STALL_MS * 5);
    expect(state.closed).toBe(false);
  });

  it("lets a slow client finish, and keeps the connection for the next request", async () => {
    const { state, socket } = await request("/api/inbox/abc");
    socket.on("data", (data) => {
      state.received += data.byteLength;
      socket.pause();
      setTimeout(() => socket.resume(), 2);
    });
    socket.resume();
    const start = Date.now();
    while (state.received < LARGE.byteLength && Date.now() - start < 15_000) await wait(20);
    expect(state.received).toBeGreaterThan(LARGE.byteLength);
    expect(Date.now() - start).toBeGreaterThan(STALL_MS);
    await wait(STALL_MS * 3);
    expect(state.closed).toBe(false);
  }, 20_000);
});
