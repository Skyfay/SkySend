import { MenuView } from "@expo/ui/community/menu";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, StyleSheet, View } from "react-native";
import { isMedia } from "@/lib/names";
import { deleteReceived, type Received, type ReceivedFile } from "@/lib/received";
import { noted } from "@/lib/problems";
import { PhotosDeniedError, saveToFolder, saveToPhotos } from "@/lib/save";
import { useDownloadDetail, useDownloadName } from "./download-card";
import { FileGrid } from "./file-grid";
import { Action, Actions, Button, Hint, icons, RoundButton, styles, Txt } from "./index";
import { Sheet } from "./page";
import { HeroSign, Preview, SmallPreview } from "./preview";
import { isIOS } from "./theme";

/** Whether the photo library takes one of them. Only iOS lets the app add without looking. */
export const fitPhotos = (files: readonly ReceivedFile[]) =>
  isIOS && files.some(({ name }) => isMedia(name));

/** The ways out of the app. Each says how it went in an alert, which nobody overlooks. */
export function useSaving() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<"folder" | "photos" | null>(null);

  const failed = (text: string) => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    Alert.alert(t("receive.notSaved"), text);
    return false;
  };

  /** True when something was saved. */
  const save = async (
    where: "folder" | "photos",
    files: readonly ReceivedFile[],
  ): Promise<boolean> => {
    setBusy(where);
    try {
      let title: string;
      let text: string | undefined;
      if (where === "photos") {
        const saved = await noted("save-photos", () =>
          saveToPhotos(files.filter(({ name }) => isMedia(name))),
        );
        const action = t("downloads.toFiles");
        if (saved === 0) return failed(t("receive.photosRefused", { action }));
        title = t("receive.savedPhotos");
        if (saved < files.length) {
          text = t("receive.photosSome", { saved, total: files.length, action });
        }
      } else {
        const result = await noted("save-folder", () => saveToFolder(files));
        if (!result) return false;
        title = result.place ? t("receive.savedIn", { place: result.place }) : t("receive.saved");
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(title, text);
      return true;
    } catch (err) {
      return failed(
        t(err instanceof PhotosDeniedError ? "receive.noPhotos" : "receive.saveFailed"),
      );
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

/** A download: how it looks, where it can go from here, and each of its files. */
export function DownloadSheet({ item, onDeleted }: { item: Received; onDeleted: () => void }) {
  const { t } = useTranslation();
  const { busy, save, preview, share } = useSaving();
  const askToDelete = useDeleting();
  const title = useDownloadName()(item);
  const detail = useDownloadDetail()(item);
  const { files } = item;
  const single = files.length === 1 ? files[0]! : null;
  const photos = fitPhotos(files);
  const keep = (where: "folder" | "photos") => () => void save(where, files);

  return (
    <Sheet>
      {/* A single file may be large. Several are all alike, so none of them stands above. */}
      {single &&
        (isMedia(single.name) ? (
          <Preview uri={single.id} name={single.name} large style={local.only} />
        ) : (
          <View style={local.sign}>
            <HeroSign>
              <SmallPreview name={single.name} />
            </HeroSign>
          </View>
        ))}
      <View style={local.about}>
        <Txt kind="title" heading lines={2} style={styles.center}>
          {title}
        </Txt>
        <Txt kind="label" color="muted" style={styles.center}>
          {detail}
        </Txt>
      </View>
      <Button
        title={t(photos ? "receive.savePhotos" : "receive.saveFolder")}
        icon={photos ? icons.photo : icons.folder}
        busy={busy === (photos ? "photos" : "folder")}
        disabled={busy !== null}
        onPress={keep(photos ? "photos" : "folder")}
      />
      <Actions>
        {photos && (
          <Action
            icon={icons.folder}
            label={t("downloads.toFiles")}
            busy={busy === "folder"}
            disabled={busy !== null}
            onPress={keep("folder")}
          />
        )}
        {single && (
          <>
            <Action icon={icons.eye} label={t("receive.preview")} onPress={() => preview(single)} />
            <Action icon={icons.share} label={t("receive.share")} onPress={() => share(single)} />
          </>
        )}
        <Action
          danger
          icon={icons.trash}
          label={t("common.delete")}
          onPress={() => askToDelete(files, onDeleted)}
        />
      </Actions>
      {!single && (
        <FileGrid
          files={files.map((file) => ({ ...file, uri: file.id }))}
          onPress={preview}
          corner={(file) => (
            <MenuView
              actions={[
                { id: "share", title: t("receive.share") },
                { id: "delete", title: t("common.delete"), attributes: { destructive: true } },
              ]}
              onPressAction={({ nativeEvent: { event } }) =>
                event === "share" ? share(file) : askToDelete([file])
              }
            >
              <RoundButton
                size={30}
                ground="onPicture"
                icon={icons.more}
                label={t("note.entryMenu", { name: file.name })}
              />
            </MenuView>
          )}
        />
      )}
      <Hint>{t("downloads.kept")}</Hint>
    </Sheet>
  );
}

const local = StyleSheet.create({
  only: { height: 340, borderRadius: 24 },
  sign: { alignItems: "center" },
  about: { gap: 4, paddingHorizontal: 8 },
});
