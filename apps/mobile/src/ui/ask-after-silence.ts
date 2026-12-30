import { router } from "expo-router";
import { Alert } from "react-native";
import i18n from "@/i18n";
import { hostOf } from "@/lib/format";

/** After something was not sent, since the server did not answer: once more, or somewhere else. */
export function askAfterSilence(server: string, text: string, again: () => void): void {
  Alert.alert(i18n.t("send.offline", { host: hostOf(server) }), text, [
    { text: i18n.t("common.cancel"), style: "cancel" },
    { text: i18n.t("server.switch"), onPress: () => router.push("/server") },
    { text: i18n.t("common.retry"), onPress: again },
  ]);
}
