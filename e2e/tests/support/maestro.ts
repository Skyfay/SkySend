import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";
import { expect, type TestInfo } from "@playwright/test";
import { adb, APP_ID, serial } from "./device.js";
import type { Guard } from "./fixtures.js";
import type { SharedFile } from "./flows.js";

const FLOWS = join(import.meta.dirname, "..", "..", "flows");

/**
 * Runs a flow of e2e/flows on the device and returns the link it reported, if it did. Its log and
 * a screenshot of where it failed go to the output of the test.
 */
export async function runFlow(name: string, testInfo: TestInfo, env: Record<string, string>) {
  let reported = "";
  const server = http.createServer((req, res) => {
    void text(req).then((body) => {
      reported = body;
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const variables = { ...env, REPORT: `http://127.0.0.1:${port}` };
  try {
    await promisify(execFile)(
      "maestro",
      [
        ...["--device", await serial(), "test", "--no-ansi"],
        ...["--test-output-dir", testInfo.outputPath(`maestro-${name}`)],
        ...Object.entries(variables).flatMap(([key, value]) => ["-e", `${key}=${value}`]),
        join(FLOWS, `${name}.yaml`),
      ],
      { env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: "1" }, maxBuffer: 64 * 1024 * 1024 },
    );
  } catch (err) {
    const { stdout, stderr } = err as { stdout?: string; stderr?: string };
    throw new Error(`The flow ${name} failed\n${stdout ?? ""}\n${stderr ?? ""}`, { cause: err });
  } finally {
    server.close();
  }
  return reported;
}

/** Puts a file into the downloads of the device, where the picker of the system finds it. */
export async function offerFile(file: SharedFile, testInfo: TestInfo) {
  const path = testInfo.outputPath(file.name);
  await writeFile(path, file.buffer);
  const onDevice = `/sdcard/Download/${file.name}`;
  await adb("push", path, onDevice);
  // The picker lists what the media store knows.
  await adb(
    ...["shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE"],
    ...["-d", `file://${onDevice}`],
  );
  return { remove: () => adb("shell", "rm", "-f", onDevice) };
}

/** Puts a folder into the downloads of the device, its files named by their path in there. */
export async function offerFolder(name: string, files: Record<string, Buffer>, testInfo: TestInfo) {
  for (const [path, data] of Object.entries(files)) {
    const file = testInfo.outputPath(name, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data);
  }
  await adb("push", testInfo.outputPath(name), "/sdcard/Download/");
  // The picker opens where it was closed last, also when that was in another test.
  await adb("shell", "pm", "clear", "com.google.android.documentsui");
  return { remove: () => adb("shell", "rm", "-rf", `'/sdcard/Download/${name}'`) };
}

/** The decrypted files the app keeps, read past its sandbox, which needs an emulator with root. */
export async function receivedFiles() {
  const dir = `/data/data/${APP_ID}/cache/received`;
  const paths = (await adb("shell", "su", "0", "find", dir, "-type", "f")).toString().split("\n");
  return Promise.all(
    paths.filter(Boolean).map(async (path) => ({
      name: path.split("/").pop()!,
      data: await adb("exec-out", "su", "0", "cat", path),
    })),
  );
}

/**
 * Reads the diagnostic log the app wrote and checks that nothing in it tells what was shared or
 * where: none of the needles of the test, no ID and address of a link, and no server. The person
 * may hand the log on, so it has to be harmless on its own. Returns its events.
 */
export async function harmlessLog(guard: Guard, links: string[], ...more: string[]) {
  const path = `/data/data/${APP_ID}/cache/diagnostics.jsonl`;
  const log = await adb("exec-out", "su", "0", "cat", path);
  const about = links.flatMap((link) => {
    const { host, pathname } = new URL(link);
    return [link, host, pathname.split("/").pop()!];
  });
  const needles = [
    ...guard.needles,
    ...[...about, ...more, "localhost", "http"].map((text) => ({
      name: `"${text}"`,
      bytes: Buffer.from(text),
    })),
  ];
  const found = needles.filter(({ bytes }) => log.includes(bytes)).map(({ name }) => name);
  expect(found, "the diagnostic log gives nothing away").toEqual([]);
  return log
    .toString()
    .split("\n")
    .map((line) => (JSON.parse(line) as { of: Record<string, unknown> }).of);
}
