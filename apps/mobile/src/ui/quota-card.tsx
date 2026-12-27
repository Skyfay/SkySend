/** How much of its daily limit a server still has for this network. */
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import type { QuotaStatus } from "@skysend/transfer";
import { formatBytes, timeLeft } from "@/lib/format";
import { Card, Txt } from "./index";
import { useColors } from "./theme";
import { useNow } from "./use-now";

export function QuotaCard({ quota }: { quota: QuotaStatus }) {
  const { t } = useTranslation();
  const colors = useColors();
  const now = useNow(30_000);
  const { used, limit, remaining, resetsAt } = quota;
  const over = remaining <= 0;
  const time = resetsAt && timeLeft(resetsAt, now);
  return (
    <Card style={local.card}>
      <View accessible style={local.lines}>
        <View style={local.line}>
          <Txt kind="label">{t("quota.title")}</Txt>
          <Txt kind="label" color="muted">
            {`${formatBytes(used)} / ${formatBytes(limit)}`}
          </Txt>
        </View>
        <View style={[local.track, { backgroundColor: colors.control }]}>
          <View
            style={{
              height: "100%",
              width: `${Math.min(100, (used / limit) * 100)}%`,
              backgroundColor: over ? colors.danger : colors.accent,
            }}
          />
        </View>
        <View style={local.line}>
          <Txt kind="small" color={over ? "danger" : "muted"}>
            {over ? t("quota.exceeded") : t("quota.remaining", { size: formatBytes(remaining) })}
          </Txt>
          {time && (
            <Txt kind="small" color="muted">
              {t("quota.resetsIn", { time })}
            </Txt>
          )}
        </View>
      </View>
    </Card>
  );
}

const local = StyleSheet.create({
  card: { paddingHorizontal: 16, paddingVertical: 12 },
  lines: { gap: 8 },
  // With large letters or on a narrow screen the second text goes below the first one.
  line: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    columnGap: 12,
    rowGap: 2,
  },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
});
