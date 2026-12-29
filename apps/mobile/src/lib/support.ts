/** The way to a person when something does not work. */
import * as Application from "expo-application";
import * as Device from "expo-device";
import { Paths } from "expo-file-system";
import * as MailComposer from "expo-mail-composer";
import * as Sharing from "expo-sharing";
import { Alert, Linking, Platform } from "react-native";
import i18n from "@/i18n";
import { copyText } from "./clipboard";
import { log, logText, writeLogCopy } from "./diagnostics";

export const SUPPORT_ADDRESS = "support@skysend.app";
const SUBJECT = "SkySend App";

/**
 * Which app runs on what. It is all a mail says on its own, since the person sends it
 * unencrypted: never a link, the name of a file or the address of a server.
 */
const about = () =>
  [
    `SkySend ${Application.nativeApplicationVersion} (${Application.nativeBuildVersion})`,
    `${Device.osName} ${Device.osVersion}`,
    // The model, never the name someone gave the device.
    Device.modelName,
  ].filter((line) => line !== null);

const body = () => `\n\n\n${about().join("\n")}`;

/** The log exactly as it is handed on. */
export const currentLog = () => logText(log.get(), about(), Paths.availableDiskSpace);

/** Hands the log on through the share menu of the system. */
export async function shareLog(): Promise<void> {
  await Sharing.shareAsync(writeLogCopy(currentLog()), {
    mimeType: "text/plain",
    UTI: "public.plain-text",
  });
}

/** Asks whether the log goes along, then starts a mail to the support. */
export function writeToSupport(viewLog: () => void): void {
  const { t } = i18n;
  Alert.alert(
    t("support.askTitle"),
    t("support.askText"),
    [
      { text: t("support.attach"), onPress: () => void mailWithLog() },
      { text: t("support.view"), onPress: viewLog },
      { text: t("support.without"), onPress: () => void mail() },
      // Android has room for three, there a tap next to it closes it.
      ...(Platform.OS === "ios" ? [{ text: t("common.cancel"), style: "cancel" } as const] : []),
    ],
    { cancelable: true },
  );
}

async function mail(): Promise<void> {
  const query = `subject=${encodeURIComponent(SUBJECT)}&body=${encodeURIComponent(body())}`;
  try {
    await Linking.openURL(`mailto:${SUPPORT_ADDRESS}?${query}`);
  } catch {
    Alert.alert(i18n.t("support.noMail"), i18n.t("support.writeTo", { address: SUPPORT_ADDRESS }), [
      { text: i18n.t("common.cancel"), style: "cancel" },
      { text: i18n.t("support.copy"), onPress: () => void copyText(SUPPORT_ADDRESS) },
    ]);
  }
}

/** Only the mail app of iOS takes an attachment from here, others get it through the share menu. */
async function mailWithLog(): Promise<void> {
  try {
    if (!(await MailComposer.isAvailableAsync())) return viaShareMenu();
    await MailComposer.composeAsync({
      recipients: [SUPPORT_ADDRESS],
      subject: SUBJECT,
      body: body(),
      attachments: [writeLogCopy(currentLog())],
    });
  } catch {
    viaShareMenu();
  }
}

function viaShareMenu(): void {
  const { t } = i18n;
  Alert.alert(t("support.shareTitle"), t("support.shareText", { address: SUPPORT_ADDRESS }), [
    { text: t("common.cancel"), style: "cancel" },
    {
      text: t("common.next"),
      onPress: () => void copyText(SUPPORT_ADDRESS).then(shareLog),
    },
  ]);
}
