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
import { mailto } from "./mailto";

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
  try {
    await Linking.openURL(mailto(SUPPORT_ADDRESS, SUBJECT, about().join("\n")));
  } catch {
    Alert.alert(i18n.t("support.noMail"), i18n.t("support.writeTo", { address: SUPPORT_ADDRESS }), [
      { text: i18n.t("common.cancel"), style: "cancel" },
      { text: i18n.t("support.copy"), onPress: () => void copyText(SUPPORT_ADDRESS) },
    ]);
  }
}

/**
 * On iOS only Apple Mail takes a recipient together with an attachment, and only with an account
 * in it. Any other mail app is opened with the recipient, since the share menu names none.
 */
async function mailWithLog(): Promise<void> {
  try {
    if (!(await MailComposer.isAvailableAsync())) return mailWithLogAsText();
    await MailComposer.composeAsync({
      recipients: [SUPPORT_ADDRESS],
      subject: SUBJECT,
      body: `\n\n\n${about().join("\n")}`,
      attachments: [writeLogCopy(currentLog())],
    });
  } catch {
    mailWithLogAsText();
  }
}

/**
 * The log is the text of the mail and is copied as well, since some mail apps drop the text and
 * keep only the recipient and the subject. Infomaniak Mail does.
 */
function mailWithLogAsText(): void {
  if (Platform.OS !== "ios") return viaShareMenu();
  const { t } = i18n;
  Alert.alert(t("support.shareTitle"), t("support.pasteText"), [
    { text: t("common.cancel"), style: "cancel" },
    { text: t("common.next"), onPress: () => void copyLogAndMail() },
  ]);
}

async function copyLogAndMail(): Promise<void> {
  try {
    const text = currentLog();
    await copyText(text);
    await Linking.openURL(mailto(SUPPORT_ADDRESS, SUBJECT, text));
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
