/**
 * How much the chosen server still takes from this network. A server counts by the address the
 * upload comes from, so the answer changes with the network, and nobody can know it but the server.
 */
import { useEffect } from "react";
import { calculateEncryptedSize } from "@skysend/crypto";
import { zipSize, type ApiClient, type QuotaStatus, type ServerConfig } from "@skysend/transfer";
import { apiFor } from "./api";
import { withTimeout } from "./bytes";
import { createStore, useStore } from "./store";

/** One of the two limits of a server, files and notes count apart. */
function createQuota(ask: (api: ApiClient) => Promise<QuotaStatus>) {
  const known = createStore<{ server: string; status: QuotaStatus } | null>(null);
  /** The chosen server while it has this limit. */
  let watched: string | null = null;
  let asked = 0;

  async function refresh(changed = false): Promise<void> {
    const server = watched;
    const question = ++asked;
    if (changed || known.get()?.server !== server) known.set(null);
    if (!server) return;
    // Without an answer the page shows nothing, and the server still checks every upload.
    const status = await withTimeout(ask(apiFor(server))).catch(() => null);
    if (question === asked) known.set(status && { server, status });
  }

  /** The limit of the chosen server, null when it has none or did not say. */
  function useStatus(
    server: string | null,
    config: ServerConfig | null,
    limited: boolean,
  ): QuotaStatus | null {
    const now = useStore(known);
    useEffect(() => {
      watched = limited ? server : null;
      void refresh();
    }, [server, config, limited]);
    const quota = limited && now?.server === server && now.status.enabled ? now.status : null;
    const resetsAt = quota?.resetsAt;
    useEffect(() => {
      const wait = resetsAt ? new Date(resetsAt).getTime() - Date.now() : 0;
      // A longer wait does not fit into a timer, and the app asks again whenever it opens.
      if (!(wait > 0 && wait < 2 ** 31 - 1000)) return;
      const timer = setTimeout(() => void refresh(), wait + 500);
      return () => clearTimeout(timer);
    }, [resetsAt]);
    return quota;
  }

  return { refresh, useStatus };
}

const files = createQuota((api) => api.fetchQuota());
const notes = createQuota((api) => api.fetchNoteQuota());

/** Asks again. `changed` drops the old answers at once, since they were for another network. */
export async function refreshQuota(changed = false): Promise<void> {
  await Promise.all([files.refresh(changed), notes.refresh(changed)]);
}

/** What the chosen server still takes in files. */
export const useQuota = (server: string | null, config: ServerConfig | null) =>
  files.useStatus(
    server,
    config,
    !!config && config.fileUploadQuotaBytes > 0 && config.enabledServices.includes("file"),
  );

/** What it still takes in notes. */
export const useNoteQuota = (server: string | null, config: ServerConfig | null) =>
  notes.useStatus(
    server,
    config,
    !!config && config.noteUploadQuotaBytes > 0 && config.enabledServices.includes("note"),
  );

/** The limit of a server that is not chosen yet, null when it has none or did not say. */
export async function quotaAt(
  server: string,
  config: ServerConfig,
  kind: "file" | "note",
): Promise<QuotaStatus | null> {
  const file = kind === "file";
  if (!config.enabledServices.includes(kind)) return null;
  if (!(file ? config.fileUploadQuotaBytes : config.noteUploadQuotaBytes)) return null;
  const api = apiFor(server);
  const asked = withTimeout(file ? api.fetchQuota() : api.fetchNoteQuota());
  const status = await asked.catch(() => null);
  return status?.enabled ? status : null;
}

/** What files take on the server: encrypted, and several of them as one zip. */
export function uploadSize(files: ReadonlyArray<{ name: string; size: number }>): number {
  if (files.length === 0) return 0;
  return calculateEncryptedSize(files.length === 1 ? files[0]!.size : zipSize(files));
}
