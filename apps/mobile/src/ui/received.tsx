import { MenuView } from "@expo/ui/community/menu";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, StyleSheet, View } from "react-native";
import { formatBytes } from "@/lib/format";
import { isMedia } from "@/lib/names";
import { deleteReceived, type Received, type ReceivedFile } from "@/lib/received";
import { PhotosDeniedError, saveToFolder, saveToPhotos } from "@/lib/save";
import { useDownloadDetail, useDownloadName } from "./download-card";
import { Action, Actions, Button, Hint, icons, INSET, ItemRow, RoundButton, Rows } from "./index";
import { Sheet } from "./page";
import { Hero, HeroSign, Preview, SmallPreview } from "./preview";
import { isIOS } from "./theme";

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

/** A download: how it looks, where it can go from here, and each of its files. */
export function DownloadSheet({ item, onDeleted }: { item: Received; onDeleted: () => void }) {
  const { t } = useTranslation();
  const { busy, save, preview, share } = useSaving();
  const askToDelete = useDeleting();
  const title = useDownloadName()(item);
  const detail = useDownloadDetail()(item);
  const [saved, setSaved] = useState<string | null>(null);
  const { files } = item;
  const single = files.length === 1 ? files[0]! : null;
  const photos = fitPhotos(files);
  const shown = files.find(({ name }) => isMedia(name));
  const keep = (where: "folder" | "photos") => () =>
    void save(where, files).then((text) => text && setSaved(text));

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
                <SmallPreview name={files[0]!.name} />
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
      <View accessibilityLiveRegion="polite">
        <Hint>{saved ?? t("downloads.kept")}</Hint>
      </View>
    </Sheet>
  );
}

const local = StyleSheet.create({ hero: { width: "100%", height: "100%", borderRadius: 0 } });
