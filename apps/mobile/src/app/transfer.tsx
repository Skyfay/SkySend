import { useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Alert, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatBytes, formatSpan } from "@/lib/format";
import { cancelJob, job, type Job } from "@/lib/job";
import { useStore } from "@/lib/store";
import { Button, Hint, icons, Txt } from "@/ui";
import { LinkDetails } from "@/ui/link-details";
import { useColors } from "@/ui/theme";
import type { File } from "expo-file-system";

/** The sheet of the running transfer. It turns into its result in place. */
export default function Transfer() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const current = useStore(job);
  const close = () => {
    if (router.canGoBack()) router.back();
  };

  useEffect(() => {
    if (!current && router.canGoBack()) router.back();
  }, [current, router]);
  // Closing the sheet, by its button or by pulling it down, stops a transfer that still runs.
  useEffect(() => () => cancelJob(), []);

  if (!current) return null;
  const title =
    current.phase === "failed"
      ? t("transfer.failed")
      : current.phase === "done"
        ? t(current.kind === "send" ? "link.ready" : "receive.done")
        : t(current.kind === "send" ? "transfer.sending" : "transfer.receiving");

  return (
    <ScrollView contentContainerStyle={[styles.sheet, { paddingBottom: insets.bottom + 24 }]}>
      <Txt kind="title" heading>
        {title}
      </Txt>
      {current.phase === "failed" ? (
        <Txt color="muted">{current.problem}</Txt>
      ) : current.phase !== "done" ? (
        <Progress current={current} />
      ) : current.link ? (
        <LinkDetails link={current.link} />
      ) : (
        current.file && <Received file={current.file} />
      )}
      {current.phase === "done" || current.phase === "failed" ? (
        <Button kind="plain" title={t("common.close")} onPress={close} />
      ) : (
        <>
          <Button kind="plain" title={t("common.cancel")} onPress={close} />
          <Hint>{t(current.kind === "send" ? "transfer.keepOpen" : "transfer.background")}</Hint>
        </>
      )}
    </ScrollView>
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

function Received({ file }: { file: File }) {
  const { t } = useTranslation();
  const attempt = (action: () => Promise<unknown>) => () => {
    action().catch(() => Alert.alert(t("transfer.failed"), t("receive.cannotOpen")));
  };
  return (
    <View style={{ gap: 16 }}>
      <Txt color="muted">
        {file.name}, {formatBytes(file.size)}
      </Txt>
      <View style={{ gap: 10 }}>
        <Button
          title={t("receive.save")}
          icon={icons.share}
          onPress={attempt(() => Sharing.shareAsync(file.uri))}
        />
        <Button
          kind="plain"
          title={t("receive.preview")}
          icon={icons.open}
          onPress={attempt(() => file.preview())}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { padding: 20, paddingTop: 28, gap: 16 },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  percent: { fontSize: 56, lineHeight: 64, fontWeight: "700", fontVariant: ["tabular-nums"] },
  numbers: { fontVariant: ["tabular-nums"] },
  track: { height: 10, borderRadius: 5, overflow: "hidden" },
  bar: { height: 10, borderRadius: 5 },
});
