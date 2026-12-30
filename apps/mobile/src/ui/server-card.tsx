/** The server in use, how much of its daily limit is used, and the way to another one. */
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import type { QuotaStatus } from "@skysend/transfer";
import { formatBytes, hostOf, timeLeft } from "@/lib/format";
import { Card, Icon, icons, styles, Txt } from "./index";
import { ServerSign, useAbout, useInstances } from "./servers";
import { isIOS, useColors } from "./theme";
import { useNow } from "./use-now";

/** From this part of the limit on the numbers stand out. */
const NEARLY = 0.9;

export function ServerCard({
  server,
  quota = null,
  label,
  disabled = false,
}: {
  server: string;
  /** Null for a server without a limit, and where the limit does not matter. */
  quota?: QuotaStatus | null;
  /** What it is used for, where the page does not say it. Without one the row is flat. */
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  useInstances();
  const about = useAbout()(server);
  const now = useNow(30_000);
  const host = hostOf(server);
  const amount = quota && `${formatBytes(quota.used)} / ${formatBytes(quota.limit)}`;
  const time = quota?.resetsAt && timeLeft(quota.resetsAt, now);
  const resets = time ? t("quota.resetsIn", { time }) : null;
  const over = quota !== null && quota.remaining <= 0;
  const value = quota ? [over ? t("quota.exceeded") : amount, resets] : [about];
  return (
    <Card>
      <Pressable
        onPress={() => router.push("/server")}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`${t("server.switch")}, ${host}`}
        accessibilityValue={{ text: value.filter(Boolean).join(", ") }}
        android_ripple={{ color: colors.control }}
        style={({ pressed }) => [
          styles.item,
          !label && local.flat,
          pressed && isIOS && { backgroundColor: colors.control },
        ]}
      >
        <ServerSign url={server} small={!label} />
        <View style={styles.grow}>
          {label && (
            <Txt kind="label" color="muted">
              {label}
            </Txt>
          )}
          {!quota ? (
            <>
              <Host>{host}</Host>
              <Txt kind="label" color="muted" lines={2}>
                {about}
              </Txt>
            </>
          ) : over ? (
            <>
              <Line start={<Host>{host}</Host>} end={resets} />
              <Txt kind="label" color="danger">
                {t("quota.exceeded")}
              </Txt>
            </>
          ) : (
            <>
              <Line
                start={<Host>{host}</Host>}
                end={amount}
                warning={quota.used >= quota.limit * NEARLY}
              />
              <Line start={<Bar quota={quota} />} end={resets} />
            </>
          )}
        </View>
        <View style={styles.after}>
          <Icon name={icons.choose} size={16} color={colors.muted} />
        </View>
      </Pressable>
    </Card>
  );
}

/** The end of an address says as much as its start. */
function Host({ children }: { children: string }) {
  return (
    <Txt lines={1} cut="middle">
      {children}
    </Txt>
  );
}

/** Something with a few words behind it, which go below it with large letters. */
function Line({
  start,
  end,
  warning = false,
}: {
  start: ReactNode;
  end: string | null;
  warning?: boolean;
}) {
  const large = useWindowDimensions().fontScale > 1.2;
  return (
    <View style={large ? local.stacked : local.line}>
      <View style={!large && styles.grow}>{start}</View>
      {end && (
        <Txt kind="small" color={warning ? "warning" : "muted"}>
          {end}
        </Txt>
      )}
    </View>
  );
}

/** How much of the limit is used. */
export function Bar({ quota: { used, limit } }: { quota: QuotaStatus }) {
  const colors = useColors();
  const part = limit > 0 ? Math.min(1, used / limit) : 1;
  const color = part >= 1 ? "danger" : part >= NEARLY ? "warning" : "accent";
  return (
    <View style={[local.track, { backgroundColor: colors.control }]}>
      <View
        style={[
          local.used,
          { width: `${part * 100}%`, minWidth: used > 0 ? 6 : 0, backgroundColor: colors[color] },
        ]}
      />
    </View>
  );
}

const local = StyleSheet.create({
  // The corners of the sign and of the card have the same center.
  flat: { minHeight: 64, gap: 12 },
  line: { flexDirection: "row", alignItems: "center", gap: 10 },
  stacked: { gap: 4, marginBottom: 4 },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  used: { height: "100%", borderRadius: 3 },
});
