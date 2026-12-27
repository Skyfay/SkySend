import { Platform, useColorScheme } from "react-native";
import { palettesFor, type Colors } from "@/lib/palette";
import { colorOf, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";

export type { Colors };

/** SkySend green, or the color of the chosen instance. */
export function useColors(): Colors {
  const palettes = palettesFor(colorOf(useStore(settings)));
  return palettes[useColorScheme() === "dark" ? "dark" : "light"];
}

export const isIOS = Platform.OS === "ios";

/** Whether the tab bar of the system has a place for the running transfer above it. */
export const hasAccessory = isIOS && Number.parseInt(String(Platform.Version), 10) >= 26;

/** Space at the sides of every screen. */
export const GUTTER = 16;

/** The font for code and keys. */
export const MONO = isIOS ? "Menlo" : "monospace";
