import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { Stack, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import { useServer } from "@/lib/config";
import { pickedFile, type PickedFile } from "@/lib/files";
import { formatBytes } from "@/lib/format";
import { addPicked, pickedFiles, removePicked } from "@/lib/outgoing";
import { problemText } from "@/lib/problems";
import { useStore } from "@/lib/store";
import { Hint, Icon, IconButton, icons, Page, styles, tap, Txt, type IconName } from "@/ui";
import { headerButton } from "@/ui/headers";
import { OfflineNotice } from "@/ui/no-server";
import { useSignIn } from "@/ui/sign-in";
import { useColors } from "@/ui/theme";
import { grid, Thumb } from "@/ui/thumb";

async function pickDocuments(): Promise<PickedFile[]> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) =>
    pickedFile(asset.uri, asset.name, {
      image: asset.mimeType?.startsWith("image/") ?? false,
      photo: false,
    }),
  );
}

async function pickPhotos(): Promise<PickedFile[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: true,
    // The original as it is, nothing is converted or made smaller.
    quality: 1,
    preferredAssetRepresentationMode:
      ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) =>
    pickedFile(asset.uri, asset.fileName ?? asset.uri.split("/").pop()!, {
      image: asset.type === "image",
      photo: true,
    }),
  );
}

/** The files to send, photos as previews and the rest as a list. */
export default function Files() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { server, config } = useServer();
  const files = useStore(pickedFiles);
  const photos = files.filter(({ photo }) => photo);
  const documents = files.filter(({ photo }) => !photo);
  const size = formatBytes(files.reduce((sum, file) => sum + file.size, 0));
  const signIn = useSignIn(server, config, config?.oidcProtectFiles ?? false);

  const add = (pick: () => Promise<PickedFile[]>) => () => {
    tap();
    pick().then(addPicked, (err: unknown) => Alert.alert(t("transfer.failed"), problemText(err)));
  };
  const addPhotos = add(pickPhotos);
  const addDocuments = add(pickDocuments);

  return (
    <Page>
      <Stack.Screen
        options={{
          title: t("send.files"),
          ...headerButton(
            colors,
            t("common.next"),
            () => router.push({ pathname: "/send-options", params: { kind: "file" } }),
            { disabled: files.length === 0 || !config || signIn.missing },
          ),
        }}
      />
      <OfflineNotice />
      {signIn.notice}
      {files.length === 0 ? (
        <>
          <Source
            icon={icons.photo}
            title={t("send.photos")}
            detail={t("send.photosHint")}
            onPress={addPhotos}
          />
          <Source
            icon={icons.folder}
            title={t("send.files")}
            detail={t("send.filesHint")}
            onPress={addDocuments}
          />
          <Hint center>{t("send.privacy")}</Hint>
        </>
      ) : (
        <>
          <View>
            <Txt kind="title" heading>
              {t("common.files", { count: files.length })}
            </Txt>
            <Txt color="muted">{files.length > 1 ? t("send.arrivesAsZip", { size }) : size}</Txt>
          </View>
          <View style={grid.row}>
            {photos.map((file) => (
              <View key={file.uri} style={grid.cell}>
                <Thumb uri={file.uri} image={file.image}>
                  <Pressable
                    onPress={() => removePicked([file])}
                    accessibilityRole="button"
                    accessibilityLabel={t("send.remove", { name: file.name })}
                    hitSlop={8}
                    style={({ pressed }) => [local.remove, pressed && styles.pressed]}
                  >
                    <Icon name={icons.remove} size={12} color="#ffffff" />
                  </Pressable>
                </Thumb>
              </View>
            ))}
            <View style={grid.cell}>
              <Pressable
                onPress={addPhotos}
                accessibilityRole="button"
                style={({ pressed }) => [
                  local.add,
                  { backgroundColor: colors.soft },
                  pressed && styles.pressed,
                ]}
              >
                <Icon name={icons.plus} size={24} color={colors.accentText} />
                <Txt kind="label" color="accentText" style={local.strong}>
                  {t("send.photos")}
                </Txt>
              </Pressable>
            </View>
          </View>
          <View>
            {documents.map((file) => (
              <View key={file.uri} style={local.document}>
                <View style={[styles.badge, { backgroundColor: colors.soft }]}>
                  <Icon
                    name={file.image ? icons.photo : icons.file}
                    size={21}
                    color={colors.accentText}
                  />
                </View>
                <View style={styles.grow}>
                  <Txt lines={1}>{file.name}</Txt>
                  <Txt kind="label" color="muted">
                    {formatBytes(file.size)}
                  </Txt>
                </View>
                <IconButton
                  icon={icons.remove}
                  label={t("send.remove", { name: file.name })}
                  onPress={() => removePicked([file])}
                />
              </View>
            ))}
            <Pressable
              onPress={addDocuments}
              accessibilityRole="button"
              style={({ pressed }) => [local.document, pressed && styles.pressed]}
            >
              <View style={[styles.badge, { backgroundColor: colors.soft }]}>
                <Icon name={icons.plus} size={21} color={colors.accentText} />
              </View>
              <Txt kind="headline" color="accentText">
                {t("send.moreFiles")}
              </Txt>
            </Pressable>
          </View>
        </>
      )}
    </Page>
  );
}

function Source({
  icon,
  title,
  detail,
  onPress,
}: {
  icon: IconName;
  title: string;
  detail: string;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        local.source,
        { backgroundColor: colors.soft },
        pressed && styles.pressed,
      ]}
    >
      <Icon name={icon} size={36} color={colors.accentText} />
      <View>
        <Txt kind="title">{title}</Txt>
        <Txt kind="label" color="muted">
          {detail}
        </Txt>
      </View>
    </Pressable>
  );
}

const local = StyleSheet.create({
  source: {
    minHeight: 160,
    borderRadius: 34,
    borderCurve: "continuous",
    padding: 22,
    justifyContent: "space-between",
  },
  remove: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
  add: {
    flex: 1,
    borderRadius: 18,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  strong: { fontWeight: "600" },
  document: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 14 },
});
