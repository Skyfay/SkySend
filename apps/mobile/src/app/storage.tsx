import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, StyleSheet } from "react-native";
import { formatBytes } from "@/lib/format";
import { deleteReceived, received } from "@/lib/received";
import { measureUsage } from "@/lib/storage";
import { useStore } from "@/lib/store";
import { Button, Card, Hint, icons, Row, Rows, styles, Txt } from "@/ui";
import { Sheet } from "@/ui/page";

/** How much room the app takes, and the way to get most of it back. */
export default function Storage() {
  const { t } = useTranslation();
  const items = useStore(received);
  const [usage, setUsage] = useState(measureUsage);
  useEffect(() => received.subscribe(() => setUsage(measureUsage())), []);
  const { downloads, temporary, own } = usage;

  // Only what is on the list now. A download that still runs is not on it, and neither is one
  // that finishes while the question is open.
  const askToDelete = () =>
    Alert.alert(
      t("storage.deleteTitle"),
      t("storage.deleteText", { size: formatBytes(downloads) }),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.delete"),
          style: "destructive",
          onPress: () =>
            deleteReceived(new Set(items.flatMap(({ files }) => files.map(({ id }) => id)))),
        },
      ],
    );

  return (
    <Sheet title={t("storage.title")}>
      <Card style={[styles.padded, local.total]}>
        <Txt kind="large">{formatBytes(downloads + temporary + own)}</Txt>
        <Txt kind="label" color="muted" style={styles.center}>
          {t("storage.used")}
        </Txt>
      </Card>
      <Rows>
        <Row
          key="downloads"
          icon={icons.receive}
          label={t("downloads.title")}
          value={formatBytes(downloads)}
        />
        <Row
          key="temporary"
          icon={icons.clock}
          label={t("storage.temporary")}
          value={formatBytes(temporary)}
        />
        <Row key="own" icon={icons.link} label={t("storage.own")} value={formatBytes(own)} />
      </Rows>
      <Button
        kind="danger"
        icon={icons.trash}
        title={t("storage.deleteAll")}
        disabled={items.length === 0}
        onPress={askToDelete}
      />
      <Hint>{t(items.length === 0 ? "storage.nothing" : "storage.hint")}</Hint>
    </Sheet>
  );
}

const local = StyleSheet.create({ total: { alignItems: "center", gap: 4, paddingVertical: 24 } });
