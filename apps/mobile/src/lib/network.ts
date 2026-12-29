import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from "expo-network";
import { AppState } from "react-native";
import { refreshConfig, serverFailed } from "./config";
import { record } from "./diagnostics";
import { refreshQuota } from "./quota";
import { createStore } from "./store";

/**
 * Whether the device has no network at all. A network without the internet counts as one, since
 * a server can be in it.
 */
export const offline = createStore(false);

let through: NetworkState["type"];

function update({ isConnected, type }: NetworkState): void {
  // Android takes the network from an app in the background, which says nothing about the device.
  if (AppState.currentState === "background") return;
  // Between Wi-Fi and mobile data the server sees another address, with a quota of its own.
  if (through !== undefined && type !== through) void refreshQuota(true);
  through = type;
  const now = isConnected === false;
  if (now === offline.get()) return;
  offline.set(now);
  record({ event: "network", state: now ? "offline" : "online" });
  if (!now) retry();
}

/** Asks a server again that did not answer, so nobody has to tap for it. */
function retry(): void {
  if (serverFailed()) void refreshConfig();
}

/** Follows the network for as long as the app runs. */
export function watchNetwork(): () => void {
  const check = () => void getNetworkStateAsync().then(update, () => {});
  check();
  const network = addNetworkStateListener(update);
  const app = AppState.addEventListener("change", (state) => {
    if (state !== "active") return;
    check();
    retry();
    void refreshQuota();
  });
  return () => {
    network.remove();
    app.remove();
  };
}
