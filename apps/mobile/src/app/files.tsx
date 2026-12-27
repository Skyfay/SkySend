import { MenuView } from "@expo/ui/community/menu";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useServer } from "@/lib/config";
import type { PickedFile } from "@/lib/files";
import { formatBytes } from "@/lib/format";
import { pickedFiles, removePicked } from "@/lib/outgoing";
import { isImage, isVideo } from "@/lib/names";
import type { Source } from "@/lib/picking";
import { useStore } from "@/lib/store";
import { Button, Hint, icons, RoundButton, Row, Rows, Txt } from "@/ui";
import { OfflineNotice } from "@/ui/no-server";
import { Page } from "@/ui/page";
import { Fade, Preview } from "@/ui/preview";
import { useSignIn } from "@/ui/sign-in";
import { SOURCES, useAddFiles } from "@/ui/use-add-files";

/** The files to send, each with what it looks like. */
export default function Files() {
  const { t } = useTranslation();
  const router = useRouter();
  const { server, config } = useServer();
  const files = useStore(pickedFiles);
  const addFiles = useAddFiles();
  const [first, ...others] = files;
  const size = formatBytes(files.reduce((sum, file) => sum + file.size, 0));
  const refused = !!config && !config.enabledServices.includes("file");
  const signIn = useSignIn(server, config, config?.oidcProtectFiles ?? false);

  // Without a picture there is nothing to darken for the words on it.
  const onPicture = first && (first.image || isImage(first.name) || isVideo(first.name));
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
          disabled={!first || !config || refused || signIn.missing}
          onPress={() => router.push({ pathname: "/send-options", params: { kind: "file" } })}
        />
      }
    >
      <OfflineNotice />
      {signIn.notice}
      {refused && <Hint>{t("send.offFiles")}</Hint>}
      {first ? (
        <>
          <Preview {...first} large named={false} style={local.first}>
            {onPicture && <Fade color="#000000" from={0.3} to={0.75} />}
            <View style={local.about}>
              <Txt kind="title" heading lines={2} style={onPicture && local.white}>
                {files.length === 1 ? first.name : t("common.files", { count: files.length })}
              </Txt>
              <Txt kind="label" style={onPicture && local.white}>
                {files.length > 1 ? t("send.arrivesAsZip", { size }) : size}
              </Txt>
            </View>
            <Remove file={first} />
          </Preview>
          <View style={local.grid}>
            {others.map((file) => (
              <View key={file.uri} style={local.cell}>
                <Preview {...file} large={!file.image} style={local.square}>
                  <Remove file={file} />
                </Preview>
              </View>
            ))}
          </View>
        </>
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

function Remove({ file }: { file: PickedFile }) {
  const { t } = useTranslation();
  return (
    <View style={local.remove}>
      <RoundButton
        size={30}
        icon={icons.remove}
        label={t("send.remove", { name: file.name })}
        onPress={() => removePicked([file])}
      />
    </View>
  );
}

const local = StyleSheet.create({
  first: { height: 260, borderRadius: 24 },
  about: { position: "absolute", left: 18, right: 18, bottom: 16, gap: 2 },
  white: { color: "#ffffff" },
  grid: { flexDirection: "row", flexWrap: "wrap", margin: -4 },
  cell: { width: "33.333%", aspectRatio: 1, padding: 4 },
  square: { flex: 1, borderRadius: 18 },
  remove: { position: "absolute", top: 8, right: 8 },
});
