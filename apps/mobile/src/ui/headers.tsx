/** The headers of the stacks, made of what the system offers. */
import type { NativeStackNavigationOptions } from "expo-router";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet } from "react-native";
import { hostOf } from "@/lib/format";
import { settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { Icon, icons, Pill, styles, TextButton, Txt } from "./index";
import { isIOS, useColors, type Colors } from "./theme";

/** The server in use. A tap chooses another one. */
export function ServerPill() {
  const { t } = useTranslation();
  const router = useRouter();
  const colors = useColors();
  const { server } = useStore(settings);
  if (!server) return null;
  return (
    <Pressable
      onPress={() => router.push("/server")}
      accessibilityRole="button"
      accessibilityLabel={`${t("send.chooseServer")}, ${hostOf(server)}`}
      style={({ pressed }) => [
        local.server,
        // iOS puts the button on glass of its own.
        !isIOS && { backgroundColor: colors.card },
        pressed && styles.pressed,
      ]}
    >
      <Txt kind="label" lines={1} style={local.host}>
        {hostOf(server)}
      </Txt>
      <Icon name={icons.down} size={14} color={colors.text} />
    </Pressable>
  );
}

/** What every header of the app has in common. */
export const headerOptions = (colors: Colors): NativeStackNavigationOptions => ({
  contentStyle: { backgroundColor: colors.page },
  headerShadowVisible: false,
  headerTintColor: colors.text,
  headerBackButtonDisplayMode: "minimal",
  ...(isIOS ? {} : { headerStyle: { backgroundColor: colors.page } }),
});

/** The button at the end of the header. The one that leads on is prominent. */
export function headerButton(
  colors: Colors,
  label: string,
  onPress: () => void,
  { disabled = false, prominent = true } = {},
): NativeStackNavigationOptions {
  if (!isIOS) {
    return {
      headerRight: () =>
        prominent ? (
          <Pill title={label} onPress={onPress} disabled={disabled} />
        ) : (
          <TextButton title={label} onPress={onPress} />
        ),
    };
  }
  return {
    unstable_headerRightItems: () => [
      {
        type: "button",
        label,
        onPress,
        disabled,
        ...(prominent ? { variant: "prominent", tintColor: colors.accent } : {}),
      },
    ],
  };
}

const local = StyleSheet.create({
  server: {
    minHeight: 40,
    maxWidth: 230,
    borderRadius: 20,
    paddingLeft: 14,
    paddingRight: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  host: { fontWeight: "600", flexShrink: 1 },
});
