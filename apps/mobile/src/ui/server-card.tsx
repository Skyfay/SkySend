/** The server in use, how much of its daily limit it still has, and the way to another one. */
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import type { QuotaStatus } from "@skysend/transfer";
import { formatBytes, hostOf, timeLeft } from "@/lib/format";
import { Card, Icon, icons, styles, Txt } from "./index";
import { ServerSign, useAbout, useInstances } from "./servers";
import { isIOS, useColors } from "./theme";
import { useNow } from "./use-now";

export function ServerCard({
  server,
  quota = null,
  label,
  disabled = false,
}: {
  server: string;
  /** Null for a server without a limit, and where the limit does not matter. */
  quota?: QuotaStatus | null;
  /** What it is used for, where the page does not say it. */
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  useInstances();
  const about = useAbout()(server);
  const over = quota !== null && quota.remaining <= 0;
  const left =
    quota &&
    (over ? t("quota.exceeded") : t("quota.remaining", { size: formatBytes(quota.remaining) }));
  const detail = left ?? about;
  const host = hostOf(server);
  return (
    <Card>
      <Pressable
        onPress={() => router.push("/server")}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`${t("server.switch")}, ${host}`}
        accessibilityValue={{ text: detail }}
        android_ripple={{ color: colors.control }}
        style={({ pressed }) => [
          styles.item,
          pressed && isIOS && { backgroundColor: colors.control },
        ]}
      >
        <ServerSign url={server} />
        <View style={styles.grow}>
          {label && (
            <Txt kind="label" color="muted">
              {label}
            </Txt>
          )}
          {/* The end of an address says as much as its start. */}
          <Txt lines={1} cut="middle">
            {host}
          </Txt>
          <Txt kind="label" color={over ? "danger" : "muted"} lines={2}>
            {detail}
          </Txt>
          {quota && <Used quota={quota} />}
        </View>
        <View style={styles.after}>
          <Icon name={icons.choose} size={16} color={colors.muted} />
        </View>
      </Pressable>
    </Card>
  );
}

/** What was used of the limit, and when it starts anew. */
function Used({ quota: { used, limit, remaining, resetsAt } }: { quota: QuotaStatus }) {
  const { t } = useTranslation();
  const colors = useColors();
  const now = useNow(30_000);
  const time = resetsAt && timeLeft(resetsAt, now);
  return (
    <View style={local.used}>
      <View style={[local.track, { backgroundColor: colors.control }]}>
        <View
          style={{
            height: "100%",
            width: `${Math.min(100, (used / limit) * 100)}%`,
            backgroundColor: remaining <= 0 ? colors.danger : colors.accent,
          }}
        />
      </View>
      <View style={local.line}>
        <Txt kind="small" color="muted">
          {`${formatBytes(used)} / ${formatBytes(limit)}`}
        </Txt>
        {time && (
          <Txt kind="small" color="muted">
            {t("quota.resetsIn", { time })}
          </Txt>
        )}
      </View>
    </View>
  );
}

const local = StyleSheet.create({
  used: { gap: 6, marginTop: 8 },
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
