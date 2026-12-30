import { useLocales } from "expo-localization";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, type ComponentProps } from "react";
import { AppState, useColorScheme } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import i18n, { pickLanguage } from "@/i18n";
import { record, startLog } from "@/lib/diagnostics";
import { clearPicked } from "@/lib/files";
import { sharedPage, takeShared } from "@/lib/incoming";
import { arrivedLink } from "@/lib/link-intent";
import { linksProblem, loadLinks } from "@/lib/links";
import { watchNetwork } from "@/lib/network";
import { opened } from "@/lib/opened";
import { watchCrashes } from "@/lib/problems";
import { loadReceived } from "@/lib/received";
import { settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { isIOS, useColors } from "@/ui/theme";

// Before the first screen, so an error there is in the log as well.
startLog();
watchCrashes();

export default function RootLayout() {
  const dark = useColorScheme() === "dark";
  const colors = useColors();
  const chosen = useStore(settings).server !== null;
  const language = pickLanguage(useLocales());
  const base = dark ? DarkTheme : DefaultTheme;
  const router = useRouter();
  const shared = useStore(sharedPage);
  const arrived = useStore(arrivedLink);

  useEffect(() => {
    clearPicked();
    loadReceived();
    void loadLinks();
    void takeShared();
    // The keychain is locked with the device, so the list may only open once someone is there.
    const active = AppState.addEventListener("change", (state) => {
      if (state !== "inactive") {
        record({ event: "app", state: state === "active" ? "active" : "background" });
      }
      if (state !== "active") return;
      if (linksProblem.get() === "waiting") void loadLinks();
      void takeShared();
    });
    const stopNetwork = watchNetwork();
    return () => {
      active.remove();
      stopNetwork();
    };
  }, []);

  // Without a server the pages are not there yet, so it waits until one is chosen.
  useEffect(() => {
    if (!chosen || !shared) return;
    sharedPage.set(null);
    if (router.canDismiss()) router.dismissAll();
    router.push(shared);
  }, [chosen, shared, router]);

  // Opening a link needs no server of one's own, so this does not wait.
  useEffect(() => {
    if (arrived === null) return;
    arrivedLink.set(null);
    opened.set({ kind: "arrived", url: arrived });
    if (router.canDismiss()) router.dismissAll();
    router.push("/open");
  }, [arrived, router]);

  // Android can change the language while the app runs, iOS starts the app again.
  useEffect(() => {
    if (i18n.language !== language) void i18n.changeLanguage(language);
  }, [language]);

  type Options = ComponentProps<typeof Stack.Screen>["options"];
  const sheet = {
    presentation: "formSheet",
    headerShown: false,
    // Every sheet has a button to close it, and pulling it down does the same.
    sheetGrabberVisible: false,
    ...(isIOS ? {} : { sheetCornerRadius: 28 }),
    sheetAllowedDetents: [0.92],
    contentStyle: { backgroundColor: colors.groundBottom },
  } satisfies Options;
  /** A sheet with little in it. It grows when someone pulls it up. */
  const small = { ...sheet, sheetAllowedDetents: [0.66, 0.92] } satisfies Options;

  return (
    <ThemeProvider
      value={{
        ...base,
        colors: {
          ...base.colors,
          primary: colors.accentText,
          background: colors.groundBottom,
          card: colors.solid,
          text: colors.text,
          border: colors.line,
        },
      }}
    >
      {/* Dragging in a note needs it, the stack of the system brings none. */}
      <GestureHandlerRootView>
        <KeyboardProvider>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.groundBottom },
            }}
          >
            {/* Without a name the router takes the first open page of the alphabet. */}
            <Stack.Protected guard={!chosen} redirectTo={{ name: "(tabs)" }}>
              <Stack.Screen name="welcome" />
            </Stack.Protected>
            <Stack.Protected guard={chosen} redirectTo={{ name: "welcome" }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="intro" />
              <Stack.Screen name="files" />
              <Stack.Screen name="folder" />
              <Stack.Screen name="note" />
              <Stack.Screen name="downloads" />
              <Stack.Screen name="enter-link" />
              <Stack.Screen name="enter-code" />
              <Stack.Screen name="link/[id]" options={sheet} />
              <Stack.Screen name="server" options={sheet} />
              <Stack.Screen name="link-defaults" options={sheet} />
              <Stack.Screen name="storage" options={small} />
              <Stack.Screen name="diagnostics" options={sheet} />
              <Stack.Screen name="send-options" options={small} />
              <Stack.Screen name="note-add" options={sheet} />
              <Stack.Screen name="note-name" options={small} />
              <Stack.Screen name="note-field" options={small} />
              <Stack.Screen name="note-password" options={sheet} />
              <Stack.Screen name="note-key" options={sheet} />
              <Stack.Screen name="note-key-part" options={small} />
            </Stack.Protected>
            {/* What a link needs, also before there is a server. */}
            <Stack.Screen name="open" />
            <Stack.Screen name="transfer" options={sheet} />
            <Stack.Screen name="download/[id]" options={sheet} />
            {/* The start page opens them as well, before there is a server. */}
            <Stack.Screen name="server-community" options={sheet} />
            <Stack.Screen name="server-official" options={sheet} />
            <Stack.Screen name="server-own" options={sheet} />
            <Stack.Screen name="server-info" options={sheet} />
          </Stack>
        </KeyboardProvider>
      </GestureHandlerRootView>
      <StatusBar style="auto" />
    </ThemeProvider>
  );
}
