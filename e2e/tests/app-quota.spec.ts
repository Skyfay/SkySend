import type { APIRequestContext } from "@playwright/test";
import { calculateEncryptedSize } from "@skysend/crypto";
import { installApp, stopApp, test } from "./support/device.js";
import { expect } from "./support/fixtures.js";
import { randomFile } from "./support/flows.js";
import { harmlessLog, offerFile, runFlow } from "./support/maestro.js";

// A server that takes only so much from one address. The computer and the emulator share theirs, so
// every test reads what is left first and counts from there, which also lets a retry pass.

const SIZE = 1_000_000;

const quotaOf = async (request: APIRequestContext) =>
  (await (await request.get("/api/quota")).json()) as {
    limit: number;
    used: number;
    remaining: number;
  };

/** The way the app writes sizes between 1 and 100 MB in English. */
const inMb = (bytes: number) =>
  `${(bytes / 1024 ** 2).toLocaleString("en", { maximumFractionDigits: 1 })} MB`;

test("an upload beyond the quota is refused and takes nothing from it", async ({
  device,
  baseURL,
  request,
  guard,
}) => {
  const before = await quotaOf(request);
  const fits = randomFile(SIZE);
  guard.text(fits.name);
  guard.content(fits.name, fits.buffer);
  const link = await device.sendFiles(baseURL!, [fits]);
  guard.secretOf(link);
  const after = await quotaOf(request);
  expect(before.remaining - after.remaining).toBe(calculateEncryptedSize(SIZE));

  // Smaller than what is left, but no longer once it is encrypted.
  const tooMuch = randomFile(after.remaining - 100);
  guard.text(tooMuch.name);
  const { links } = await device.storage();
  await expect(device.sendFiles(baseURL!, [tooMuch])).rejects.toThrow(/quota/i);
  expect((await device.storage()).links).toEqual(links);
  expect((await quotaOf(request)).remaining).toBe(after.remaining);
});

test("the start page shows what is left, and a file beyond it cannot be sent", async ({
  baseURL,
  request,
  guard,
}, testInfo) => {
  await installApp("app.apk", [Number(new URL(baseURL!).port)]);
  const { limit, used } = await quotaOf(request);
  const usedAfter = used + calculateEncryptedSize(SIZE);
  const fits = randomFile(SIZE);
  const tooMuch = randomFile(limit - usedAfter - 100);
  guard.text(fits.name, tooMuch.name);
  const offered = [await offerFile(fits, testInfo), await offerFile(tooMuch, testInfo)];
  try {
    const link = await runFlow("quota", testInfo, {
      SERVER: baseURL!,
      NAME: fits.name,
      TOO_MUCH: tooMuch.name,
      LIMIT: inMb(limit),
      USED: inMb(usedAfter),
      LEFT: inMb(limit - usedAfter),
    });
    guard.secretOf(link);
    expect((await quotaOf(request)).used).toBe(usedAfter);
    await harmlessLog(guard, [link]);
  } finally {
    for (const file of offered) await file.remove();
    await stopApp();
  }
});
