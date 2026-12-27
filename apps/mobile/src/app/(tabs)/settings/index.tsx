import * as Application from "expo-application";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Alert, Linking, View } from "react-native";
import { useServer } from "@/lib/config";
import { formatSpanAfter, hostOf } from "@/lib/format";
import { PRIVACY_URL, reportAbuse } from "@/lib/report";
import { setDefaults, setStartWith, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { Hint, Icon, icons, ItemRow, Page, Row, Rows, SectionTitle, styles, SwitchRow } from "@/ui";
import { ChoiceRow } from "@/ui/share-options";
import { AccountRows } from "@/ui/sign-in";
import { useColors } from "@/ui/theme";

/** Takes what the server suggests. Zero is a limit already, the one without an end. */
const SERVER = -1;

export default function Settings() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { server, startWith, defaults } = useStore(settings);
  const { config } = useServer();
  if (!server) return null;
  const own = { value: SERVER, label: t("settings.byServer") };
  const limits = config
    ? [...new Set([...config.fileDownloadOptions, ...config.noteViewOptions])].sort(
        // Without an end comes last.
        (a, b) => (a || Infinity) - (b || Infinity),
      )
    : [];
  const spans = config
    ? [...new Set([...config.fileExpireOptions, ...config.noteExpireOptions])].sort((a, b) => a - b)
    : [];
  // What the installed build says about itself.
  const version = `SkySend ${Application.nativeApplicationVersion} (${Application.nativeBuildVersion})`;
  return (
    <Page>
      <SectionTitle>{t("server.title")}</SectionTitle>
      <Rows>
        <ItemRow
          key="server"
          icon={icons.server}
          title={hostOf(server)}
          detail={t("send.chooseServer")}
          onPress={() => router.push("/server")}
          after={
            <View style={styles.iconButton}>
              <Icon name={icons.next} size={14} color={colors.muted} />
            </View>
          }
        />
        <SwitchRow
          key="always"
          label={t("server.always")}
          value={startWith === server}
          onChange={(on) => setStartWith(on ? server : null)}
        />
      </Rows>
      {config?.oidcAppLogin && <AccountRows server={server} />}
      {config && (
        <>
          <SectionTitle>{t("settings.newLinks")}</SectionTitle>
          <Rows>
            <ChoiceRow
              key="expires"
              icon={icons.clock}
              label={t("send.expires")}
              value={defaults.expireSec ?? SERVER}
              choices={[
                own,
                ...spans.map((value) => ({
                  value,
                  label: t("send.after", { time: formatSpanAfter(value) }),
                })),
              ]}
              onChange={(value) => setDefaults({ expireSec: value === SERVER ? null : value })}
            />
            <ChoiceRow
              key="limit"
              icon={icons.receive}
              label={t("send.downloads")}
              value={defaults.limit ?? SERVER}
              choices={[
                own,
                ...limits.map((value) => ({
                  value,
                  label: value === 0 ? t("send.unlimited") : value.toLocaleString(),
                })),
              ]}
              onChange={(value) => setDefaults({ limit: value === SERVER ? null : value })}
            />
            <SwitchRow
              key="password"
              icon={icons.lock}
              label={t("settings.withPassword")}
              value={defaults.password}
              onChange={(password) => setDefaults({ password })}
            />
          </Rows>
          <Hint>{t("settings.newLinksHint")}</Hint>
        </>
      )}
      <SectionTitle>{t("settings.app")}</SectionTitle>
      <Rows>
        <Row
          key="language"
          icon={icons.language}
          label={t("note.language")}
          value={t("settings.languageName")}
          onPress={() => void Linking.openSettings()}
        />
        <Row
          key="privacy"
          icon={icons.shield}
          label={t("settings.privacy")}
          onPress={() => void Linking.openURL(PRIVACY_URL)}
        />
        <Row
          key="report"
          icon={icons.report}
          label={t("report.title")}
          onPress={() => void reportAbuse(server)}
        />
        <Row
          key="about"
          icon={icons.info}
          label={t("settings.about")}
          onPress={() => Alert.alert(version, t("settings.aboutText"))}
        />
      </Rows>
      <Hint center>{version}</Hint>
    </Page>
  );
}
