/** The one transfer that runs, followed by the transfer sheet and the tile above the tabs. */
import * as Haptics from "expo-haptics";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import type { ServerConfig } from "@skysend/transfer";
import { goOnInBackground } from "./background";
import { createSpeedMeter } from "./bytes";
import { countStep, record, sizeStep } from "./diagnostics";
import type { PickedFile } from "./files";
import { links, type SavedLink } from "./links";
import { offline } from "./network";
import { failureOf, isCancelled, isSilence, problemText } from "./problems";
import { refreshQuota } from "./quota";
import { received, type Received } from "./received";
import { createStore } from "./store";
import { Alert } from "react-native";
import i18n from "@/i18n";
import {
  receiveFile,
  sendFiles,
  type FoundShare,
  type OpenedFile,
  type ShareOptions,
} from "./transfer";

export type Job = {
  kind: "send" | "receive";
  title: string;
  phase: "preparing" | "moving" | "finishing" | "done";
  loaded: number;
  total: number;
  /** Bytes per second. */
  speed: number;
  link?: SavedLink;
  received?: Received;
};

export const job = createStore<Job | null>(null);

let running: AbortController | null = null;

/** Takes the transfer off the screen at once. What it left on the server goes behind the scenes. */
export function cancelJob(): void {
  if (job.get()?.phase === "done") return;
  running?.abort();
  job.set(null);
}

/** Takes a transfer that ended off the screen. */
export function closeJob(): void {
  if (job.get()?.phase === "done") job.set(null);
}

/** A result that was deleted, from wherever, needs no tile. */
const closeDeleted = (kind: "link" | "received", list: { get(): readonly { id: string }[] }) => {
  const result = job.get()?.[kind];
  if (result && !list.get().some(({ id }) => id === result.id)) closeJob();
};
links.subscribe(() => closeDeleted("link", links));
received.subscribe(() => closeDeleted("received", received));

/** Starts something new at once, or asks first when that would stop a transfer that runs. */
export function whenFree(start: () => void): void {
  const current = job.get();
  if (!current || current.phase === "done") {
    start();
    return;
  }
  Alert.alert(i18n.t("transfer.busyTitle"), i18n.t("transfer.busyText"), [
    { text: i18n.t("common.cancel"), style: "cancel" },
    { text: i18n.t("transfer.busyStop"), style: "destructive", onPress: start },
  ]);
}

/** Asks before it stops the transfer. */
export function askToCancel(): void {
  Alert.alert(i18n.t("transfer.stopTitle"), undefined, [
    { text: i18n.t("transfer.goOn"), style: "cancel" },
    { text: i18n.t("transfer.stop"), style: "destructive", onPress: cancelJob },
  ]);
}

/** The bar moves at most this often, more would only keep the screen busy. */
const PROGRESS_INTERVAL_MS = 100;

type Work = (
  events: { onProgress: (loaded: number, total: number) => void; onFinishing: () => void },
  signal: AbortSignal,
) => Promise<Partial<Job>>;

/** `silent` when the server did not answer. The one who started it says so then. */
export type JobEnd = "done" | "stopped" | "silent";

/** Runs `work` as the current job, and says when it failed. */
async function run(kind: Job["kind"], title: string, total: number, work: Work): Promise<JobEnd> {
  running?.abort();
  const controller = new AbortController();
  running = controller;
  const update = (change: Partial<Job>) => {
    const current = job.get();
    if (running === controller && current) job.set({ ...current, ...change });
  };
  job.set({ kind, title, phase: "preparing", loaded: 0, total, speed: 0 });
  const speedAt = createSpeedMeter();
  const startedAt = Date.now();
  // Of this transfer, also once another one took its place on the screen.
  let phase: "preparing" | "moving" | "finishing" = "preparing";
  let part = 0;
  const noteEnd = (result: "done" | "cancelled" | "failed", err?: unknown) =>
    record({
      event: "transfer-end",
      kind,
      result,
      phase: result === "done" ? undefined : phase,
      percent: Math.floor(part * 100),
      seconds: Math.round((Date.now() - startedAt) / 1000),
      ...(err === undefined ? {} : failureOf(err)),
    });
  let shownAt = 0;
  void activateKeepAwakeAsync("transfer").catch(() => {});
  const background = goOnInBackground(kind, () => {
    if (running !== controller || job.get()?.phase === "done") return false;
    cancelJob();
    return true;
  });
  let success = false;
  try {
    const result = await work(
      {
        onProgress(loaded, size) {
          const now = Date.now();
          phase = "moving";
          part = size > 0 ? Math.min(loaded / size, 1) : 0;
          if (now - shownAt < PROGRESS_INTERVAL_MS && loaded < size) return;
          shownAt = now;
          if (running === controller) background.update(part);
          update({ phase: "moving", loaded, total: size, speed: speedAt(loaded, now) });
        },
        onFinishing() {
          phase = "finishing";
          update({ phase });
        },
      },
      controller.signal,
    );
    update({ ...result, phase: "done" });
    success = true;
    noteEnd("done");
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    return "done";
  } catch (err) {
    if (isCancelled(err) || controller.signal.aborted) {
      noteEnd("cancelled");
      if (running === controller) job.set(null);
      return "stopped";
    }
    noteEnd("failed", err);
    if (running === controller) job.set(null);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    // Without a network it is not the server.
    if (kind === "send" && isSilence(err) && !offline.get()) return "silent";
    Alert.alert(i18n.t("transfer.failed"), problemText(err));
    return "stopped";
  } finally {
    // Another transfer that took its place goes on with both.
    const last = running === controller;
    if (last) void deactivateKeepAwake("transfer").catch(() => {});
    background.stop(success, last);
    if (kind === "send") void refreshQuota();
  }
}

export function startSend(
  server: string,
  config: ServerConfig,
  files: readonly PickedFile[],
  title: string,
  options: ShareOptions,
): Promise<JobEnd> {
  const total = files.reduce((sum, file) => sum + file.size, 0);
  record({
    event: "transfer",
    kind: "send",
    size: sizeStep(total),
    files: countStep(files.length),
  });
  return run("send", title, total, async (events, signal) => ({
    link: await sendFiles(
      server,
      config,
      files,
      options,
      { onProgress: events.onProgress, onSaving: events.onFinishing },
      signal,
    ),
  }));
}

export function startReceive(
  found: Extract<FoundShare, { kind: "file" }>,
  opened: OpenedFile,
  title: string,
): Promise<JobEnd> {
  record({
    event: "transfer",
    kind: "receive",
    size: sizeStep(found.info.size),
    files: countStep(found.info.fileCount),
  });
  return run("receive", title, found.info.size, async (events, signal) => ({
    received: await receiveFile(
      found.link,
      found.info,
      opened,
      { onProgress: events.onProgress, onDecrypting: events.onFinishing },
      signal,
    ),
  }));
}
