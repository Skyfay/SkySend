import * as readline from "node:readline";
import type { Command } from "commander";
import { parsePairCode } from "@skysend/crypto";
import {
  isPairableLink,
  PairingError,
  parseShareLink,
  receivePairedLink,
  startPairSender,
  type PairSenderEnd,
} from "@skysend/transfer";
import { apiFor } from "../lib/api.js";
import { resolveServer } from "../lib/config.js";
import { ApiError } from "../lib/errors.js";
import {
  cliDevice,
  codeProblemText,
  describeDevice,
  isYes,
  pairFailureText,
  senderEndText,
} from "../lib/pair.js";
import { writeJsonError, writeLine } from "../lib/progress.js";
import { forTerminal } from "../lib/terminal.js";

interface ReceiveOptions {
  server?: string;
  json?: boolean;
}

/** One line from stdin, read with the prompt on stderr. An input that ends gives "". */
function askLine(prompt: string): { answer: Promise<string>; close: () => void } {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const answer = new Promise<string>((resolve) => {
    rl.question(prompt, resolve);
    rl.on("close", () => resolve(""));
  });
  return { answer, close: () => rl.close() };
}

function fail(message: string, json: boolean | undefined): never {
  if (json) writeJsonError({ error: message });
  else console.error(`Error: ${message}`);
  process.exit(1);
}

export function registerReceiveCommand(program: Command): void {
  program
    .command("receive")
    .description("Receive a share link from another device by its pairing code")
    .argument("[code]", "The code the other device shows, like 007-8173-5091 (asks if left out)")
    .option("-s, --server <url>", "Server URL, the instance the other device uses")
    .option("--json", "Output as JSON")
    .action(async (codeArg: string | undefined, options: ReceiveOptions) => {
      const server = resolveServer(options.server);
      const origin = new URL(server).origin;

      let input = codeArg;
      if (input === undefined) {
        const ask = askLine("Code from the other device: ");
        input = await ask.answer;
        ask.close();
      }
      const controller = new AbortController();
      process.once("SIGINT", () => {
        controller.abort();
        process.exit(130);
      });

      try {
        const config = await apiFor(server).fetchConfig();
        if (!config.pairEnabled) throw new PairingError("unavailable");
        // A typo is caught here, so it costs no attempt. The instance says how long its codes are.
        const code = parsePairCode(input, config.pairChannelDigits);
        if (!code.ok) fail(codeProblemText(code.error), options.json);
        const { pairKem } = await import("../lib/pair-kem.js");
        const link = await receivePairedLink({
          api: apiFor(server),
          kem: pairKem,
          origin,
          code,
          device: cliDevice(),
          signal: controller.signal,
          onStatus: (status) => {
            if (options.json) return;
            writeLine(
              status === "connecting"
                ? "Connecting..."
                : "Waiting for the other device to check the code and confirm...",
            );
          },
        });
        const type = new URL(link).pathname.startsWith("/note/") ? "note" : "file";
        if (options.json) {
          console.log(JSON.stringify({ link, type }));
          return;
        }
        // Text from the sending device: disarmed like every other party's text.
        console.log(forTerminal(link));
        writeLine(
          type === "note"
            ? "Received a note link. Open it with: skysend note:view <link>"
            : "Received a file link. Download it with: skysend download <link>",
        );
      } catch (err) {
        if (err instanceof PairingError) {
          fail(pairFailureText(err.reason, err.expectedOrigin), options.json);
        }
        if (err instanceof ApiError) fail(err.message, options.json);
        fail(forTerminal(err instanceof Error ? err.message : String(err)), options.json);
      }
    });
}

export function registerPairCommand(program: Command): void {
  program
    .command("pair")
    .description("Send a share link to another device by a short code")
    .argument("<url>", "SkySend file or note link")
    .action(async (url: string) => {
      const share = (() => {
        try {
          return parseShareLink(url, ["file", "note"]);
        } catch (err) {
          return fail(forTerminal(err instanceof Error ? err.message : String(err)), false);
        }
      })();
      const origin = share.server;
      const link = `${origin}/${share.type}/${encodeURIComponent(share.id)}#${share.secret}`;
      if (!isPairableLink(link, origin)) fail("This link cannot be sent by pairing.", false);

      try {
        const config = await apiFor(origin).fetchConfig();
        if (!config.pairEnabled) fail(senderEndText("unavailable"), false);
      } catch (err) {
        fail(err instanceof ApiError ? err.message : senderEndText("unavailable"), false);
      }

      const { pairKem } = await import("../lib/pair-kem.js");
      let question: { close: () => void } | null = null;
      const ended = new Promise<PairSenderEnd>((resolve) => {
        const sender = startPairSender({
          api: apiFor(origin),
          kem: pairKem,
          origin,
          link,
          events: {
            onCode(code, expiresAt) {
              const minutes = Math.max(1, Math.round((expiresAt - Date.now()) / 60_000));
              console.log(code);
              writeLine(
                `On the other device, open ${origin}/pair or run 'skysend receive' and enter the code above. It is valid for ${minutes} minutes.`,
              );
            },
            onConnecting() {
              writeLine("A device is connecting...");
            },
            onFailedAttempt(failures, maxFailures) {
              writeLine(`Wrong code entered (attempt ${failures} of ${maxFailures}). New code:`);
            },
            onConfirm(device) {
              writeLine("A device entered the right code and wants the link.");
              writeLine(`It claims to be ${describeDevice(device)}.`);
              writeLine("Only send if that is you or someone you trust.");
              const ask = askLine("Send the link? [y/N] ");
              question = ask;
              void ask.answer.then((answer) => {
                question = null;
                ask.close();
                return isYes(answer) ? sender.confirm() : sender.reject();
              });
            },
            onSending() {
              writeLine("Sending the link...");
            },
            onEnd(end) {
              question?.close();
              resolve(end);
            },
          },
        });
        writeLine(
          "If this share has a password, it is not sent along. Tell it to the other device separately.",
        );
        process.once("SIGINT", () => {
          void sender.cancel().then(() => process.exit(130));
        });
      });

      const end = await ended;
      if (end === "sent") {
        writeLine(senderEndText(end));
        return;
      }
      fail(senderEndText(end), false);
    });
}
