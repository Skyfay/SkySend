import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, View } from "react-native";
import { formatBytes } from "@/lib/format";
import { isMedia } from "@/lib/names";
import { deleteReceived, type ReceivedFile } from "@/lib/received";
import { PhotosDeniedError, saveToFolder, saveToPhotos } from "@/lib/save";
import { Button, Icon, icons, Notice, styles, Txt } from "./index";
import { isIOS, useColors } from "./theme";

/** A downloaded file and the ways to keep it. Until one is used it says that it is not saved. */
export function Received({ item, onDeleted }: { item: ReceivedFile; onDeleted: () => void }) {
  const { t } = useTranslation();
  const colors = useColors();
  const [busy, setBusy] = useState<"folder" | "photos" | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const photos = isIOS && isMedia(item.name);

  // The copy in the cache goes with the sheet, so the file can still be opened until then.
  const done = useRef(false);
  useEffect(
    () => () => {
      if (done.current) deleteReceived(item.id);
    },
    [item.id],
  );

  const save = async (where: "folder" | "photos") => {
    setBusy(where);
    try {
      if (where === "photos") {
        await saveToPhotos(item);
        setSaved(t("receive.savedPhotos"));
      } else {
        const result = await saveToFolder(item);
        if (!result) return;
        const { place } = result;
        setSaved(place ? t("receive.savedIn", { place }) : t("receive.saved"));
      }
      done.current = true;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      Alert.alert(
        t("transfer.failed"),
        t(err instanceof PhotosDeniedError ? "receive.noPhotos" : "receive.saveFailed"),
      );
    } finally {
      setBusy(null);
    }
  };
  const attempt = (action: () => Promise<unknown>) => () => {
    action().catch(() => Alert.alert(t("transfer.failed"), t("receive.cannotOpen")));
  };

  return (
    <View style={{ gap: 16 }}>
      <Txt color="muted">
        {item.name}, {formatBytes(item.size)}
      </Txt>
      {saved ? (
        <View style={{ flexDirection: "row", gap: 10 }} accessibilityRole="alert">
          <Icon name={icons.check} size={22} color={colors.accentText} />
          <Txt kind="headline" style={styles.grow}>
            {saved}
          </Txt>
        </View>
      ) : (
        <Notice>{t("receive.notSaved")}</Notice>
      )}
      <View style={{ gap: 10 }}>
        {photos && (
          <Button
            title={t("receive.savePhotos")}
            icon={icons.photo}
            kind={saved ? "plain" : "main"}
            busy={busy === "photos"}
            disabled={busy !== null}
            onPress={() => void save("photos")}
          />
        )}
        <Button
          title={t("receive.saveFolder")}
          icon={icons.folder}
          kind={saved || photos ? "plain" : "main"}
          busy={busy === "folder"}
          disabled={busy !== null}
          onPress={() => void save("folder")}
        />
        <Button
          kind="plain"
          title={t("receive.preview")}
          icon={icons.open}
          onPress={attempt(() => item.file.preview())}
        />
        <Button
          kind="plain"
          title={t("receive.share")}
          icon={icons.share}
          onPress={attempt(() => Sharing.shareAsync(item.file.uri))}
        />
        {!saved && (
          <Button
            kind="danger"
            title={t("receive.discard")}
            icon={icons.trash}
            onPress={() => {
              deleteReceived(item.id);
              onDeleted();
            }}
          />
        )}
      </View>
    </View>
  );
}
