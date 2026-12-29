import { MenuView } from "@expo/ui/community/menu";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import { useServer } from "@/lib/config";
import type { PickedFile } from "@/lib/files";
import { formatBytes } from "@/lib/format";
import { pickedFiles, removePicked } from "@/lib/outgoing";
import type { Source } from "@/lib/picking";
import { uploadSize, useQuota } from "@/lib/quota";
import { useStore } from "@/lib/store";
import { Button, Card, Hint, icons, Notice, RoundButton, Row, Rows, styles, Txt } from "@/ui";
import { FileGrid } from "@/ui/file-grid";
import { OfflineNotice } from "@/ui/no-server";
import { Page } from "@/ui/page";
import { Preview } from "@/ui/preview";
import { useSignIn } from "@/ui/sign-in";
import { SOURCES, useAddFiles } from "@/ui/use-add-files";

/** The files to send, each with what it looks like. */
export default function Files() {
  const { t } = useTranslation();
  const router = useRouter();
  const { server, config } = useServer();
  const files = useStore(pickedFiles);
  const addFiles = useAddFiles();
  const first = files[0];
  const several = files.length > 1;
  const size = formatBytes(files.reduce((sum, file) => sum + file.size, 0));
  const refused = !!config && !config.enabledServices.includes("file");
  const quota = useQuota(server, config);
  const tooMuch = quota !== null && uploadSize(files) > quota.remaining;
  const signIn = useSignIn(server, config, config?.oidcProtectFiles ?? false);

  const askToRemoveAll = () =>
    Alert.alert(t("send.removeAllTitle"), t("send.removeAllText"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("send.removeAll"), style: "destructive", onPress: () => removePicked(files) },
    ]);

  return (
    <Page
      close
      title={t("send.selection")}
      right={
        first && (
          <AddMenu>
            <RoundButton icon={icons.plus} label={t("send.moreFiles")} />
          </AddMenu>
        )
      }
      footer={
        <Button
          title={t("common.next")}
          disabled={!first || !config || refused || tooMuch || signIn.missing}
          onPress={() => router.push({ pathname: "/send-options", params: { kind: "file" } })}
        />
      }
    >
      <OfflineNotice />
      {signIn.notice}
      {refused && <Hint>{t("send.offFiles")}</Hint>}
      {tooMuch && (
        <Notice>{t("quota.doesNotFit", { remaining: formatBytes(quota.remaining) })}</Notice>
      )}
      {first ? (
        several ? (
          <>
            <View style={local.head}>
              <View style={styles.grow}>
                <Txt kind="section" heading>
                  {t("common.files", { count: files.length })}
                </Txt>
                <Txt kind="label" color="muted">
                  {t("send.arrivesAsZip", { size })}
                </Txt>
              </View>
              <Pressable onPress={askToRemoveAll} hitSlop={12} accessibilityRole="button">
                <Txt kind="headline" color="danger">
                  {t("send.removeAll")}
                </Txt>
              </Pressable>
            </View>
            <FileGrid files={files} corner={(file) => <Remove file={file} />} />
          </>
        ) : (
          <Card style={local.card}>
            <Preview {...first} large named={false} style={local.only} />
            <View style={local.about}>
              <Txt kind="headline" lines={2}>
                {first.name}
              </Txt>
              <Txt kind="label" color="muted">
                {size}
              </Txt>
            </View>
            <View style={local.remove}>
              <Remove file={first} ground="card" />
            </View>
          </Card>
        )
      ) : (
        <Rows>
          {SOURCES.map(({ source, icon }) => (
            <Row
              key={source}
              icon={icon}
              label={t(`send.${source}`)}
              onPress={() => void addFiles(source)}
            />
          ))}
        </Rows>
      )}
      <Hint>{t("send.privacy")}</Hint>
    </Page>
  );
}

/** The menu of the system with the places more files can come from. */
function AddMenu({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const addFiles = useAddFiles();
  return (
    <MenuView
      actions={SOURCES.map(({ source }) => ({ id: source, title: t(`send.${source}`) }))}
      onPressAction={({ nativeEvent: { event } }) => void addFiles(event as Source)}
    >
      {children}
    </MenuView>
  );
}

function Remove({ file, ground }: { file: PickedFile; ground?: "card" }) {
  const { t } = useTranslation();
  return (
    <RoundButton
      size={30}
      ground={ground}
      icon={icons.remove}
      label={t("send.remove", { name: file.name })}
      onPress={() => removePicked([file])}
    />
  );
}

const local = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 4 },
  card: { padding: 10 },
  only: { height: 300, borderRadius: 16 },
  about: { paddingTop: 12, paddingBottom: 4, paddingHorizontal: 8, gap: 2 },
  remove: { position: "absolute", top: 18, right: 18 },
});
