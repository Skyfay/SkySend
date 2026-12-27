import { installApp, stopApp } from "./support/device.js";
import { duringOutage, expect, test } from "./support/fixtures.js";
import { randomFile, randomText } from "./support/flows.js";
import { harmlessLog, offerFile, receivedFiles, runFlow } from "./support/maestro.js";
import { decryptStored } from "./support/stored.js";

// The app the way a person uses it, tapped by Maestro through the flows in e2e/flows. What the
// bytes and the keys do is the matter of app.spec.ts, this is about the way there. Runs the build
// people get, without the entry of the tests.

const TARGET = "app";

test.beforeAll(async ({ baseURL }) => {
  await installApp("app.apk", [Number(new URL(baseURL!).port)]);
});
test.afterAll(stopApp);

test("the first start leads through the introduction to a server", async ({
  baseURL,
}, testInfo) => {
  await runFlow("first-open", testInfo, { SERVER: baseURL! });
});

test("a file is sent, downloaded again and deleted", async ({ baseURL, guard }, testInfo) => {
  const file = randomFile(1_500_000);
  guard.text(file.name);
  guard.content(file.name, file.buffer);
  const onDevice = await offerFile(file, testInfo);

  try {
    const link = await runFlow("send-file", testInfo, { SERVER: baseURL!, NAME: file.name });
    guard.secretOf(link);
    const stored = await decryptStored(TARGET, link);
    expect(stored.data.equals(file.buffer)).toBe(true);
    expect(stored.metadata).toMatchObject({ name: file.name });

    await runFlow("receive-file", testInfo, { NAME: file.name });
    const received = await receivedFiles();
    expect(received.map(({ name }) => name)).toEqual([file.name]);
    expect(received[0]!.data.equals(file.buffer)).toBe(true);

    await runFlow("delete-link", testInfo, { NAME: file.name });
    const { status } = await fetch(link.replace("/file/", "/api/info/"));
    expect(status).toBe(404);

    const events = await harmlessLog(guard, [link]);
    const done = { event: "transfer-end", result: "done" };
    expect(events).toContainEqual(expect.objectContaining({ ...done, kind: "send" }));
    expect(events).toContainEqual(expect.objectContaining({ ...done, kind: "receive" }));
    expect(events).toContainEqual({ event: "action", action: "delete-link", result: "done" });
  } finally {
    await onDevice.remove();
  }
});

test("a note is written, sent and read again", async ({ page, baseURL, guard }, testInfo) => {
  const text = randomText("Door code");
  guard.text(text);
  const link = await runFlow("note", testInfo, { SERVER: baseURL!, TEXT: text });
  guard.secretOf(link);
  await page.goto(link);
  await page.getByRole("button", { name: "View note" }).click();
  await expect(page.getByText(text)).toBeVisible();
  await harmlessLog(guard, [link]);
});

test("a link of a server that is gone leaves the list only when its person says so", async ({
  baseURL,
  guard,
  request,
}, testInfo) => {
  const text = randomText("Still there");
  guard.text(text);
  const link = await runFlow("connect-and-send-note", testInfo, { SERVER: baseURL!, TEXT: text });
  guard.secretOf(link);
  await duringOutage(request, { status: 404, body: "404 page not found" }, () =>
    runFlow("only-remove-here", testInfo, {}),
  );
  // The app said that the link goes on working, and it does.
  expect((await fetch(link.replace("/note/", "/api/note/"))).status).toBe(200);
  // Errors carry addresses in their messages, which is where a log would give them away.
  expect(await harmlessLog(guard, [link])).toContainEqual(
    expect.objectContaining({ event: "action", action: "delete-link", result: "failed" }),
  );
});
