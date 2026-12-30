import { unzipSync } from "fflate";
import { adb, APP_ID, installApp, openInApp, stopApp } from "./support/device.js";
import { duringOutage, expect, test } from "./support/fixtures.js";
import { randomFile, randomText, shareFiles } from "./support/flows.js";
import { harmlessLog, offerFile, offerFolder, receivedFiles, runFlow } from "./support/maestro.js";
import { decryptStored } from "./support/stored.js";

// The app the way a person uses it, tapped by Maestro through the flows in e2e/flows. What the
// bytes and the keys do is the matter of app.spec.ts, this is about the way there. Runs the build
// people get, without the entry of the tests.

const TARGET = "app";

test.beforeAll(async ({ baseURL }) => {
  await installApp("app.apk", [Number(new URL(baseURL!).port)]);
});
test.afterAll(stopApp);

test("the first start leads to a server, which nobody has to wait for while it is down", async ({
  baseURL,
  request,
}, testInfo) => {
  const { host: HOST } = new URL(baseURL!);
  await runFlow("first-open", testInfo, { SERVER: baseURL! });
  await duringOutage(request, { status: 502, body: "Bad Gateway" }, () =>
    runFlow("silent-server", testInfo, { HOST }),
  );
  await runFlow("server-back", testInfo, { HOST });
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

test("a folder is sent with its subfolders, one beyond the limit is refused at once", async ({
  baseURL,
  guard,
}, testInfo) => {
  const [folder, below, large] = [randomText("Trip"), randomText("Below"), randomText("Large")];
  const [top, deep] = [randomFile(1000), randomFile(2000)];
  guard.text(folder, below, large, top.name, deep.name);
  guard.content(top.name, top.buffer);
  guard.content(deep.name, deep.buffer);
  const hidden = { ".hidden": Buffer.from("Nobody saw this one") };
  const files = { [top.name]: top.buffer, [`${below}/${deep.name}`]: deep.buffer, ...hidden };
  // One more than a server takes by default.
  const many = Object.fromEntries(
    Array.from({ length: 201 }, (_, i) => [`${i}.txt`, Buffer.from(`${i}`)]),
  );
  const onDevice = [
    await offerFolder(folder, files, testInfo),
    await offerFolder(large, many, testInfo),
  ];

  try {
    const link = await runFlow("send-folder", testInfo, {
      ...{ SERVER: baseURL!, FOLDER: folder, BELOW: below, LARGE: large, COUNT: "2" },
    });
    guard.secretOf(link);
    const { data } = await decryptStored(TARGET, link);
    const sent = unzipSync(data);
    expect(Object.keys(sent)).toEqual([`${folder}/${top.name}`, `${folder}/${below}/${deep.name}`]);
    expect(Object.values(sent).map((file) => Buffer.from(file))).toEqual([top.buffer, deep.buffer]);
    await harmlessLog(guard, [link]);
  } finally {
    for (const each of onDevice) await each.remove();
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

test("a note of several blocks holds what was filled in, and no part that was left out", async ({
  page,
  baseURL,
  guard,
}, testInfo) => {
  const [network, password, text] = [randomText("Net"), randomText("Pass"), randomText("Hello")];
  guard.text(network, password, text);
  const link = await runFlow("note-blocks", testInfo, {
    ...{ SERVER: baseURL!, NETWORK: network, PASSWORD: password, TEXT: text },
  });
  guard.secretOf(link);
  await page.goto(link);
  await page.getByRole("button", { name: "View note" }).click();
  await expect(page.getByText(text)).toBeVisible();
  await expect(page.getByText("Wi-Fi", { exact: true })).toBeVisible();
  await expect(page.getByText("Network name")).toBeVisible();
  await expect(page.getByText(network)).toBeVisible();
  // The password is a secret, so it is there but does not show.
  await expect(page.getByText("Password", { exact: true })).toBeVisible();
  await expect(page.getByText(password)).toHaveCount(0);
  await expect(page.getByText(/^ssh-ed25519 /)).toBeVisible();
  await expect(page.getByText("Private key", { exact: true })).toHaveCount(0);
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

test("a link opens in the app, with and without a chosen server", async ({
  page,
  baseURL,
  guard,
  request,
}, testInfo) => {
  const file = randomFile(200_000);
  guard.text(file.name);
  guard.content(file.name, file.buffer);
  const link = await shareFiles(page, [file]);
  guard.secretOf(link);
  // The same server under an address the app does not know yet.
  const foreign = link.replace("localhost", "127.0.0.1");
  const fromPage = `skysend://open?link=${encodeURIComponent(foreign)}`;
  const { host } = new URL(baseURL!);
  const other = new URL(foreign).host;

  await adb("shell", "pm", "clear", APP_ID);
  // The question of the system would cover the page.
  await adb("shell", "pm", "grant", APP_ID, "android.permission.POST_NOTIFICATIONS");
  await openInApp(fromPage);
  await runFlow("arrived-first", testInfo, { NAME: file.name });
  const received = await receivedFiles();
  expect(received.map(({ data }) => data.equals(file.buffer))).toEqual([true]);

  // In the middle of the start, which goes on where it was.
  await runFlow("introduction", testInfo, {});
  await openInApp(fromPage);
  await runFlow("arrived-introduction", testInfo, { NAME: file.name });
  await openInApp(fromPage);
  await runFlow("arrived-choice", testInfo, { NAME: file.name });

  await runFlow("connect", testInfo, { SERVER: baseURL! });
  await openInApp(fromPage);
  await runFlow("arrived", testInfo, { NAME: file.name, HOST: host });
  await duringOutage(request, { status: 502, body: "Bad gateway" }, async () => {
    await openInApp(fromPage);
    await runFlow("arrived-outage", testInfo, { HOST: other });
  });
  await harmlessLog(guard, [link, foreign]);
});

test("Android offers the app for the links of skysend.app and for nothing else there", async () => {
  const takes = async (url: string) => {
    const view = ["-a", "android.intent.action.VIEW", "-c", "android.intent.category.BROWSABLE"];
    const query = ["cmd", "package", "query-activities", "--brief", ...view, "-d", `'${url}'`];
    return (await adb("shell", ...query)).includes(APP_ID);
  };
  for (const path of ["file/a", "note/a", "d/a"]) {
    expect(await takes(`https://ch.skysend.app/${path}`), path).toBe(true);
  }
  for (const url of [
    "https://ch.skysend.app/",
    "https://ch.skysend.app/request/a",
    "https://docs.skysend.app/user-guide/",
    "https://files.example.com/file/a",
  ]) {
    expect(await takes(url), url).toBe(false);
  }
});
