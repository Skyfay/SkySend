import { useRouter } from "expo-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { formatBytes, formatSpan } from "@/lib/format";
import { cancelJob, closeJob, job, type Job } from "@/lib/job";
import { useStore } from "@/lib/store";
import { Button, Hint, Sheet, Txt } from "@/ui";
import { LinkDetails } from "@/ui/link-details";
import { ReceivedFiles } from "@/ui/received";
import { useColors } from "@/ui/theme";

/**
 * The sheet of the running transfer. It turns into its result in place. Pulled down, the transfer
 * goes on in the tile above the tabs.
 */
export default function Transfer() {
  const { t } = useTranslation();
  const router = useRouter();
  const current = useStore(job);
  const close = () => {
    if (router.canGoBack()) router.back();
  };

  useEffect(() => {
    if (!current && router.canGoBack()) router.back();
  }, [current, router]);
  // A result that was seen needs no tile.
  useEffect(() => closeJob, []);

  if (!current) return null;
  const title =
    current.phase === "done"
      ? t(current.kind === "send" ? "link.ready" : "receive.done")
      : t(current.kind === "send" ? "transfer.sending" : "transfer.receiving");

  return (
    <Sheet title={title}>
      {current.phase !== "done" ? (
        <Progress current={current} />
      ) : current.link ? (
        <LinkDetails link={current.link} />
      ) : (
        current.received && <ReceivedFiles item={current.received} onDeleted={close} />
      )}
      {current.phase === "done" ? (
        <Button kind="plain" title={t("common.close")} onPress={close} />
      ) : (
        <>
          <Button kind="plain" title={t("common.cancel")} onPress={cancelJob} />
          <Hint>{t(current.kind === "send" ? "transfer.keepOpen" : "transfer.background")}</Hint>
        </>
      )}
    </Sheet>
  );
}

function Progress({ current }: { current: Job }) {
  const { t, i18n } = useTranslation();
  const colors = useColors();
  const { phase, loaded, total, speed } = current;
  const part = phase === "finishing" ? 1 : total > 0 ? Math.min(loaded / total, 1) : 0;
  const seconds = speed > 0 ? Math.ceil((total - loaded) / speed) : 0;
  const status =
    phase === "preparing"
      ? t("transfer.preparing")
      : phase === "finishing"
        ? t(current.kind === "send" ? "transfer.saving" : "transfer.decrypting")
        : seconds > 0
          ? t("transfer.left", {
              time: formatSpan(seconds > 90 ? Math.round(seconds / 60) * 60 : seconds),
            })
          : "";
  return (
    <View style={{ gap: 16 }}>
      <Txt lines={1} color="muted">
        {current.title}
      </Txt>
      <View style={styles.between}>
        <Txt style={styles.percent}>
          {(Math.floor(part * 100) / 100).toLocaleString(i18n.language, { style: "percent" })}
        </Txt>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 100, now: Math.floor(part * 100) }}
        style={[styles.track, { backgroundColor: colors.fill }]}
      >
        <View style={[styles.bar, { backgroundColor: colors.accent, width: `${part * 100}%` }]} />
      </View>
      <View style={styles.between}>
        <Txt kind="label" color="muted" style={styles.numbers}>
          {t("transfer.of", { loaded: formatBytes(loaded), total: formatBytes(total) })}
        </Txt>
        <Txt kind="label" color="muted" style={styles.numbers}>
          {speed > 0 && phase === "moving" ? t("transfer.speed", { size: formatBytes(speed) }) : ""}
        </Txt>
      </View>
      <Txt kind="label" color="muted">
        {status || " "}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  percent: { fontSize: 56, lineHeight: 64, fontWeight: "700", fontVariant: ["tabular-nums"] },
  numbers: { fontVariant: ["tabular-nums"] },
  track: { height: 10, borderRadius: 5, overflow: "hidden" },
  bar: { height: 10, borderRadius: 5 },
});
