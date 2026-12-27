import { expect, test } from "./support/fixtures.js";
import { downloadFile, randomFile, shareLink, watchTiers } from "./support/flows.js";

test("a screenshot pasted with the keyboard joins the list and arrives", async ({
  page,
  context,
  browserName,
  openRecipient,
  guard,
  expectedTier,
}) => {
  // Only Chromium lets a test put an image on the clipboard. The unit tests cover the rest.
  test.skip(browserName !== "chromium", "needs the clipboard-write permission");
  await context.grantPermissions(["clipboard-write"]);

  const file = randomFile(1_000, "txt");
  guard.text(file.name);
  await page.goto("/");
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(file);
  await expect(page.getByText(file.name)).toBeVisible();

  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    canvas.getContext("2d")!.fillRect(8, 8, 32, 32);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  });
  await page.keyboard.press("ControlOrMeta+V");

  const pasted = page.getByText(/^clipboard-\d{4}-\d{2}-\d{2}-\d{6}\.png$/);
  await expect(pasted).toBeVisible();
  await expect(page.getByText(file.name)).toBeVisible();
  const name = (await pasted.textContent())!;
  guard.text(name);

  // Share the screenshot alone, so what arrives is the image itself.
  await page.getByRole("button", { name: `Remove ${file.name}` }).click();
  await page.getByRole("button", { name: "Encrypt and upload" }).click();
  const link = await shareLink(page);
  guard.secretOf(link);

  const recipient = await openRecipient();
  const tiers = watchTiers(recipient);
  await recipient.goto(link);
  const received = await downloadFile(recipient);
  expect(received.name).toBe(name);
  expect(received.data.subarray(1, 4).toString()).toBe("PNG");
  expect(tiers).toEqual([expectedTier]);
});
