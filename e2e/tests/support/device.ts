import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";
import {
  CONTROL_PORT,
  type Answer,
  type CommandName,
  type Commands,
  type SourceFile,
} from "../../../apps/mobile/e2e/commands.js";
import { test as base } from "./fixtures.js";
import type { SharedFile } from "./flows.js";

/** The app as app.config.ts names it. */
export const APP_ID = "app.skysend";
/** The builds of scripts/app.mjs. */
const BUILDS = join(import.meta.dirname, "..", "..", ".app");
const ADB = process.env.ANDROID_HOME
  ? join(process.env.ANDROID_HOME, "platform-tools", "adb")
  : "adb";

async function rawAdb(...args: string[]) {
  const { stdout } = await promisify(execFile)(ADB, args, {
    encoding: "buffer",
    maxBuffer: 256 * 1024 * 1024,
  });
  return stdout;
}

/**
 * The device the tests run on. They remove the app and with it its list of links, which nobody
 * gets back, so a phone only counts when ANDROID_SERIAL names it. An emulator counts by itself.
 */
async function findDevice() {
  if (process.env.ANDROID_SERIAL) return process.env.ANDROID_SERIAL;
  const emulators = (await rawAdb("devices")).toString().match(/^emulator-\d+(?=\tdevice)/gm) ?? [];
  if (emulators.length === 1) return emulators[0]!;
  throw new Error(`Name the device in ANDROID_SERIAL, ${emulators.length} emulators are running`);
}

let found: Promise<string> | undefined;
export const serial = () => (found ??= findDevice());

export const adb = async (...args: string[]) => rawAdb("-s", await serial(), ...args);

/** Installs a build on a clean slate and leads the ports to the computer. */
export async function installApp(build: "test.apk" | "app.apk", ports: number[]) {
  if ((await serial()).startsWith("emulator-")) {
    // A slow emulator reports parts of the system as stuck, in a dialog above the app.
    await adb("shell", "settings", "put", "global", "hide_error_dialogs", "1");
  }
  // Fails when the app is not there yet.
  await adb("uninstall", APP_ID).catch(() => {});
  await adb("install", join(BUILDS, build));
  for (const port of ports) await adb("reverse", `tcp:${port}`, `tcp:${port}`);
}

export const startApp = () => adb("shell", "am", "start", "-W", "-n", `${APP_ID}/.MainActivity`);

/** Opens an address with the app, the way the button on the page of a link does. */
export const openInApp = (address: string) =>
  adb(
    "shell",
    "am",
    "start",
    "-W",
    "-a",
    "android.intent.action.VIEW",
    "-d",
    `'${address}'`,
    APP_ID,
  );

/** Ends the app the way the system does, so the next start reads everything from the disk. */
export const stopApp = () => adb("shell", "am", "force-stop", APP_ID);

/** A command waits this long at most. An emulator without KVM is many times slower than a phone. */
const TIMEOUT = 10 * 60_000;

/**
 * The computer's end of the test build of the app. The app asks for the next command, runs it on
 * its own modules and answers. The files go through here too, on a port of their own, so none of
 * it is in the recording of what reached the server.
 */
export class Device {
  private readonly waiting: Array<{ id: string; name: CommandName; input: unknown }> = [];
  private readonly answers = new Map<string, (answer: Answer) => void>();
  private readonly sources = new Map<string, Buffer>();
  private readonly received = new Map<string, Buffer>();
  private readonly codes: string[] = [];
  private onCode: (() => void) | null = null;
  private readonly server = http.createServer((req, res) => {
    this.handle(req).then(
      ({ status = 200, body = "" }) => res.writeHead(status).end(body),
      (err: unknown) => res.writeHead(500).end(String(err)),
    );
  });

  listen() {
    return new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(CONTROL_PORT, "127.0.0.1", resolve);
    });
  }

  close() {
    this.server.closeAllConnections();
    this.server.close();
  }

  private async handle(
    req: http.IncomingMessage,
  ): Promise<{ status?: number; body?: string | Buffer }> {
    const [, route, id = ""] = req.url!.split("/");
    if (route === "next") {
      const command = this.waiting.shift();
      return command ? { body: JSON.stringify(command) } : { status: 204 };
    }
    if (route === "answer") {
      this.answers.get(id)?.(JSON.parse(await text(req)) as Answer);
      return {};
    }
    if (route === "source") {
      const body = this.sources.get(id);
      return body ? { body } : { status: 404 };
    }
    if (route === "received") {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(part as Buffer);
      this.received.set(id, Buffer.concat(parts));
      return {};
    }
    if (route === "code") {
      this.codes.push(await text(req));
      this.onCode?.();
      return {};
    }
    return { status: 404 };
  }

  private async run<Name extends CommandName>(name: Name, input: Commands[Name]["input"]) {
    const id = randomUUID();
    const answer = await new Promise<Answer>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`The app did not answer ${name} within ${TIMEOUT / 1000} s`));
      }, TIMEOUT);
      this.answers.set(id, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
      this.waiting.push({ id, name, input });
    });
    this.answers.delete(id);
    if (!answer.ok) throw new Error(`The app: ${answer.error}`);
    return answer.output as Commands[Name]["output"];
  }

  /** Sends files with the app and returns their link. */
  async sendFiles(
    server: string,
    files: SharedFile[],
    options: { password?: string; limit?: number; cancelAfter?: number } = {},
  ) {
    const sources = files.map(({ name, buffer }): SourceFile => {
      const id = randomUUID();
      this.sources.set(id, buffer);
      return { id, name };
    });
    try {
      const { url } = await this.run("sendFiles", { server, files: sources, ...options });
      return url;
    } finally {
      for (const { id } of sources) this.sources.delete(id);
    }
  }

  /** Downloads a link with the app and returns the bytes that lay on the device afterwards. */
  async receiveFiles(url: string, password?: string) {
    const { files } = await this.run("receiveFiles", { url, password });
    return files.map(({ id, name, size }) => {
      const data = this.received.get(id);
      this.received.delete(id);
      if (data?.length !== size) throw new Error(`The device did not hand over all of ${name}`);
      return { name, data };
    });
  }

  async sendNote(
    server: string,
    blocks: Commands["sendNote"]["input"]["blocks"],
    options: { password?: string; limit?: number } = {},
  ) {
    return (await this.run("sendNote", { server, blocks, ...options })).url;
  }

  async readNote(url: string, password?: string) {
    return (await this.run("readNote", { url, password })).blocks;
  }

  deleteLink = (url: string) => this.run("deleteLink", { url });
  refreshLinks = () => this.run("refreshLinks", null);
  storage = () => this.run("storage", null);
  crypto = (input: Commands["crypto"]["input"]) => this.run("crypto", input);

  /** Starts to hand a link over. Resolves with the code, `ended` with how it went. */
  async pairSend(server: string, link: string, allow: boolean) {
    this.codes.length = 0;
    const shown = new Promise<void>((resolve) => (this.onCode = resolve));
    const ended = this.run("pairSend", { server, link, allow }).then(({ end }) => end);
    await Promise.race([
      shown,
      ended.then((end) => {
        throw new Error(`The app showed no code: ${end}`);
      }),
    ]);
    return { code: this.codes.at(-1)!, ended };
  }

  async pairReceive(server: string, code: string) {
    return (await this.run("pairReceive", { server, code })).link;
  }
}

/** `test` with the test build of the app on the device that adb knows, shared by all tests. */
export const test = base.extend<object, { device: Device }>({
  device: [
    // Playwright reads the fixtures a function needs out of this pattern.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use, { project }) => {
      const device = new Device();
      await device.listen();
      await installApp("test.apk", [CONTROL_PORT, Number(new URL(project.use.baseURL!).port)]);
      await startApp();
      await use(device);
      await stopApp();
      device.close();
    },
    { scope: "worker", timeout: TIMEOUT },
  ],
});
