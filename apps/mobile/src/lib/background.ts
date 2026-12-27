/** Lets the running transfer go on while the app is not on the screen. */
import { Alert, PermissionsAndroid, Platform } from "react-native";
import i18n from "@/i18n";
import keepRunning from "../../modules/keep-running";

/** Whether a whole transfer goes on in the background. Before iOS 26 only its next half minute. */
export const goesOnInBackground = keepRunning?.lasting ?? false;

const percent = (part: number) =>
  (Math.floor(part * 100) / 100).toLocaleString(i18n.language, { style: "percent" });

/** The transfer never depends on it. */
const quietly = (call: Promise<void> | undefined) => void call?.catch(() => {});

/**
 * Starts it for one transfer. What the system shows names no file, since it also shows on a
 * locked screen. `cancel` runs when the system or the person ends it there, since the transfer
 * would only freeze. It returns false when this transfer no longer is the current one.
 */
export function goOnInBackground(kind: "send" | "receive", cancel: () => boolean) {
  const { t } = i18n;
  let shown = percent(0);
  const listener = keepRunning?.addListener("onEnd", ({ byPerson }) => {
    if (cancel() && !byPerson) Alert.alert(t("transfer.failed"), t("transfer.interrupted"));
  });
  quietly(
    keepRunning?.start({
      title: t(kind === "send" ? "transfer.sending" : "transfer.receiving"),
      text: shown,
      channel: t("transfer.channel"),
      stop: t("transfer.stop"),
    }),
  );
  if (Platform.OS === "android" && Platform.Version >= 33) {
    // Without it the transfer goes on as well, only without the notification.
    PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => {});
  }
  return {
    update(part: number) {
      const text = percent(part);
      // iOS wants to see every step, Android only what changes its notification.
      if (text === shown && Platform.OS === "android") return;
      shown = text;
      quietly(keepRunning?.update(part, text));
    },
    /** `last` is false when another transfer took its place, which goes on with it. */
    stop(success: boolean, last: boolean) {
      listener?.remove();
      if (!last) return;
      const done = t(kind === "send" ? "link.ready" : "receive.done");
      quietly(keepRunning?.stop(success, success ? done : null));
    },
  };
}
