import { adb, test } from "./support/device.js";
import { expect } from "./support/fixtures.js";
import { randomFile, shareFiles } from "./support/flows.js";

// With S3 the server answers a download with a presigned URL, and the app fetches the file from
// the bucket in a second request. That path exists only in the app, see `receiveFile` there.
test("the app sends to and receives from a server with S3", async ({
  page,
  device,
  baseURL,
  guard,
}) => {
  // The presigned URL names the store by its own port.
  const store = Number(new URL(baseURL!).port) + 8;
  await adb("reverse", `tcp:${store}`, `tcp:${store}`);
  const file = randomFile(12 * 1024 * 1024 + 4321);
  guard.text(file.name);
  guard.content(file.name, file.buffer);

  for (const link of [await device.sendFiles(baseURL!, [file]), await shareFiles(page, [file])]) {
    guard.secretOf(link);
    const received = await device.receiveFiles(link);
    expect(received.map(({ name }) => name)).toEqual([file.name]);
    expect(received[0]!.data.equals(file.buffer)).toBe(true);
  }
});
