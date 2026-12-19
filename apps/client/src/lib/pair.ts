import type { PairCodeError, PairDevice } from "@skysend/crypto";
import type { PairFailure, PairSenderEnd } from "@skysend/transfer";
import { forTerminal } from "./terminal.js";

/** What this CLI says it is when it receives a link: the CLI, on the system it runs on. */
export function cliDevice(platform: NodeJS.Platform = process.platform): PairDevice {
  const system: PairDevice["system"] =
    platform === "win32"
      ? "windows"
      : platform === "darwin"
        ? "macos"
        : platform === "linux"
          ? "linux"
          : platform === "android"
            ? "android"
            : "other";
  return { browser: "cli", system };
}

const BROWSERS: Record<PairDevice["browser"], string> = {
  other: "a browser",
  unknown: "a browser",
  firefox: "Firefox",
  chrome: "Chrome",
  safari: "Safari",
  edge: "Edge",
  cli: "the SkySend CLI",
};

const SYSTEMS: Record<PairDevice["system"], string> = {
  other: "an unknown system",
  unknown: "an unknown system",
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
  android: "Android",
  ios: "iOS",
};

/** The device a receiver claims to be, as the sending side shows it: "Chrome on Windows". */
export function describeDevice(device: PairDevice): string {
  return `${BROWSERS[device.browser]} on ${SYSTEMS[device.system]}`;
}

/** Why a typed code was refused before anything went to the server. */
export function codeProblemText(error: PairCodeError): string {
  switch (error) {
    case "checksum":
      return "This code has a typo. Check the digits and try again.";
    case "invalid":
      return "A code has only digits, like 007-8173-5091.";
    case "too_long":
      return "The code has a digit too many. Check which one was typed twice.";
    default:
      return "The code is incomplete. It looks like 007-8173-5091.";
  }
}

/** Why receiving failed, for the person at the terminal. */
export function pairFailureText(reason: PairFailure, expectedOrigin?: string): string {
  switch (reason) {
    case "code_invalid":
      return "No device is waiting with this code. It may have expired, check the first digits.";
    case "busy":
      return "Another device is connecting with this code right now. Try again in a moment.";
    case "new_code":
      return "The sending device shows a new code. Enter that one.";
    case "wrong_code":
      return "The code was wrong. The sending device now shows a new one.";
    case "rejected":
      return "The sending device said no. Nothing was received.";
    case "expired":
      return "The code expired. Ask for a new one.";
    case "timeout":
      return "The sending device did not answer in time. The code still works, keep its page open and try again.";
    case "origin_mismatch":
      // The origin comes from the server: disarmed like every server text.
      return `The sending device uses another address of this instance${expectedOrigin ? ` (${forTerminal(expectedOrigin)})` : ""}. Use --server with that address.`;
    case "suite_mismatch":
      return "The other device runs another version of SkySend. Update both.";
    case "rate_limited":
      return "Too many tries from this network. Wait a few minutes.";
    case "invalid_link":
      return "What arrived is not a link of this instance. Nothing was opened.";
    default:
      return "Pairing is not available. The server could not be reached or has pairing turned off.";
  }
}

/** How sending ended, for the person at the terminal. */
export function senderEndText(end: PairSenderEnd): string {
  switch (end) {
    case "sent":
      return "Link sent. The code is no longer valid.";
    case "rejected":
      return "Rejected. The other device received nothing.";
    case "expired":
      return "The code expired. Nobody entered it in time.";
    case "too_many_failures":
      return "The code was entered wrong ten times, so the pairing was closed.";
    case "cancelled":
      return "Pairing cancelled.";
    default:
      return "Pairing is not available. The server could not be reached or has pairing turned off.";
  }
}

/** Whether an answer to "Send the link?" is a yes. Anything else, an empty line too, is a no. */
export function isYes(answer: string): boolean {
  return /^\s*y(es)?\s*$/i.test(answer);
}
