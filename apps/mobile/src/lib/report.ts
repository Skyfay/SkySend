import { Alert, Linking } from "react-native";
import i18n from "@/i18n";
import { hostOf } from "./format";
import { fetchPublicInstances, isOfficial } from "./instances";
import { serverFrom } from "./settings";

const REPORT_URL = "https://skysend.app/report";
export const PRIVACY_URL = "https://skyfay.ch/privacy";

async function isPublic(server: string): Promise<boolean> {
  if (isOfficial(server)) return true;
  const instances = await fetchPublicInstances().catch(() => []);
  return instances.some(({ url }) => serverFrom(url) === server);
}

/**
 * The website takes reports about the public servers. For any other one only its operator can
 * help. The link is never handed over, since it holds the key.
 */
export async function reportAbuse(server: string): Promise<void> {
  if (await isPublic(server)) {
    Alert.alert(i18n.t("report.title"), i18n.t("report.website"), [
      { text: i18n.t("common.cancel"), style: "cancel" },
      { text: i18n.t("common.next"), onPress: () => void Linking.openURL(REPORT_URL) },
    ]);
  } else {
    Alert.alert(i18n.t("report.title"), i18n.t("report.operator", { host: hostOf(server) }));
  }
}
