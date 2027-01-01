import { writeFile } from "node:fs/promises";
import { expect, test } from "./support/fixtures.js";
import { cliError } from "./support/cli.js";
import { confirm, randomFile, rowMenu } from "./support/flows.js";
import { createRequest, inboxRow, openInbox, sendToRequest } from "./support/requests.js";

test("a closed request takes no more uploads", async ({ page, openRecipient, guard }) => {
  const { uploadLink, inboxLink } = await createRequest(page);
  await guard.requestLinks(uploadLink, inboxLink);

  await openInbox(page, inboxLink);
  await page.getByRole("button", { name: "Close request" }).click();
  await confirm(page, "Close request");
  await expect(page.getByText("Request closed")).toBeVisible();

  const sender = await openRecipient();
  await sender.goto(uploadLink);
  await expect(sender.getByText("This request is closed")).toBeVisible();
  await expect(sender.getByRole("button", { name: "Encrypt and send" })).toHaveCount(0);
});

test("a full request takes no more uploads", async ({ page, openRecipient, guard }) => {
  const file = randomFile(20_000);
  guard.text(file.name);
  guard.content(file.name, file.buffer);
  const { uploadLink, inboxLink } = await createRequest(page, { uploads: 1 });
  await guard.requestLinks(uploadLink, inboxLink);

  await sendToRequest(await openRecipient(), uploadLink, { files: [file] });
  const late = await openRecipient();
  await late.goto(uploadLink);
  await expect(late.getByText("This request is full")).toBeVisible();
});

test("a new link carries the hash of its public key, and a key the server swapped gets no upload", async ({
  page,
  openRecipient,
  guard,
}) => {
  const mine = await createRequest(page);
  const other = await createRequest(page);
  for (const { uploadLink, inboxLink } of [mine, other]) {
    await guard.requestLinks(uploadLink, inboxLink);
    // The suite byte, the hash and the link secret, and nothing of the old suite.
    const fragment = Buffer.from(new URL(uploadLink).hash.slice(1), "base64url");
    expect([fragment[0], fragment.length]).toEqual([0x02, 65]);
  }

  const sender = await openRecipient();
  let sealedKey: unknown;
  await sender.route(/\/api\/request\/[0-9a-f-]+$/, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { sealedKey: unknown };
    sealedKey ??= body.sealedKey;
    await route.fulfill({ response, json: { ...body, sealedKey } });
  });
  // The first link keeps its own key. The second one gets the key of the first.
  await sender.goto(other.uploadLink);
  await expect(sender.getByRole("button", { name: "Encrypt and send" })).toBeVisible();
  await sender.goto(mine.uploadLink);
  await expect(sender.getByText("This request cannot be read")).toBeVisible();
  await expect(sender.locator('input[type="file"]')).toHaveCount(0);
});

test("a link of a later version asks for an update, in the browser and in the CLI", async ({
  page,
  openRecipient,
  guard,
  browserName,
}, testInfo) => {
  const { uploadLink, inboxLink } = await createRequest(page);
  await guard.requestLinks(uploadLink, inboxLink);
  const link = new URL(uploadLink);
  const bytes = Buffer.from(link.hash.slice(1), "base64url");
  bytes[0] = 0x03;
  link.hash = bytes.toString("base64url");

  const sender = await openRecipient();
  await sender.goto(link.href);
  await expect(sender.getByText("This link needs a newer version")).toBeVisible();
  if (browserName !== "chromium") return;
  const path = testInfo.outputPath("a.txt");
  await writeFile(path, "a");
  expect(
    (await cliError(["upload", "--to", link.href, path], testInfo.outputPath("home"))).error,
  ).toBe("This request needs a newer version of the CLI. Run skysend update and try again.");
});

test("an inbox deletes one file, then the whole request", async ({
  page,
  openRecipient,
  guard,
}) => {
  const kept = randomFile(20_000);
  const dropped = randomFile(20_000);
  for (const file of [kept, dropped]) {
    guard.text(file.name);
    guard.content(file.name, file.buffer);
  }
  const { uploadLink, inboxLink } = await createRequest(page);
  await guard.requestLinks(uploadLink, inboxLink);
  // Two senders, so the inbox holds two uploads of their own.
  await sendToRequest(await openRecipient(), uploadLink, { files: [kept] });
  await sendToRequest(await openRecipient(), uploadLink, { files: [dropped] });

  await openInbox(page, inboxLink);
  await rowMenu(inboxRow(page, dropped.name), "Delete");
  await confirm(page, "Delete");
  await expect(page.getByText("File deleted")).toBeVisible();
  await expect(inboxRow(page, dropped.name)).toHaveCount(0);
  await expect(inboxRow(page, kept.name)).toBeVisible();

  await page.getByRole("button", { name: "Delete request" }).click();
  await confirm(page, "Delete");
  await expect(page.getByRole("heading", { name: "Request deleted" })).toBeVisible();
  const late = await openRecipient();
  await late.goto(uploadLink);
  await expect(late.getByText("This request does not exist")).toBeVisible();
});
