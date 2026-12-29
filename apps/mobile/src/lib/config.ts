import { useEffect, useState } from "react";
import type { ServerConfig } from "@skysend/transfer";
import { apiFor } from "./api";
import { withTimeout } from "./bytes";
import { defaultsThatFit } from "./defaults";
import { record } from "./diagnostics";
import { failureOf } from "./problems";
import { defaultsOf, setColor, setDefaults, settings } from "./settings";
import { createStore, useStore } from "./store";

type ConfigState = { server: string | null; config: ServerConfig | null; failed: boolean };

const state = createStore<ConfigState>({ server: null, config: null, failed: false });

export async function refreshConfig(): Promise<void> {
  const { server } = settings.get();
  if (!server) return;
  const before = state.get();
  // The old config stays while the new one loads, so the options do not flicker.
  state.set({ server, config: before.server === server ? before.config : null, failed: false });
  try {
    const config = await withTimeout(apiFor(server).fetchConfig());
    setColor(server, config.customColor);
    const defaults = defaultsOf(settings.get(), server);
    const fitting = defaultsThatFit(defaults, config);
    if (fitting !== defaults) setDefaults(server, fitting);
    if (settings.get().server === server) state.set({ server, config, failed: false });
    void noteVersion(server);
  } catch (err) {
    record({ event: "server", state: "fails", ...failureOf(err) });
    const { config } = state.get();
    if (settings.get().server === server) state.set({ server, config, failed: config === null });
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
  return current.server === server ? current : { server, config: null, failed: false };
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
