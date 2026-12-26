import { useEffect } from "react";
import type { ServerConfig } from "@skysend/transfer";
import { apiFor } from "./api";
import { settings } from "./settings";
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
    const config = await apiFor(server).fetchConfig();
    if (settings.get().server === server) state.set({ server, config, failed: false });
  } catch {
    const { config } = state.get();
    if (settings.get().server === server) state.set({ server, config, failed: config === null });
  }
}

/** The chosen server with its limits, loaded once and again when another one is chosen. */
export function useServer(): ConfigState {
  const { server } = useStore(settings);
  const current = useStore(state);
  useEffect(() => {
    if (server && state.get().server !== server) void refreshConfig();
  }, [server]);
  return current.server === server ? current : { server, config: null, failed: false };
}
