import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { received } from "@/lib/received";
import { useStore } from "@/lib/store";
import { Action, Actions, Card, Hint, icons, Pill, styles, Txt } from "@/ui";
import { DownloadCard } from "@/ui/download-card";
import { Page } from "@/ui/page";
import { fitPhotos, useDeleting, useSaving } from "@/ui/received";

/** Everything that was downloaded, with the ways to keep or delete several at once. */
export default function Downloads() {
  const { t } = useTranslation();
  const items = useStore(received);
  const { busy, save } = useSaving();
  const askToDelete = useDeleting();
  /** The chosen downloads, null while a tap opens one. */
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
  const picked = chosen ? items.filter(({ id }) => chosen.has(id)) : [];
  const files = picked.flatMap((item) => item.files);

  const toggle = (id: string) =>
    setChosen((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const keep = (where: "folder" | "photos") => () =>
    void save(where, files).then((text) => {
      if (!text) return;
      setChosen(null);
      Alert.alert(text);
    });

  return (
    <Page
      title={chosen ? t("downloads.selected", { number: picked.length }) : t("downloads.title")}
      right={
        items.length > 0 && (
          <Pill
            plain={!chosen}
            title={t(chosen ? "common.done" : "downloads.select")}
            onPress={() => setChosen(chosen ? null : new Set())}
          />
        )
      }
      footer={
        chosen && (
          <Actions>
            {fitPhotos(files) && (
              <Action
                icon={icons.photo}
                label={t("downloads.toPhotos")}
                busy={busy === "photos"}
                disabled={busy !== null}
                onPress={keep("photos")}
              />
            )}
            <Action
              icon={icons.folder}
              label={t("downloads.toFiles")}
              busy={busy === "folder"}
              disabled={files.length === 0 || busy !== null}
              onPress={keep("folder")}
            />
            <Action
              danger
              icon={icons.trash}
              label={t("common.delete")}
              disabled={files.length === 0}
              onPress={() => askToDelete(files, () => setChosen(null))}
            />
          </Actions>
        )
      }
    >
      {items.length === 0 ? (
        <Card style={styles.padded}>
          <Txt kind="headline" heading>
            {t("downloads.empty")}
          </Txt>
          <Txt color="muted">{t("downloads.emptyText")}</Txt>
        </Card>
      ) : (
        <>
          {items.map((item) => (
            <DownloadCard
              key={item.id}
              item={item}
              chosen={chosen?.has(item.id)}
              onChoose={() => toggle(item.id)}
            />
          ))}
          <Hint>{t("downloads.hint")}</Hint>
        </>
      )}
    </Page>
  );
}
