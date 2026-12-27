/** The way to a person when something does not work. */
import * as Application from "expo-application";
import * as Device from "expo-device";
import { Alert, Linking } from "react-native";
import i18n from "@/i18n";
import { copyText } from "./clipboard";

export const SUPPORT_ADDRESS = "support@skysend.app";

/**
 * Starts a mail to the support. It only says which app runs on what, since the person sends it
 * unencrypted: never a link, the name of a file or the address of a server.
 */
export async function writeToSupport(): Promise<void> {
  const about = [
    `SkySend ${Application.nativeApplicationVersion} (${Application.nativeBuildVersion})`,
    `${Device.osName} ${Device.osVersion}`,
    Device.modelName,
  ];
  const body = `\n\n\n${about.filter(Boolean).join("\n")}`;
  const query = `subject=${encodeURIComponent("SkySend App")}&body=${encodeURIComponent(body)}`;
  try {
    await Linking.openURL(`mailto:${SUPPORT_ADDRESS}?${query}`);
  } catch {
    Alert.alert(i18n.t("support.noMail"), i18n.t("support.writeTo", { address: SUPPORT_ADDRESS }), [
      { text: i18n.t("common.cancel"), style: "cancel" },
      { text: i18n.t("support.copy"), onPress: () => void copyText(SUPPORT_ADDRESS) },
    ]);
  }
}
