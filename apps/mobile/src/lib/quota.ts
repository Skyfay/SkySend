/**
 * How much the chosen server still takes from this network. A server counts by the address the
 * upload comes from, so the answer changes with the network, and nobody can know it but the server.
 */
import { useEffect } from "react";
import { calculateEncryptedSize } from "@skysend/crypto";
import { zipSize, type QuotaStatus, type ServerConfig } from "@skysend/transfer";
import { apiFor } from "./api";
import { withTimeout } from "./bytes";
import { createStore, useStore } from "./store";

const known = createStore<{ server: string; status: QuotaStatus } | null>(null);
/** The chosen server while it has a limit. */
let watched: string | null = null;
let asked = 0;

/** Asks again. `changed` drops the old answer at once, since it was for another network. */
export async function refreshQuota(changed = false): Promise<void> {
  const server = watched;
  const question = ++asked;
  if (changed || known.get()?.server !== server) known.set(null);
  if (!server) return;
  // Without an answer the page shows nothing, and the server still checks every upload.
  const status = await withTimeout(apiFor(server).fetchQuota()).catch(() => null);
  if (question === asked) known.set(status && { server, status });
}

/** The limit of the chosen server, null when it has none or did not say. */
export function useQuota(server: string | null, config: ServerConfig | null): QuotaStatus | null {
  const limited =
    !!config && config.fileUploadQuotaBytes > 0 && config.enabledServices.includes("file");
  const now = useStore(known);
  useEffect(() => {
    watched = limited ? server : null;
    void refreshQuota();
  }, [server, config, limited]);
  const quota = limited && now?.server === server && now.status.enabled ? now.status : null;
  const resetsAt = quota?.resetsAt;
  useEffect(() => {
    const wait = resetsAt ? new Date(resetsAt).getTime() - Date.now() : 0;
    // A longer wait does not fit into a timer, and the app asks again whenever it opens.
    if (!(wait > 0 && wait < 2 ** 31 - 1000)) return;
    const timer = setTimeout(() => void refreshQuota(), wait + 500);
    return () => clearTimeout(timer);
  }, [resetsAt]);
  return quota;
}

/** What files take on the server: encrypted, and several of them as one zip. */
export function uploadSize(files: ReadonlyArray<{ name: string; size: number }>): number {
  if (files.length === 0) return 0;
  return calculateEncryptedSize(files.length === 1 ? files[0]!.size : zipSize(files));
}
