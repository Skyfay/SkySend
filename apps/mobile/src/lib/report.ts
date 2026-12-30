import { Alert, Linking } from "react-native";
import i18n from "@/i18n";
import { apiFor } from "./api";
import { withTimeout } from "./bytes";
import { copySecret } from "./clipboard";
import { hostOf } from "./format";
import { fetchPublicInstances, isOfficial } from "./instances";
import { reportPage } from "./notes";

const REPORT_URL = "https://skysend.app/report";
export const PRIVACY_URL = "https://skyfay.ch/privacy";
export const INSTALL_URL = "https://docs.skysend.app/user-guide/installation";
export const GITHUB_URL = "https://github.com/Skyfay/SkySend";

async function isPublic(server: string): Promise<boolean> {
  if (isOfficial(server)) return true;
  const instances = await fetchPublicInstances().catch(() => []);
  return instances.some(({ url }) => url === server);
}

/**
 * Where a server takes reports: at the address its operator set, on the website for a public one,
 * and otherwise nowhere the app knows of.
 */
async function pageFor(server: string): Promise<string | null> {
  const own = await withTimeout(apiFor(server).fetchConfig()).then(
    ({ customReportUrl }) => reportPage(customReportUrl),
    () => null,
  );
  return own ?? ((await isPublic(server)) ? REPORT_URL : null);
}

/**
 * Reports what a server holds. Without the key nobody can check a report, so the whole link goes
 * along. It is only copied, and only after the person was told what the key opens.
 */
export async function reportAbuse(server: string, link?: string): Promise<void> {
  const t = i18n.t.bind(i18n);
  const page = await pageFor(server);
  const host = hostOf(server);
  const text = [
    !page && t("report.operator", { host }),
    t(link ? "report.withKey" : "report.wholeLink"),
  ]
    .filter(Boolean)
    .join("\n\n");
  const open = () => page && void Linking.openURL(page).catch(() => {});
  Alert.alert(t("report.title"), text, [
    { text: t("common.cancel"), style: "cancel" },
    ...(link
      ? [
          {
            text: t(page ? "report.copyAndOpen" : "report.copy"),
            onPress: () => void copySecret(link).then(open),
          },
        ]
      : page
        ? [{ text: t("common.next"), onPress: open }]
        : []),
  ]);
}
