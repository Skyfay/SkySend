/** The running transfer in one line above the tab bar. A tap opens its sheet. */
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { askToCancel, closeJob, job } from "@/lib/job";
import { useStore } from "@/lib/store";
import { Icon, IconButton, icons, styles, Txt } from "./index";
import { GUTTER, isIOS, useColors } from "./theme";

export function TransferTile() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const current = useStore(job);
  if (!current) return null;
  const { kind, phase, title, loaded, total } = current;
  const done = phase === "done";
  const part = done || phase === "finishing" ? 1 : total > 0 ? Math.min(loaded / total, 1) : 0;
  const percent = (Math.floor(part * 100) / 100).toLocaleString(i18n.language, {
    style: "percent",
  });
  const text = done ? t(kind === "send" ? "link.ready" : "receive.done") : percent;
  return (
    <View style={local.tile}>
      <Pressable
        onPress={() => router.push("/transfer")}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${text}`}
        style={({ pressed }) => [local.main, pressed && styles.pressed]}
      >
        <Icon
          name={done ? icons.check : kind === "send" ? icons.send : icons.receive}
          size={20}
          color={colors.accentText}
        />
        <View style={local.text}>
          <View style={local.line}>
            <Txt kind="label" lines={1} style={local.title}>
              {title}
            </Txt>
            <Txt kind="label" color={done ? "accentText" : "muted"} style={local.percent}>
              {text}
            </Txt>
          </View>
          {!done && (
            <View style={[local.track, { backgroundColor: colors.line }]}>
              <View
                style={[local.bar, { backgroundColor: colors.accent, width: `${part * 100}%` }]}
              />
            </View>
          )}
        </View>
      </Pressable>
      <IconButton
        icon={icons.remove}
        label={t(done ? "common.close" : "common.cancel")}
        onPress={done ? closeJob : askToCancel}
      />
    </View>
  );
}

/** The height of the tab bar without the space for gestures below it. */
const TAB_BAR = isIOS ? 49 : 80;

/** The tile where the tab bar has no place for it: Android, and iOS before 26. */
export function FloatingTransferTile() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  if (!useStore(job)) return null;
  return (
    <View
      pointerEvents="box-none"
      style={[
        local.place,
        {
          bottom: insets.bottom + TAB_BAR + 10,
          left: insets.left + GUTTER,
          right: insets.right + GUTTER,
        },
      ]}
    >
      <View style={[styles.column, local.floating, { backgroundColor: colors.control }]}>
        <TransferTile />
      </View>
    </View>
  );
}

const local = StyleSheet.create({
  tile: { flex: 1, flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 4 },
  main: { flex: 1, height: "100%", flexDirection: "row", alignItems: "center", gap: 12 },
  text: { flex: 1, gap: 5 },
  line: { flexDirection: "row", gap: 8 },
  title: { flex: 1, fontWeight: "600" },
  percent: { fontVariant: ["tabular-nums"] },
  track: { height: 4, borderRadius: 2, overflow: "hidden" },
  bar: { height: 4, borderRadius: 2 },
  place: { position: "absolute" },
  floating: {
    height: 56,
    borderRadius: 28,
    elevation: 6,
    shadowColor: "#000000",
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
});
