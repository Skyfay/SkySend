/**
 * Whether a server takes what waits in the last step before sending. Only one that does can be
 * chosen there, so the change of the server never takes a file or a setting away.
 */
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

/** The most a server of the public list takes, when that is too little. It says nothing on notes. */
export function tooSmallFor(
  what: Waiting | null,
  instance: PublicInstance | undefined,
): number | null {
  if (what?.kind !== "file") return null;
  const { fileMaxSize, fileUploadQuotaBytes } = instance ?? {};
  if (fileMaxSize && what.size > fileMaxSize) return fileMaxSize;
  if (fileUploadQuotaBytes && what.stored > fileUploadQuotaBytes) return fileUploadQuotaBytes;
  return null;
}

type Reason =
  | { key: "send.offFiles" | "send.offNote" }
  | { key: "problem.tooMany"; count: number }
  | { key: "problem.tooLarge"; size: string }
  | { key: "quota.doesNotFit"; remaining: string }
  | { key: "send.expires" | "send.downloads" | "send.views"; value: string | null };

/** Why the server itself does not take it. `remaining` is what is left for today, if it told. */
export function misfitOf(
  { kind, count, size, stored, expireSec, limit }: Waiting,
  config: ServerConfig,
  remaining: number | null,
): Reason | null {
  const file = kind === "file";
  if (!config.enabledServices.includes(kind))
    return { key: file ? "send.offFiles" : "send.offNote" };
  if (file && count > config.fileMaxFilesPerUpload) {
    return { key: "problem.tooMany", count: config.fileMaxFilesPerUpload };
  }
  const most = file ? config.fileMaxSize : config.noteMaxSize;
  if (size > most) return { key: "problem.tooLarge", size: formatBytes(most) };
  if (remaining !== null && stored > remaining) {
    return { key: "quota.doesNotFit", remaining: formatBytes(remaining) };
  }
  const { expireOptions, limitOptions } = offeredBy(config, kind);
  if (!expireOptions.includes(expireSec)) {
    return { key: "send.expires", value: formatSpanAfter(expireSec) };
  }
  if (!limitOptions.includes(limit)) {
    const value = limit === 0 ? null : limit.toLocaleString();
    return { key: file ? "send.downloads" : "send.views", value };
  }
  return null;
}
