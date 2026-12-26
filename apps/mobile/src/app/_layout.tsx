import "@/i18n";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { useColorScheme } from "react-native";
import { clearLeftovers } from "@/lib/files";
import { loadLinks } from "@/lib/links";
import { isIOS, palettes } from "@/ui/theme";

export default function RootLayout() {
  const { t } = useTranslation();
  const dark = useColorScheme() === "dark";
  const colors = dark ? palettes.dark : palettes.light;
  const base = dark ? DarkTheme : DefaultTheme;

  useEffect(() => {
    clearLeftovers();
    void loadLinks();
  }, []);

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
          primary: colors.accent,
          background: colors.page,
          card: colors.card,
          text: colors.text,
          border: colors.line,
        },
      }}
    >
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="transfer" options={sheet} />
        <Stack.Screen name="link/[id]" options={sheet} />
        <Stack.Screen
          name="server"
          options={{ presentation: "modal", headerShown: true, title: t("server.title") }}
        />
      </Stack>
      <StatusBar style="auto" />
    </ThemeProvider>
  );
}
