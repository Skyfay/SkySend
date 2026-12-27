import { beforeEach, describe, expect, it, vi } from "vitest";

/** The parts of the phone the list lies on, with the ways they can fail. */
const phone = vi.hoisted(() => ({
  disk: new Map<string, Uint8Array>(),
  keychain: new Map<string, string>(),
  locked: false,
  full: false,
}));

vi.mock("expo-file-system", () => {
  class File {
    constructor(
      _folder: unknown,
      public name: string,
    ) {}
    get exists() {
      return phone.disk.has(this.name);
    }
    async bytes() {
      return phone.disk.get(this.name)!;
    }
    async write(bytes: Uint8Array) {
      phone.disk.set(this.name, phone.full ? bytes.slice(0, 20) : bytes);
      if (phone.full) throw new Error("No space left on device");
    }
    async move(to: File, options?: { overwrite?: boolean }) {
      if (to.exists && !options?.overwrite) throw new Error("Destination already exists");
      phone.disk.set(to.name, phone.disk.get(this.name)!);
      phone.disk.delete(this.name);
    }
    delete() {
      phone.disk.delete(this.name);
    }
  }
  const document = { list: () => [...phone.disk.keys()].map((name) => new File(null, name)) };
  return { File, Paths: { document } };
});
vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (name: string) => {
    if (phone.locked) throw new Error("User interaction is not allowed.");
    return phone.keychain.get(name) ?? null;
  },
  setItemAsync: async (name: string, value: string) => {
    if (phone.locked) throw new Error("User interaction is not allowed.");
    phone.keychain.set(name, value);
  },
}));

const link = (id: string) => ({
  id,
  type: "file" as const,
  server: "https://send.example",
  url: `https://send.example/file/${id}#SECRET${id}`,
  ownerToken: `OWNER${id}`,
  names: [`${id}.pdf`],
  size: 1,
  limit: 1,
  hasPassword: false,
  expiresAt: Date.now() + 60_000,
});

/** The app as it is right after a start. */
async function start() {
  vi.resetModules();
  const app = await import("@/lib/links");
  return { ...app, ids: () => app.links.get().map(({ id }) => id) };
}
const lost = () => [...phone.disk.keys()].filter((name) => name.startsWith("links-lost-"));

describe("the list of links", () => {
  beforeEach(async () => {
    phone.disk.clear();
    phone.keychain.clear();
    phone.locked = false;
    phone.full = false;
    const app = await start();
    await app.addLink(link("a"));
    await app.addLink(link("b"));
  });

  it("is there after a start and tells nothing on disk", async () => {
    const app = await start();
    await app.loadLinks();
    expect(app.ids()).toEqual(["b", "a"]);
    expect([...phone.disk.keys()]).toEqual(["links.enc"]);
    const raw = Buffer.from(phone.disk.get("links.enc")!).toString("latin1");
    expect(raw).not.toMatch(/SECRET|OWNER|pdf|example/);
  });

  it("waits for a locked keychain and loses nothing meanwhile", async () => {
    const app = await start();
    const before = phone.disk.get("links.enc");
    phone.locked = true;
    await app.loadLinks();
    await app.addLink(link("c"));
    await app.removeLink("a");
    expect(app.ids()).toEqual(["c"]);
    expect(app.linksProblem.get()).toBe("waiting");
    expect(phone.disk.get("links.enc")).toBe(before);

    phone.locked = false;
    await app.loadLinks();
    expect(app.ids()).toEqual(["c", "b"]);
    expect(app.linksProblem.get()).toBeNull();
    const next = await start();
    await next.loadLinks();
    expect(next.ids()).toEqual(["c", "b"]);
  });

  it("keeps the old file when a write stops halfway", async () => {
    const app = await start();
    await app.loadLinks();
    phone.full = true;
    await app.addLink(link("c"));
    expect(app.ids()).toEqual(["c", "b", "a"]);
    expect(app.linksProblem.get()).toBe("waiting");
    phone.full = false;
    const next = await start();
    await next.loadLinks();
    expect(next.ids()).toEqual(["b", "a"]);
  });

  it("takes the new file when the app ended while it replaced the old one", async () => {
    phone.disk.set("links.new", phone.disk.get("links.enc")!);
    phone.disk.delete("links.enc");
    const app = await start();
    await app.addLink(link("c"));
    expect(app.ids()).toEqual(["c", "b", "a"]);
    expect(lost()).toEqual([]);
  });

  it.each([
    ["damaged", () => phone.disk.set("links.enc", phone.disk.get("links.enc")!.slice(0, 50))],
    ["without its key", () => phone.keychain.clear()],
  ])("sets a list aside that is %s, and says so until someone knows", async (_, harm) => {
    harm();
    const old = phone.disk.get("links.enc");
    const app = await start();
    await app.addLink(link("c"));
    expect(app.ids()).toEqual(["c"]);
    expect(lost().map((name) => phone.disk.get(name))).toEqual([old]);

    const next = await start();
    await next.loadLinks();
    expect(next.ids()).toEqual(["c"]);
    expect(next.linksProblem.get()).toBe("lost");
    next.dismissLost();
    expect(next.linksProblem.get()).toBeNull();
    expect(lost()).toEqual([]);
    expect(next.ids()).toEqual(["c"]);
  });
});
