import { execFile } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";
import type { TestInfo } from "@playwright/test";
import { adb, APP_ID, serial } from "./device.js";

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
