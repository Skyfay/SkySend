import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { refreshConfig } from "@/lib/config";
import { hostOf } from "@/lib/format";
import { offline } from "@/lib/network";
import { settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import {
  Button,
  Card,
  Hint,
  Icon,
  icons,
  INSET,
  Notice,
  Rows,
  SectionTitle,
  TextButton,
  Txt,
} from "./index";
import { OtherServers, useInstances, useServerRows } from "./servers";
import { useColors } from "./theme";
import { useConnect } from "./use-connect";

/** In place of what needs the server: the device has no network, or the server does not answer. */
export function NoServer({ server, retrying }: { server: string; retrying: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const noNetwork = useStore(offline);
  return (
    <View style={local.box} accessibilityRole="alert">
      <View style={[local.badge, { backgroundColor: colors.control }]}>
        <Icon name={noNetwork ? icons.offline : icons.server} size={36} color={colors.muted} />
      </View>
      <Txt kind="headline" heading style={local.center}>
        {noNetwork ? t("offline.title") : t("send.offline", { host: hostOf(server) })}
      </Txt>
      <Txt color="muted" style={local.center}>
        {t(noNetwork ? "offline.text" : "offline.server")}
      </Txt>
      {!noNetwork && (
        <View style={local.buttons}>
          <Button title={t("common.retry")} busy={retrying} onPress={() => void refreshConfig()} />
          <Button kind="plain" title={t("server.switch")} onPress={() => router.push("/server")} />
        </View>
      )}
    </View>
  );
}

/** While the server in use is asked, with a way out for whoever does not want to wait. */
export function Connecting({ server }: { server: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  return (
    <Card style={local.connecting}>
      <ActivityIndicator size="large" color={colors.accentText} />
      <Txt color="muted" style={local.center}>
        {t("offline.connecting", { host: hostOf(server) })}
      </Txt>
      <TextButton title={t("offline.otherServer")} onPress={() => router.push("/server")} />
    </Card>
  );
}

/** The start page of a server that does not answer: another try, or another server for now. */
export function SilentServer({ server, retrying }: { server: string; retrying: boolean }) {
  const { t } = useTranslation();
  const { servers, startWith } = useStore(settings);
  useInstances();
  const { checking, take } = useConnect();
  const known = servers.map(({ url }) => url);
  const rows = useServerRows({ checking, onTake: take });
  const others = known.filter((url) => url !== server);
  return (
    <>
      <Txt color="muted" style={{ marginTop: -8 }}>
        {t("offline.silentText")}
      </Txt>
      <Button title={t("common.retry")} busy={retrying} onPress={() => void refreshConfig()} />
      {others.length > 0 && (
        <>
          <SectionTitle>{t("server.yours")}</SectionTitle>
          <Rows inset={INSET.item}>{rows(others)}</Rows>
        </>
      )}
      <OtherServers checking={checking} shown={known} onTake={take} />
      {startWith === server && <Hint>{t("offline.nextStart", { host: hostOf(server) })}</Hint>}
    </>
  );
}

/** One line on top of a page that goes on without a network. */
export function OfflineNotice() {
  const { t } = useTranslation();
  return useStore(offline) ? <Notice>{t("offline.title")}</Notice> : null;
}

const local = StyleSheet.create({
  box: { alignItems: "center", gap: 12, paddingTop: 56, paddingHorizontal: 24 },
  badge: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  center: { textAlign: "center" },
  buttons: { alignSelf: "stretch", gap: 10, marginTop: 8 },
  // As high as the tiles that come in its place, so little moves then.
  connecting: { minHeight: 268, justifyContent: "center", gap: 14, padding: 16 },
});
