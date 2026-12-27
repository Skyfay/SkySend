import { createContext, use } from "react";
import { Platform, useColorScheme } from "react-native";
import { palettesFor, type Colors } from "@/lib/palette";
import { colorOf, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";

export type { Colors };

/** Set inside a sheet, whose ground is tinted and whose cards stand out from it. */
export const Raised = createContext(false);

/** SkySend green, or the color of the chosen instance. */
export function useColors(inSheet?: boolean): Colors {
  const palettes = palettesFor(colorOf(useStore(settings)));
  const around = use(Raised);
  const raised = inSheet ?? around;
  const dark = useColorScheme() === "dark";
  return palettes[dark ? (raised ? "darkSheet" : "dark") : raised ? "lightSheet" : "light"];
}

export const isIOS = Platform.OS === "ios";

/** Whether the tab bar of the system has a place for the running transfer above it. */
export const hasAccessory = isIOS && Number.parseInt(String(Platform.Version), 10) >= 26;

/** Space at the sides of every screen. */
export const GUTTER = 16;

/** The font for code and keys. */
export const MONO = isIOS ? "Menlo" : "monospace";
