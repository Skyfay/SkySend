import { MenuView } from "@expo/ui/community/menu";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, StyleSheet } from "react-native";
import { formatBytes } from "@/lib/format";
import { isAlbum, isMedia } from "@/lib/names";
import { deleteReceived, type Received, type ReceivedFile } from "@/lib/received";
import { PhotosDeniedError, saveToFolder, saveToPhotos } from "@/lib/save";
import { useDownloadDetail, useDownloadName } from "./download-card";
import { Action, Actions, Button, Hint, icons, INSET, ItemRow, RoundButton, Rows } from "./index";
import { Sheet } from "./page";
import { FilesPreview, Hero, HeroSign, Preview, SmallPreview } from "./preview";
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
        const saved = await saveToPhotos(files.filter(({ name }) => isMedia(name)));
        const action = t("downloads.toFiles");
        if (saved === 0) return failed(t("receive.photosRefused", { action }));
        title = t("receive.savedPhotos");
        if (saved < files.length) {
          text = t("receive.photosSome", { saved, total: files.length, action });
        }
      } else {
        const result = await saveToFolder(files);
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
  const shown = isAlbum(files.map(({ name }) => name)) ? files[0] : undefined;
  const keep = (where: "folder" | "photos") => () => void save(where, files);

  return (
    <Sheet
      hero={
        <Hero
          title={title}
          detail={detail}
          picture={
            shown ? (
              <Preview uri={shown.id} name={shown.name} large style={local.hero} />
            ) : (
              <HeroSign>
                <FilesPreview files={files} />
              </HeroSign>
            )
          }
        />
      }
    >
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
        <Rows inset={INSET.item}>
          {files.map((file) => (
            <ItemRow
              key={file.id}
              sign={<SmallPreview uri={file.id} name={file.name} />}
              title={file.name}
              detail={formatBytes(file.size)}
              onPress={() => preview(file)}
              after={
                <MenuView
                  actions={[
                    { id: "share", title: t("receive.share") },
                    {
                      id: "delete",
                      title: t("common.delete"),
                      attributes: { destructive: true },
                    },
                  ]}
                  onPressAction={({ nativeEvent: { event } }) =>
                    event === "share" ? share(file) : askToDelete([file])
                  }
                >
                  <RoundButton
                    size={40}
                    icon={icons.more}
                    label={t("note.entryMenu", { name: file.name })}
                  />
                </MenuView>
              }
            />
          ))}
        </Rows>
      )}
      <Hint>{t("downloads.kept")}</Hint>
    </Sheet>
  );
}

const local = StyleSheet.create({ hero: { width: "100%", height: "100%", borderRadius: 0 } });
