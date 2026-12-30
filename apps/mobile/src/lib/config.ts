import { useEffect, useState } from "react";
import type { ServerConfig } from "@skysend/transfer";
import { apiFor } from "./api";
import { CONNECT_MS, withTimeout } from "./bytes";
import { defaultsThatFit } from "./defaults";
import { record } from "./diagnostics";
import { failureOf } from "./problems";
import { defaultsOf, setColor, setDefaults, settings } from "./settings";
import { createStore, useStore } from "./store";

type ConfigState = {
  server: string | null;
  config: ServerConfig | null;
  /** The server did not answer, or not soon enough. */
  failed: boolean;
  /** It is asked once more after it failed. */
  retrying: boolean;
};

const NOTHING = { config: null, failed: false, retrying: false };
const state = createStore<ConfigState>({ server: null, ...NOTHING });

/** Takes what a server said about itself, the one in use or the one that is about to be. */
export function takeConfig(server: string, config: ServerConfig): void {
  setColor(server, config.customColor);
  const defaults = defaultsOf(settings.get(), server);
  const fitting = defaultsThatFit(defaults, config);
  if (fitting !== defaults) setDefaults(server, fitting);
  state.set({ server, config, failed: false, retrying: false });
  void noteVersion(server);
}

/** The last request. Only this one may say that the server is silent, any of them that it is not. */
let latest: object | null = null;

/**
 * Asks the server in use. After `CONNECT_MS` it counts as silent, so nobody waits for it, but the
 * request goes on and the page with it once the answer comes.
 */
export async function refreshConfig(): Promise<void> {
  const { server } = settings.get();
  if (!server) return;
  const before = state.get();
  const request = (latest = {});
  // The old config stays while the new one loads, so the options do not flicker.
  if (before.server !== server) state.set({ server, ...NOTHING });
  else state.set({ ...before, retrying: before.failed });
  const silent = () => {
    if (latest !== request || settings.get().server !== server) return;
    const { config } = state.get();
    state.set({ server, config, failed: config === null, retrying: false });
  };
  const patience = setTimeout(silent, CONNECT_MS);
  try {
    const config = await withTimeout(apiFor(server).fetchConfig());
    if (settings.get().server === server) takeConfig(server, config);
  } catch (err) {
    record({ event: "server", state: "fails", ...failureOf(err) });
    silent();
  } finally {
    clearTimeout(patience);
  }
}

/** The version of a server is only for the log, so it is asked once and may be missing. */
const versions = new Map<string, string | undefined>();

async function noteVersion(server: string): Promise<void> {
  if (!versions.has(server)) {
    const version = await withTimeout(apiFor(server).fetchVersion()).catch(() => undefined);
    versions.set(server, version);
  }
  record({ event: "server", state: "answers", version: versions.get(server) });
}

/** Whether the chosen server did not answer. */
export const serverFailed = () => state.get().failed;

/** The chosen server with its limits, loaded once and again when another one is chosen. */
export function useServer(): ConfigState {
  const { server } = useStore(settings);
  const current = useStore(state);
  useEffect(() => {
    if (server && state.get().server !== server) void refreshConfig();
  }, [server]);
  return current.server === server ? current : { server, ...NOTHING };
}

/** The config of any server, like the one of a saved link. Null while it loads or cannot. */
export function useConfigOf(server: string): ServerConfig | null {
  const current = useStore(state);
  const chosen = current.server === server ? current.config : null;
  const [other, setOther] = useState<{ server: string; config: ServerConfig } | null>(null);
  const known = chosen !== null;
  useEffect(() => {
    if (known) return;
    let live = true;
    apiFor(server)
      .fetchConfig()
      .then(
        (config) => live && setOther({ server, config }),
        // A server that does not answer offers nothing to this link.
        () => {},
      );
    return () => {
      live = false;
    };
  }, [server, known]);
  return chosen ?? (other?.server === server ? other.config : null);
}
