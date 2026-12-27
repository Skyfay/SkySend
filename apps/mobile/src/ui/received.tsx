import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, View } from "react-native";
import { formatBytes } from "@/lib/format";
import { isImage, isMedia } from "@/lib/names";
import { deleteReceived, type Received, type ReceivedFile } from "@/lib/received";
import { PhotosDeniedError, saveToFolder, saveToPhotos } from "@/lib/save";
import { Button, Icon, icons, styles, Txt } from "./index";
import { isIOS, useColors } from "./theme";
import { grid, Thumb } from "./thumb";

/** Whether the photo library takes one of them. Only iOS lets the app add without looking. */
export const fitPhotos = (files: readonly ReceivedFile[]) =>
  isIOS && files.some(({ name }) => isMedia(name));

/** The ways out of the app, each with its answer in the words of the person. */
export function useSaving() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<"folder" | "photos" | null>(null);

  /** The sentence that says where the files are now, null when nothing was saved. */
  const save = async (
    where: "folder" | "photos",
    files: readonly ReceivedFile[],
  ): Promise<string | null> => {
    setBusy(where);
    try {
      let text: string;
      if (where === "photos") {
        await saveToPhotos(files.filter(({ name }) => isMedia(name)));
        text = t("receive.savedPhotos");
      } else {
        const result = await saveToFolder(files);
        if (!result) return null;
        text = result.place ? t("receive.savedIn", { place: result.place }) : t("receive.saved");
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      return text;
    } catch (err) {
      Alert.alert(
        t("transfer.failed"),
        t(err instanceof PhotosDeniedError ? "receive.noPhotos" : "receive.saveFailed"),
      );
      return null;
    } finally {
      setBusy(null);
    }
  };
  const attempt = (action: Promise<unknown>) => {
    action.catch(() => Alert.alert(t("transfer.failed"), t("receive.cannotOpen")));
  };
  return {
    busy,
    save,
    preview: ({ file }: ReceivedFile) => attempt(file.preview()),
    share: ({ file }: ReceivedFile) => attempt(Sharing.shareAsync(file.uri)),
  };
}

/** Asks before it deletes downloaded files. */
export function useDeleting() {
  const { t } = useTranslation();
  return (files: readonly ReceivedFile[], onDeleted?: () => void) =>
    Alert.alert(
      t("downloads.deleteTitle", { what: t("common.files", { count: files.length }) }),
      t("downloads.deleteText"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.delete"),
          style: "destructive",
          onPress: () => {
            deleteReceived(new Set(files.map(({ id }) => id)));
            onDeleted?.();
          },
        },
      ],
    );
}

/** How many previews fit in one row of the sheet. */
const PREVIEWS = 3;

/** What just arrived, and where it can go from here. */
export function ReceivedFiles({ item, onDeleted }: { item: Received; onDeleted: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { busy, save, preview, share } = useSaving();
  const askToDelete = useDeleting();
  const [saved, setSaved] = useState<string | null>(null);
  const { files } = item;
  const single = files.length === 1 ? files[0]! : null;
  const photos = fitPhotos(files);
  const images = files.filter(({ name }) => isImage(name)).slice(0, PREVIEWS);
  const keep = (where: "folder" | "photos") => () =>
    void save(where, files).then((text) => text && setSaved(text));

  return (
    <View style={{ gap: 16 }}>
      <Txt color="muted" lines={2}>
        {single ? single.name : t("common.files", { count: files.length })},{" "}
        {formatBytes(item.size)}
      </Txt>
      {images.length > 0 && (
        <View style={grid.row}>
          {images.map(({ id, name }) => (
            <View key={id} style={grid.cell}>
              <Thumb uri={id} image={isImage(name)} />
            </View>
          ))}
        </View>
      )}
      <View style={{ flexDirection: "row", gap: 10 }} accessibilityRole="alert">
        <Icon name={icons.check} size={22} color={colors.accentText} />
        <Txt style={styles.grow}>{saved ?? t("downloads.kept")}</Txt>
      </View>
      <View style={{ gap: 10 }}>
        {photos && (
          <Button
            title={t("receive.savePhotos")}
            icon={icons.photo}
            busy={busy === "photos"}
            disabled={busy !== null}
            onPress={keep("photos")}
          />
        )}
        <Button
          title={t("receive.saveFolder")}
          icon={icons.folder}
          kind={photos ? "plain" : "main"}
          busy={busy === "folder"}
          disabled={busy !== null}
          onPress={keep("folder")}
        />
        {single ? (
          <>
            <Button
              kind="plain"
              title={t("receive.preview")}
              icon={icons.open}
              onPress={() => preview(single)}
            />
            <Button
              kind="plain"
              title={t("receive.share")}
              icon={icons.share}
              onPress={() => share(single)}
            />
          </>
        ) : (
          <Button
            kind="plain"
            title={t("downloads.showAll")}
            icon={icons.folder}
            onPress={() => {
              router.back();
              router.push("/downloads");
            }}
          />
        )}
        <Button
          kind="danger"
          title={t("common.delete")}
          icon={icons.trash}
          onPress={() => askToDelete(files, onDeleted)}
        />
      </View>
    </View>
  );
}
