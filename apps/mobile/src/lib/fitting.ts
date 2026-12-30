/**
 * Whether a server takes what waits in the last step before sending. Only one that does can be
 * chosen there, so the change of the server never takes a file or a setting away.
 */
import type { TFunction } from "i18next";
import type { ServerConfig } from "@skysend/transfer";
import { offeredBy } from "./defaults";
import { formatBytes, formatSpanAfter } from "./format";
import type { PublicInstance } from "./instances";
import { createStore } from "./store";

export interface Waiting {
  kind: "file" | "note";
  count: number;
  /** What the server compares with the most it takes at once. */
  size: number;
  /** What it counts for the day. */
  stored: number;
  expireSec: number;
  limit: number;
}

/** What waits, null anywhere else than in the last step. */
export const waiting = createStore<Waiting | null>(null);

export type Misfit =
  | { key: "send.offFiles" | "send.offNote" }
  | { key: "problem.tooMany"; count: number }
  | { key: "problem.tooLarge"; size: string }
  | { key: "quota.doesNotFit"; remaining: string }
  | { key: "send.expires" | "send.downloads" | "send.views"; value: string | null };

/** What is known about a server for one kind. What is missing rules out nothing. */
interface Limits {
  services?: readonly string[];
  count?: number;
  size?: number;
  /** All it takes in a day, and what is left of it for this network. */
  perDay?: number;
  remaining?: number | null;
  offersExpiry: (seconds: number) => boolean;
  offersLimit: (limit: number) => boolean;
}

function compare(
  { kind, count, size, stored, expireSec, limit }: Waiting,
  limits: Limits,
): Misfit | null {
  const file = kind === "file";
  if (limits.services && !limits.services.includes(kind)) {
    return { key: file ? "send.offFiles" : "send.offNote" };
  }
  if (file && limits.count !== undefined && count > limits.count) {
    return { key: "problem.tooMany", count: limits.count };
  }
  if (limits.size !== undefined && size > limits.size) {
    return { key: "problem.tooLarge", size: formatBytes(limits.size) };
  }
  if (limits.perDay && stored > limits.perDay) {
    return { key: "problem.tooLarge", size: formatBytes(limits.perDay) };
  }
  if (typeof limits.remaining === "number" && stored > limits.remaining) {
    return { key: "quota.doesNotFit", remaining: formatBytes(limits.remaining) };
  }
  if (!limits.offersExpiry(expireSec)) {
    return { key: "send.expires", value: formatSpanAfter(expireSec) };
  }
  if (!limits.offersLimit(limit)) {
    const value = limit === 0 ? null : limit.toLocaleString();
    return { key: file ? "send.downloads" : "send.views", value };
  }
  return null;
}

/** What the public list already rules out, without asking the server. */
export function misfitInList(
  what: Waiting | null,
  instance: PublicInstance | undefined,
): Misfit | null {
  if (!what || !instance) return null;
  const file = what.kind === "file";
  const expiry = file ? instance.fileMaxExpiry : instance.noteMaxExpiry;
  const most = file ? instance.fileMaxDownloads : instance.noteMaxViews;
  return compare(what, {
    services: instance.enabledServices,
    count: instance.fileMaxFilesPerUpload,
    size: file ? instance.fileMaxSize : instance.noteMaxSize,
    perDay: file ? instance.fileUploadQuotaBytes : undefined,
    // The list has only the highest value, so a lower one that is missing shows later.
    offersExpiry: (seconds) => expiry === undefined || seconds <= expiry,
    offersLimit: (limit) => most === undefined || limit <= most,
  });
}

/** Why the server itself does not take it. `remaining` is what is left for today, if it told. */
export function misfitOf(
  what: Waiting,
  config: ServerConfig,
  remaining: number | null,
): Misfit | null {
  const file = what.kind === "file";
  const { expireOptions, limitOptions } = offeredBy(config, what.kind);
  return compare(what, {
    services: config.enabledServices,
    count: config.fileMaxFilesPerUpload,
    size: file ? config.fileMaxSize : config.noteMaxSize,
    remaining,
    offersExpiry: (seconds) => expireOptions.includes(seconds),
    offersLimit: (limit) => limitOptions.includes(limit),
  });
}

export function misfitText(reason: Misfit, t: TFunction): string {
  if (!("value" in reason)) return t(reason.key, reason);
  const value =
    reason.key === "send.expires"
      ? t("send.after", { time: reason.value })
      : (reason.value ?? t("send.unlimited"));
  return t("server.noOption", { option: `${t(reason.key)} ${value}` });
}
