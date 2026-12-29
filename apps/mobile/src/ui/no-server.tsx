import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { refreshConfig } from "@/lib/config";
import { hostOf } from "@/lib/format";
import { offline } from "@/lib/network";
import { useStore } from "@/lib/store";
import { Button, Icon, icons, Notice, Txt } from "./index";
import { useColors } from "./theme";

/** In place of what needs the server: the device has no network, or the server does not answer. */
export function NoServer({ server }: { server: string }) {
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
          <Button title={t("common.retry")} onPress={() => void refreshConfig()} />
          <Button
            kind="plain"
            title={t("send.chooseServer")}
            onPress={() => router.push("/server")}
          />
        </View>
      )}
    </View>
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
});
