import * as Application from "expo-application";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Linking } from "react-native";
import { useServer } from "@/lib/config";
import { hostOf } from "@/lib/format";
import { GITHUB_URL, PRIVACY_URL, reportAbuse } from "@/lib/report";
import { SUPPORT_ADDRESS, writeToSupport } from "@/lib/support";
import { setStartWith, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { Hint, icons, Row, Rows, SwitchRow } from "@/ui";
import { GitHubMark } from "@/ui/github-mark";
import { TabPage } from "@/ui/page";
import { AccountCard } from "@/ui/sign-in";

export default function Settings() {
  const { t } = useTranslation();
  const router = useRouter();
  const { server, startWith } = useStore(settings);
  const { config } = useServer();
  if (!server) return null;
  // What the installed build says about itself.
  const version = `SkySend ${Application.nativeApplicationVersion} (${Application.nativeBuildVersion})`;
  return (
    <TabPage title={t("tab.settings")}>
      {config?.oidcAppLogin && <AccountCard server={server} />}
      <Rows>
        <Row
          key="server"
          icon={icons.server}
          label={t("server.title")}
          value={hostOf(server)}
          onPress={() => router.push("/server")}
        />
        {config && (
          <Row
            key="links"
            icon={icons.link}
            label={t("settings.newLinks")}
            onPress={() => router.push("/link-defaults")}
          />
        )}
        <SwitchRow
          key="always"
          icon={icons.check}
          label={t("server.always")}
          value={startWith === server}
          onChange={(on) => setStartWith(on ? server : null)}
        />
      </Rows>
      <Rows>
        <Row
          key="language"
          icon={icons.language}
          label={t("note.language")}
          value={t("settings.languageName")}
          onPress={() => void Linking.openSettings()}
        />
        <Row
          key="storage"
          icon={icons.storage}
          label={t("storage.title")}
          onPress={() => router.push("/storage")}
        />
        <Row
          key="intro"
          icon={icons.info}
          label={t("intro.again")}
          onPress={() => router.push("/intro")}
        />
        <Row
          key="privacy"
          icon={icons.shield}
          label={t("settings.privacy")}
          onPress={() => void Linking.openURL(PRIVACY_URL)}
        />
      </Rows>
      <Rows>
        <Row
          key="support"
          icon={icons.mail}
          label={t("support.title")}
          value={SUPPORT_ADDRESS}
          onPress={() => writeToSupport(() => router.push("/diagnostics"))}
        />
        <Row
          key="log"
          icon={icons.log}
          label={t("log.title")}
          onPress={() => router.push("/diagnostics")}
        />
        <Row
          key="github"
          sign={<GitHubMark size={22} />}
          label={t("settings.github")}
          onPress={() => void Linking.openURL(GITHUB_URL)}
        />
        <Row
          key="report"
          icon={icons.report}
          label={t("report.title")}
          onPress={() => void reportAbuse(server)}
        />
      </Rows>
      <Hint center>
        {t("settings.aboutText")}
        {"\n"}
        {version}
      </Hint>
    </TabPage>
  );
}
