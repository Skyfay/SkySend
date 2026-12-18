import type { Page } from "@playwright/test";
import { parsePairCode } from "@skysend/crypto";
import { expect, test } from "./support/fixtures.js";
import {
  randomFile,
  randomPassword,
  randomText,
  readLink,
  rowMenu,
  shareFiles,
  shareNote,
  unlock,
} from "./support/flows.js";

// Device pairing (issue #132): the sender's page shows a code, a second browser types it in on
// /pair and gets the share link once the sender says yes. The two browsers only ever talk to the
// instance, the recording proxy sees every message, and the guard checks the link's key never
// passed it in the clear.
//
// The relay limits new channels and joins per address, and every test comes from one, so each
// browser of a test gets an address of its own through X-Forwarded-For. The direct target trusts
// it (TRUST_PROXY), since the recording proxy that forwards it runs on loopback.

let addresses = 0;
async function ownAddress(page: Page) {
  addresses += 1;
  const worker = test.info().workerIndex % 200;
  await page.setExtraHTTPHeaders({
    "X-Forwarded-For": `10.${worker + 1}.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`,
  });
}

/** What the browser of each engine claims to be under Playwright's desktop devices. */
const CLAIMS = {
  chromium: "Chrome on Windows",
  firefox: "Firefox on Windows",
  webkit: "Safari on macOS",
} as const;

/** The code the sender's page shows right now. */
async function shownCode(page: Page, previous?: string) {
  const code = page.locator("[data-pair-code]");
  await expect(code).toBeVisible({ timeout: 15_000 });
  if (previous) await expect(code).not.toHaveAttribute("data-pair-code", previous);
  return (await code.getAttribute("data-pair-code")) ?? "";
}

/** The same channel with other digits and a check digit that fits, so only the relay can tell. */
function wrongCode(code: string) {
  const parsed = parsePairCode(code);
  if (!parsed.ok) throw new Error(`not a code: ${code}`);
  for (let k = 0; k < 10; k++) {
    const candidate = `${parsed.channel}-${String((Number(parsed.secret.slice(0, 4)) + 1) % 10000).padStart(4, "0")}-${parsed.secret.slice(4)}${k}`;
    if (parsePairCode(candidate).ok) return candidate;
  }
  throw new Error("no wrong code");
}

async function startSending(page: Page) {
  await page.getByRole("button", { name: "Send to another device" }).click();
  return shownCode(page);
}

async function openPairPage(recipient: Page) {
  await ownAddress(recipient);
  await recipient.goto("/pair");
  await expect(recipient.getByRole("heading", { name: "Enter code" })).toBeVisible();
}

async function enterCode(recipient: Page, code: string) {
  await recipient.getByLabel("Code from the other device").fill(code);
  await recipient.getByRole("button", { name: "Connect" }).click();
}

test("a note goes to another browser with the code and a yes", async ({
  page,
  browserName,
  openRecipient,
  guard,
}) => {
  await ownAddress(page);
  const text = randomText("Paired note");
  guard.text(text);
  const link = await shareNote(page, [{ type: "Text", text }]);
  guard.secretOf(link);
  const code = await startSending(page);
  expect(code).toMatch(/^\d+-\d{4}-\d{4}$/);
  await expect(page.getByText("Keep this page open")).toBeVisible();

  const recipient = await openRecipient();
  await openPairPage(recipient);
  // Spaces instead of dashes work too.
  await enterCode(recipient, code.replaceAll("-", " "));

  await expect(page.getByText("A device wants to receive the link")).toBeVisible();
  await expect(page.locator("[data-pair-device]")).toHaveText(CLAIMS[browserName]);
  await expect(recipient.getByText("Please confirm on the other device")).toBeVisible();
  await page.getByRole("button", { name: "Send link" }).click();

  await expect(page.getByText("Link sent")).toBeVisible();
  await expect(recipient.getByRole("heading", { name: "Link received" })).toBeVisible();
  expect(await readLink(recipient, "Share this link")).toBe(link);

  // The link is shown, not opened, until the person asks for it.
  await expect(recipient).toHaveURL(/\/pair$/);
  await recipient.getByRole("link", { name: "Open" }).click();
  await recipient.getByRole("button", { name: "View note" }).click();
  await expect(recipient.getByText(text)).toBeVisible();

  // The code is spent.
  const late = await openRecipient();
  await openPairPage(late);
  await enterCode(late, code);
  await expect(late.getByText("No active code.")).toBeVisible();
});

test("a wrong code turns the code over and the new one still works", async ({
  page,
  openRecipient,
  guard,
}) => {
  await ownAddress(page);
  const text = randomText("Second try");
  guard.text(text);
  const link = await shareNote(page, [{ type: "Text", text }]);
  guard.secretOf(link);
  const first = await startSending(page);

  const recipient = await openRecipient();
  await openPairPage(recipient);
  await enterCode(recipient, wrongCode(first));
  await expect(recipient.getByText("Wrong code.")).toBeVisible();

  await expect(page.getByText("Failed attempt 1 of 10.")).toBeVisible();
  const second = await shownCode(page, first);
  expect(second.split("-")[0]).toBe(first.split("-")[0]);

  // The old code is dead even with the right digits.
  await enterCode(recipient, first);
  await expect(recipient.getByText("Wrong code.")).toBeVisible();
  await expect(page.getByText("Failed attempt 2 of 10.")).toBeVisible();
  const third = await shownCode(page, second);

  await enterCode(recipient, third);
  await page.getByRole("button", { name: "Send link" }).click();
  expect(await readLink(recipient, "Share this link")).toBe(link);
});

test("a typo is caught on the device and costs no attempt", async ({
  page,
  openRecipient,
  guard,
}) => {
  await ownAddress(page);
  const link = await shareNote(page, [{ type: "Text", text: randomText("Typo") }]);
  guard.secretOf(link);
  const code = await startSending(page);

  const recipient = await openRecipient();
  await openPairPage(recipient);
  const sent: string[] = [];
  recipient.on("request", (request) => {
    if (request.url().includes("/api/pair")) sent.push(request.url());
  });
  const last = Number(code.at(-1));
  await enterCode(recipient, `${code.slice(0, -1)}${(last + 1) % 10}`);
  await expect(recipient.getByText("Typo?")).toBeVisible();
  expect(sent).toEqual([]);
  await expect(page.getByText(/Failed attempt/)).toHaveCount(0);
});

test("the sender can say no", async ({ page, openRecipient, guard }) => {
  await ownAddress(page);
  const link = await shareNote(page, [{ type: "Text", text: randomText("Refused") }]);
  guard.secretOf(link);
  const code = await startSending(page);

  const recipient = await openRecipient();
  await openPairPage(recipient);
  await enterCode(recipient, code);
  await page.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByRole("heading", { name: "Rejected" })).toBeVisible();
  await expect(recipient.getByText("Rejected.")).toBeVisible();
  await expect(recipient.getByText("Link received")).toHaveCount(0);
});

test("a cancelled pairing frees the code", async ({ page, browserName, openRecipient, guard }) => {
  test.skip(browserName !== "chromium", "Relay logic, the same in every browser");
  await ownAddress(page);
  const link = await shareNote(page, [{ type: "Text", text: randomText("Cancelled") }]);
  guard.secretOf(link);
  const code = await startSending(page);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("[data-pair-code]")).toHaveCount(0);

  const recipient = await openRecipient();
  await openPairPage(recipient);
  await enterCode(recipient, code);
  await expect(recipient.getByText("No active code.")).toBeVisible();
});

test("a sender in a frozen tab still answers when it comes back", async ({
  page,
  browserName,
  openRecipient,
  guard,
}) => {
  test.skip(browserName !== "chromium", "Only Chromium can stop a page's scripts from outside");
  await ownAddress(page);
  const text = randomText("Background tab");
  guard.text(text);
  const link = await shareNote(page, [{ type: "Text", text }]);
  guard.secretOf(link);
  const code = await startSending(page);

  // Like a background tab the browser froze: no script of the page runs, so the answer to its
  // long poll waits unread, and the server keeps the first message of the other device.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Debugger.enable");
  const paused = new Promise((resolve) => cdp.once("Debugger.paused", resolve));
  await cdp.send("Debugger.pause");
  // The countdown ticks every second, so a script runs into the pause soon.
  await paused;
  const recipient = await openRecipient();
  await openPairPage(recipient);
  await enterCode(recipient, code);
  await expect(recipient.getByText("Setting up a secure connection")).toBeVisible();
  await recipient.waitForTimeout(5_000);
  await expect(recipient.getByText("Setting up a secure connection")).toBeVisible();

  await cdp.send("Debugger.resume");
  await cdp.send("Debugger.disable");
  await expect(page.getByText("A device wants to receive the link")).toBeVisible();
  await page.getByRole("button", { name: "Send link" }).click();
  expect(await readLink(recipient, "Share this link")).toBe(link);
});

test("a file with a password goes from My Links without its password", async ({
  page,
  browserName,
  openRecipient,
  guard,
}) => {
  test.skip(browserName !== "chromium", "The dialog of My Links, the same in every browser");
  await ownAddress(page);
  const file = randomFile(20_000);
  const password = randomPassword();
  guard.text(file.name, password);
  guard.content(file.name, file.buffer);
  const link = await shareFiles(page, [file], { password });
  guard.secretOf(link);

  await page.goto("/uploads");
  const row = page.getByRole("listitem").filter({ hasText: file.name });
  await rowMenu(row, "Send to another device");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("The password of this share is not sent along.")).toBeVisible();
  const code = await shownCode(page);

  const recipient = await openRecipient();
  await openPairPage(recipient);
  await enterCode(recipient, code);
  await dialog.getByRole("button", { name: "Send link" }).click();
  expect(await readLink(recipient, "Share this link")).toBe(link);
  await recipient.getByRole("link", { name: "Open" }).click();
  await unlock(recipient, password);
  await expect(recipient.getByText(file.name)).toBeVisible();
});
