import { useLocales } from "expo-localization";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { useColorScheme } from "react-native";
import { KeyboardProvider } from "react-native-keyboard-controller";
import i18n, { pickLanguage } from "@/i18n";
import { clearPicked } from "@/lib/files";
import { loadLinks } from "@/lib/links";
import { watchNetwork } from "@/lib/network";
import { loadReceived } from "@/lib/received";
import { settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { isIOS, useColors } from "@/ui/theme";

export default function RootLayout() {
  const { t } = useTranslation();
  const dark = useColorScheme() === "dark";
  const colors = useColors();
  const chosen = useStore(settings).server !== null;
  const language = pickLanguage(useLocales());
  const base = dark ? DarkTheme : DefaultTheme;

  useEffect(() => {
    clearPicked();
    loadReceived();
    void loadLinks();
    return watchNetwork();
  }, []);

  // Android can change the language while the app runs, iOS starts the app again.
  useEffect(() => {
    if (i18n.language !== language) void i18n.changeLanguage(language);
  }, [language]);

  const sheet: ComponentProps<typeof Stack.Screen>["options"] = {
    presentation: "formSheet",
    headerShown: false,
    sheetGrabberVisible: true,
    ...(isIOS ? {} : { sheetCornerRadius: 28 }),
    sheetAllowedDetents: [0.9],
    contentStyle: { backgroundColor: colors.card },
  };

  return (
    <ThemeProvider
      value={{
        ...base,
        colors: {
          ...base.colors,
          primary: colors.accentText,
          background: colors.page,
          card: colors.card,
          text: colors.text,
          border: colors.line,
        },
      }}
    >
      <KeyboardProvider>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Protected guard={!chosen}>
            <Stack.Screen name="welcome" />
          </Stack.Protected>
          <Stack.Protected guard={chosen}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="transfer" options={sheet} />
            <Stack.Screen name="link/[id]" options={sheet} />
            <Stack.Screen
              name="server"
              options={{ presentation: "modal", headerShown: true, title: t("server.title") }}
            />
          </Stack.Protected>
        </Stack>
      </KeyboardProvider>
      <StatusBar style="auto" />
    </ThemeProvider>
  );
}
