import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { goesOnInBackground } from "@/lib/background";
import { formatBytes, formatSpan } from "@/lib/format";
import { cancelJob, closeJob, job, type Job } from "@/lib/job";
import { useStore } from "@/lib/store";
import { Button, Hint, Txt } from "@/ui";
import { LinkSheet } from "@/ui/link-sheet";
import { Sheet } from "@/ui/page";
import { DownloadSheet } from "@/ui/received";
import { useColors } from "@/ui/theme";

/**
 * The sheet of the running transfer. It turns into its result in place. Pulled down, the transfer
 * goes on in the tile above the tabs.
 */
export default function Transfer() {
  const { t } = useTranslation();
  const router = useRouter();
  const latest = useStore(job);
  // Stays in place while the sheet closes, also when its result was just deleted.
  const [current, setCurrent] = useState(latest);
  if (latest && latest !== current) setCurrent(latest);
  const close = () => {
    if (router.canGoBack()) router.back();
  };

  // Whoever deletes a result closes the sheet as well.
  const stopped = !latest && current?.phase !== "done";
  useEffect(() => {
    if (stopped && router.canGoBack()) router.back();
  }, [stopped, router]);
  // A result that was seen needs no tile.
  useEffect(() => closeJob, []);

  if (!current) return null;
  if (current.phase === "done" && current.link) return <LinkSheet link={current.link} fresh />;
  if (current.phase === "done" && current.received) {
    return <DownloadSheet item={current.received} onDeleted={close} />;
  }
  const hint =
    current.kind === "receive"
      ? "transfer.background"
      : goesOnInBackground
        ? "transfer.backgroundSend"
        : "transfer.keepOpen";
  return (
    <Sheet title={t(current.kind === "send" ? "transfer.sending" : "transfer.receiving")}>
      <Progress current={current} />
      <Button kind="plain" title={t("common.cancel")} onPress={cancelJob} />
      <Hint>{t(hint)}</Hint>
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
        style={[styles.track, { backgroundColor: colors.control }]}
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
