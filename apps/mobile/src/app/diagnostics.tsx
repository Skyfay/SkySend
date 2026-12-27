import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import { deleteLog, log, LOG_DAYS } from "@/lib/diagnostics";
import { useStore } from "@/lib/store";
import { currentLog, shareLog } from "@/lib/support";
import { Button, Card, Hint, icons, styles, Txt } from "@/ui";
import { Sheet } from "@/ui/page";

/** The diagnostic log, word for word as it is handed on. */
export default function Diagnostics() {
  const { t } = useTranslation();
  const empty = useStore(log).length === 0;
  return (
    <Sheet title={t("log.title")}>
      <Hint>{t("log.about", { days: LOG_DAYS })}</Hint>
      <Button
        icon={icons.share}
        title={t("log.share")}
        disabled={empty}
        onPress={() => void shareLog()}
      />
      <Card style={styles.padded}>
        <Txt
          kind="small"
          style={{ fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }) }}
        >
          {currentLog()}
        </Txt>
      </Card>
      <Button
        kind="danger"
        icon={icons.trash}
        title={t("log.delete")}
        disabled={empty}
        onPress={deleteLog}
      />
    </Sheet>
  );
}
