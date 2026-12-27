import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from "expo-network";
import { AppState } from "react-native";
import { refreshConfig, serverFailed } from "./config";
import { createStore } from "./store";

/**
 * Whether the device has no network at all. A network without the internet counts as one, since
 * a server can be in it.
 */
export const offline = createStore(false);

function update({ isConnected }: NetworkState): void {
  const now = isConnected === false;
  if (now === offline.get()) return;
  offline.set(now);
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
  });
  return () => {
    network.remove();
    app.remove();
  };
}
