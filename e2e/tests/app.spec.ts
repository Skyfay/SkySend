import {
  argon2Sync,
  createCipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { TestInfo } from "@playwright/test";
import { unzipSync } from "fflate";
import { cli } from "./support/cli.js";
import { startApp, stopApp, test } from "./support/device.js";
import { duringOutage, expect, scanServer, type Guard } from "./support/fixtures.js";
import {
  downloadFile,
  randomFile,
  randomPassword,
  randomText,
  readLink,
  shareFiles,
  shareNote,
  unlock,
  watchTiers,
  type SharedFile,
} from "./support/flows.js";
import { decryptStored, tamperFile, tamperRow } from "./support/stored.js";

// The mobile app on a real device or an emulator, with its own code, Hermes and the native crypto
// of react-native-quick-crypto. The other side is the web app in Chromium, or the CLI where only
// the bytes count. Every byte goes back to this computer before it is compared, so nothing relies
// on what the app says about itself. Runs with `pnpm test:e2e:app`, see support/device.ts.

const TARGET = "app";
const RECORD = 65_536;
const SEALED_RECORD = RECORD + 16;
const MIB = 1024 * 1024;

function watch(guard: Guard, files: SharedFile[]) {
  for (const file of files) {
    guard.text(file.name);
    guard.content(file.name, file.buffer);
  }
}

/** Shares a file with the CLI, whose link the app then opens. */
async function shareWithCli(server: string, file: SharedFile, testInfo: TestInfo) {
  const path = testInfo.outputPath(file.name);
  await writeFile(path, file.buffer);
  const args = ["upload", path, "--server", server, "--downloads", "100"];
  return String((await cli(args, testInfo.outputPath("home"))).url);
}

async function downloadWithCli(link: string, testInfo: TestInfo) {
  const output = testInfo.outputPath("downloads");
  await mkdir(output, { recursive: true });
  const { file } = await cli(["download", link, "--output", output], testInfo.outputPath("home"));
  return readFile(String(file));
}

test("the native crypto gives the same results as the one of Node", async ({ device }) => {
  const [key, iv, data, salt] = [32, 12, 100_000, 16].map((size) => randomBytes(size)) as [
    Buffer,
    Buffer,
    Buffer,
    Buffer,
  ];
  const password = `${randomPassword()} Grüße 🔑`;
  const found = await device.crypto({
    key: key.toString("base64"),
    iv: iv.toString("base64"),
    data: data.toString("base64"),
    salt: salt.toString("base64"),
    password,
  });

  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const sealed = Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  const argon2id = argon2Sync("argon2id", {
    message: password,
    nonce: salt,
    parallelism: 1,
    tagLength: 32,
    memory: 65_536,
    passes: 3,
  });
  const info = "skysend-file-encryption";
  expect(found).toEqual({
    sha256: createHash("sha256").update(data).digest("base64"),
    hmac: createHmac("sha256", key).update(data).digest("base64"),
    hkdf: Buffer.from(hkdfSync("sha256", key, salt, info, 32)).toString("base64"),
    aesGcm: sealed.toString("base64"),
    argon2id: argon2id.toString("base64"),
  });
});

test("what the app stores on the server opens with nothing but AES-256-GCM", async ({
  device,
  baseURL,
  guard,
}) => {
  const file = randomFile(3 * RECORD + 777);
  watch(guard, [file]);
  const link = await device.sendFiles(baseURL!, [file]);
  guard.secretOf(link);
  const { data, metadata } = await decryptStored(TARGET, link);
  expect(data.equals(file.buffer)).toBe(true);
  expect(metadata).toMatchObject({ name: file.name, size: file.buffer.length });
});

test.describe("files", () => {
  test("a file of several chunks goes from the app to the web app byte for byte", async ({
    page,
    request,
    device,
    baseURL,
    guard,
    expectedTier,
  }) => {
    const file = randomFile(32 * MIB + 4321);
    watch(guard, [file]);
    const link = await device.sendFiles(baseURL!, [file]);
    guard.secretOf(link);
    // The app's requests are in the recording, so the guard looks at what the app sent.
    const id = new URL(link).pathname.split("/").pop();
    const fourth = { name: "fourth chunk", bytes: Buffer.from(`/api/upload/${id}/chunk?index=3`) };
    expect((await scanServer(request, [fourth])).map((hit) => hit.name)).toContain("fourth chunk");

    const tiers = watchTiers(page);
    await page.goto(link);
    const received = await downloadFile(page);
    expect(received.name).toBe(file.name);
    expect(received.data.equals(file.buffer)).toBe(true);
    expect(tiers).toEqual([expectedTier]);
  });

  test("a file of several chunks goes from the web app to the app byte for byte", async ({
    page,
    device,
    guard,
  }) => {
    const file = randomFile(32 * MIB + 4321);
    watch(guard, [file]);
    const link = await shareFiles(page, [file]);
    guard.secretOf(link);
    const received = await device.receiveFiles(link);
    expect(received.map(({ name }) => name)).toEqual([file.name]);
    expect(received[0]!.data.equals(file.buffer)).toBe(true);
  });

  // The encryption works in records of 64 KiB, the app reads and writes in pieces of 1 MiB, and
  // an upload chunk ends with the record that fills 10 MiB, here at exactly 160 records.
  for (const size of [
    0,
    1,
    RECORD - 1,
    RECORD,
    RECORD + 1,
    MIB - 1,
    MIB,
    MIB + 1,
    10 * MIB - 1,
    10 * MIB,
    10 * MIB + 1,
  ]) {
    test(`a file of ${size} bytes arrives both ways`, async ({
      device,
      baseURL,
      guard,
    }, testInfo) => {
      const file = randomFile(size);
      watch(guard, [file]);

      const fromApp = await device.sendFiles(baseURL!, [file]);
      guard.secretOf(fromApp);
      expect((await downloadWithCli(fromApp, testInfo)).equals(file.buffer)).toBe(true);

      const toApp = await shareWithCli(baseURL!, file, testInfo);
      guard.secretOf(toApp);
      const received = await device.receiveFiles(toApp);
      expect(received.map(({ name }) => name)).toEqual([file.name]);
      expect(received[0]!.data.equals(file.buffer)).toBe(true);
    });
  }

  test("several files go both ways, also with names that clash or are not ASCII", async ({
    page,
    device,
    baseURL,
    guard,
  }) => {
    const files = [
      randomFile(200_000),
      randomFile(MIB + 5, "txt"),
      randomFile(1),
      { ...randomFile(70_000), name: `Grüße 你好 🌍 100% ${randomBytes(6).toString("hex")}.bin` },
    ];
    watch(guard, files);
    const twin = { ...files[0]!, buffer: randomBytes(50_000) };
    guard.content("twin", twin.buffer);
    const expected = new Map(files.map(({ name, buffer }) => [name, buffer]));
    expected.set(twin.name.replace(".bin", " (2).bin"), twin.buffer);

    const link = await device.sendFiles(baseURL!, [...files, twin]);
    guard.secretOf(link);
    await page.goto(link);
    const entries = unzipSync(new Uint8Array((await downloadFile(page)).data));
    expect(Object.keys(entries).sort()).toEqual([...expected.keys()].sort());
    for (const [name, buffer] of expected) {
      expect(Buffer.from(entries[name]!).equals(buffer), name).toBe(true);
    }

    const back = await shareFiles(page, files);
    guard.secretOf(back);
    const received = await device.receiveFiles(back);
    expect(received.map(({ name }) => name).sort()).toEqual(files.map(({ name }) => name).sort());
    for (const { name, data } of received)
      expect(data.equals(expected.get(name)!), name).toBe(true);
  });

  test("a password protects a file both ways", async ({ page, device, baseURL, guard }) => {
    const file = randomFile(300_000);
    const password = `${randomPassword()} Grüße 🔑`;
    watch(guard, [file]);
    guard.text(password);

    const link = await device.sendFiles(baseURL!, [file], { password });
    guard.secretOf(link);
    await page.goto(link);
    await unlock(page, `${password}-wrong`);
    await expect(page.getByText("Incorrect password")).toBeVisible();
    await unlock(page, password);
    expect((await downloadFile(page)).data.equals(file.buffer)).toBe(true);

    const back = await shareFiles(page, [file], { password });
    guard.secretOf(back);
    await expect(device.receiveFiles(back, `${password}-wrong`)).rejects.toThrow("wrongPassword");
    const received = await device.receiveFiles(back, password);
    expect(received[0]!.name).toBe(file.name);
    expect(received[0]!.data.equals(file.buffer)).toBe(true);
  });

  test("a file is gone once its downloads are used up or its sender deletes it", async ({
    device,
    baseURL,
    guard,
  }) => {
    const file = randomFile(50_000);
    watch(guard, [file]);
    const once = await device.sendFiles(baseURL!, [file], { limit: 1 });
    guard.secretOf(once);
    expect((await device.receiveFiles(once))[0]!.data.equals(file.buffer)).toBe(true);
    await expect(device.receiveFiles(once)).rejects.toThrow();

    const deleted = await device.sendFiles(baseURL!, [file]);
    guard.secretOf(deleted);
    await device.deleteLink(deleted);
    await expect(device.receiveFiles(deleted)).rejects.toThrow();
    const { status } = await fetch(deleted.replace("/file/", "/api/info/"));
    expect(status).toBe(404);
    expect((await device.storage()).links).not.toContain(deleted);
  });

  test("a link stays in the list until its own server says that it is gone", async ({
    device,
    baseURL,
    guard,
    request,
  }) => {
    const file = randomFile(1000);
    watch(guard, [file]);
    const link = await device.sendFiles(baseURL!, [file]);
    guard.secretOf(link);
    // What Traefik and Caddy say while the server behind them is down. The first one sounds as if
    // the server had deleted the link, and the owner token in the list exists nowhere else.
    for (const answer of [
      { status: 404, body: "404 page not found" },
      { status: 502, body: "" },
    ]) {
      await duringOutage(request, answer, async () => {
        const { complete, gone } = await device.refreshLinks();
        expect(complete, `answered with ${answer.status}`).toBe(false);
        expect(gone).not.toContain(link);
        await expect(device.deleteLink(link)).rejects.toThrow();
        expect((await device.storage()).links).toContain(link);
      });
    }

    // Now the server itself says so, after somebody else used up or deleted the file.
    const kept = await device.sendFiles(baseURL!, [file], { limit: 1 });
    guard.secretOf(kept);
    await device.receiveFiles(kept);
    const { complete, gone } = await device.refreshLinks();
    expect(complete).toBe(true);
    expect(gone).toContain(kept);
    expect(gone).not.toContain(link);
    await device.deleteLink(link);
    expect((await fetch(link.replace("/file/", "/api/info/"))).status).toBe(404);
  });

  test("a cancelled upload leaves no link behind", async ({ device, baseURL, guard }) => {
    // Larger than all chunks on the wire together, so the app still reads when the cancel comes.
    const file = randomFile(100 * MIB);
    watch(guard, [file]);
    const before = (await device.storage()).links;
    await expect(device.sendFiles(baseURL!, [file], { cancelAfter: 10 * MIB })).rejects.toThrow(
      "Cancelled",
    );
    expect((await device.storage()).links).toEqual(before);
  });

  test("an upload is cancelled after its last byte was read", async ({
    device,
    baseURL,
    guard,
  }) => {
    const file = randomFile(15 * MIB);
    watch(guard, [file]);
    await expect(device.sendFiles(baseURL!, [file], { cancelAfter: 10 * MIB })).rejects.toThrow(
      "Cancelled",
    );
  });
});

test.describe("a server that lies", () => {
  const flip = (at: number) => (stored: Buffer) => {
    const index = at < 0 ? stored.length + at : at;
    stored[index] = stored[index]! ^ 1;
    return stored;
  };
  const start = (record: number) => 12 + record * SEALED_RECORD;
  const cases: Array<[string, (stored: Buffer) => Buffer]> = [
    ["a changed bit in the first record", flip(start(0) + 100)],
    ["a changed bit in the last tag", flip(-1)],
    ["a changed nonce", flip(0)],
    ["the last record left out", (stored) => stored.subarray(0, start(3))],
    ["the end cut off within a record", (stored) => stored.subarray(0, -100)],
    ["bytes added at the end", (stored) => Buffer.concat([stored, randomBytes(100)])],
    ["a record sent twice", (s) => Buffer.concat([s, s.subarray(start(3))])],
    [
      // Every record still finds its own nonce, so only the nonce in the metadata tells.
      "two records swapped with a nonce that fits",
      (stored) => {
        const changed = flip(11)(Buffer.from(stored));
        stored.copy(changed, start(0), start(1), start(2));
        stored.copy(changed, start(1), start(0), start(1));
        stored.copy(changed, start(2), start(3), start(4));
        stored.copy(changed, start(3), start(2), start(3));
        return changed;
      },
    ],
  ];

  test("the app refuses every changed file and keeps nothing of it", async ({
    device,
    baseURL,
    guard,
  }, testInfo) => {
    const file = randomFile(4 * RECORD);
    watch(guard, [file]);
    const link = await shareWithCli(baseURL!, file, testInfo);
    guard.secretOf(link);
    for (const [name, change] of cases) {
      await test.step(name, async () => {
        const restore = await tamperFile(TARGET, link, change);
        await expect
          .soft(device.receiveFiles(link), name)
          .rejects.toThrow(/tampered|truncation|too short/);
        expect.soft((await device.storage()).received, name).toEqual([]);
        await restore();
      });
    }
    // The file was fine all along, so each refusal came from the change.
    expect((await device.receiveFiles(link))[0]!.data.equals(file.buffer)).toBe(true);
  });

  test("the app refuses the content of another file", async ({
    device,
    baseURL,
    guard,
  }, testInfo) => {
    const [mine, other] = [randomFile(100_000), randomFile(100_000)];
    watch(guard, [mine, other]);
    const link = await shareWithCli(baseURL!, mine, testInfo);
    const decoy = await shareWithCli(baseURL!, other, testInfo);
    guard.secretOf(link);
    guard.secretOf(decoy);
    let content: Buffer = Buffer.alloc(0);
    await tamperFile(TARGET, decoy, (stored) => (content = stored));
    await tamperFile(TARGET, link, () => content);
    await expect(device.receiveFiles(link)).rejects.toThrow("tampered");
  });

  test("the app refuses changed metadata and a changed note", async ({
    page,
    device,
    baseURL,
    guard,
  }, testInfo) => {
    const file = randomFile(1000);
    watch(guard, [file]);
    const link = await shareWithCli(baseURL!, file, testInfo);
    guard.secretOf(link);
    for (const column of ["encrypted_meta", "nonce"] as const) {
      const restore = tamperRow(TARGET, link, column, flip(3));
      await expect(device.receiveFiles(link), column).rejects.toThrow("tampered");
      restore();
    }
    expect((await device.receiveFiles(link))[0]!.name).toBe(file.name);

    const text = randomText("Changed on the way");
    guard.text(text);
    const note = await shareNote(page, [{ type: "Text", text }]);
    guard.secretOf(note);
    for (const column of ["encrypted_content", "nonce"] as const) {
      const restore = tamperRow(TARGET, note, column, flip(3));
      await expect(device.readNote(note), column).rejects.toThrow(/tampered|decrypt/i);
      restore();
    }
    expect(await device.readNote(note)).toMatchObject([{ type: "text", text }]);
  });

  test("a link with another key opens nothing", async ({ page, device, guard }) => {
    const file = randomFile(1000);
    const text = randomText("Not with this key");
    watch(guard, [file]);
    guard.text(text);
    const withOtherKey = (link: string) => {
      const secret = Buffer.from(new URL(link).hash.slice(1), "base64url");
      return `${link.split("#")[0]}#${flip(5)(secret).toString("base64url")}`;
    };
    const link = await shareFiles(page, [file]);
    guard.secretOf(link);
    guard.secretOf(withOtherKey(link));
    await expect(device.receiveFiles(withOtherKey(link))).rejects.toThrow("tampered");
    const note = await shareNote(page, [{ type: "Text", text }]);
    guard.secretOf(note);
    await expect(device.readNote(withOtherKey(note))).rejects.toThrow();
    expect(await device.readNote(note)).toMatchObject([{ type: "text", text }]);
  });
});

test.describe("notes", () => {
  test("a note of every block goes from the app to the web app", async ({
    page,
    device,
    baseURL,
    guard,
  }) => {
    const text = randomText("Grüße 🌍");
    const secret = randomPassword();
    const marker = randomText("deploy").replace(" ", "-");
    const key = randomText("ssh-ed25519");
    guard.text(text, secret, marker, key);
    const link = await device.sendNote(baseURL!, [
      { type: "text", format: "markdown", text: `**${text}**` },
      { type: "password", entries: [{ label: "", value: secret }] },
      { type: "code", title: "", language: "", code: `if (true) {\n    run("${marker}");\n}` },
      { type: "sshkey", publicKey: key, privateKey: "", passphrase: "" },
    ]);
    guard.secretOf(link);

    await page.goto(link);
    await page.getByRole("button", { name: "View note" }).click();
    await expect(page.locator("strong", { hasText: text })).toBeVisible();
    await expect(page.locator("body")).toContainText(marker);
    await expect(page.locator("body")).toContainText(key);
    await expect(page.getByText(secret)).toHaveCount(0);
    await page.getByRole("button", { name: "Reveal" }).first().click();
    await expect(page.getByText(secret)).toBeVisible();
  });

  test("a note of several blocks goes from the web app to the app", async ({
    page,
    device,
    guard,
  }) => {
    const text = randomText("Grüße 🌍");
    const value = randomPassword();
    const code = `const target = "${randomText("deploy")}";\n\tindented();\n`;
    guard.text(text, value, code);
    const link = await shareNote(page, [
      { type: "Text", text: `# ${text}`, markdown: true },
      { type: "Password", value },
      { type: "Code", code },
    ]);
    guard.secretOf(link);
    expect(await device.readNote(link)).toMatchObject([
      { type: "text", format: "markdown", text: `# ${text}` },
      { type: "password", entries: [{ value }] },
      { type: "code", code },
    ]);
  });

  test("a password protects a note both ways, and one to burn opens once", async ({
    page,
    device,
    baseURL,
    guard,
  }) => {
    const text = randomText("Door code");
    const password = randomPassword();
    guard.text(text, password);
    const link = await device.sendNote(baseURL!, [{ type: "text", format: "plain", text }], {
      password,
    });
    guard.secretOf(link);
    await page.goto(link);
    await unlock(page, `${password}-wrong`);
    await expect(page.getByText("Incorrect password")).toBeVisible();
    await unlock(page, password);
    await expect(page.getByText(text)).toBeVisible();

    const back = await shareNote(page, [{ type: "Text", text }], { password, views: "1" });
    guard.secretOf(back);
    await expect(device.readNote(back, `${password}-wrong`)).rejects.toThrow("wrongPassword");
    expect(await device.readNote(back, password)).toMatchObject([{ type: "text", text }]);
    await expect(device.readNote(back, password)).rejects.toThrow();
  });
});

test.describe("device pairing", () => {
  test("a link goes from the app to the web app with a yes, and not with a no", async ({
    page,
    device,
    baseURL,
    guard,
  }) => {
    const text = randomText("Paired");
    guard.text(text);
    const link = await device.sendNote(baseURL!, [{ type: "text", format: "plain", text }]);
    guard.secretOf(link);
    const enter = async (code: string) => {
      await page.goto("/pair");
      await page.getByLabel("Code from the other device").fill(code);
      await page.getByRole("button", { name: "Connect" }).click();
    };

    const refused = await device.pairSend(baseURL!, link, false);
    await enter(refused.code);
    await expect(page.getByText("Rejected.")).toBeVisible({ timeout: 60_000 });
    expect(await refused.ended).toBe("rejected");

    const allowed = await device.pairSend(baseURL!, link, true);
    await enter(allowed.code);
    expect(await readLink(page, "Share this link", 60_000)).toBe(link);
    expect(await allowed.ended).toBe("sent");
  });

  test("a link goes from the web app to the app", async ({ page, device, baseURL, guard }) => {
    const text = randomText("Paired");
    guard.text(text);
    const link = await shareNote(page, [{ type: "Text", text }]);
    guard.secretOf(link);
    await page.getByRole("button", { name: "Send to another device" }).click();
    const shown = page.locator("[data-pair-code]");
    await expect(shown).toBeVisible();
    const receiving = device.pairReceive(baseURL!, (await shown.getAttribute("data-pair-code"))!);
    await expect(page.locator("[data-pair-device]")).toHaveText(/on Android$/, { timeout: 60_000 });
    await page.getByRole("button", { name: "Send link" }).click();
    expect(await receiving).toBe(link);
  });
});

test("the list of links lies encrypted on the device and survives a restart", async ({
  device,
  baseURL,
  guard,
}) => {
  const file = randomFile(1000);
  watch(guard, [file]);
  const link = await device.sendFiles(baseURL!, [file]);
  guard.secretOf(link);
  const before = await device.storage();
  expect(before.links).toContain(link);
  const sealed = Buffer.from(before.sealed, "base64");
  expect(sealed.length).toBeGreaterThan(100);
  const secret = new URL(link).hash.slice(1);
  for (const needle of [secret, Buffer.from(secret, "base64url"), file.name, "localhost"]) {
    expect(sealed.includes(needle), "the list in the clear").toBe(false);
  }

  await stopApp();
  await startApp();
  expect((await device.storage()).links).toEqual(before.links);
});
