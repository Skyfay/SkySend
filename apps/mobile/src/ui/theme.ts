import { createContext, use } from "react";
import { Platform, useColorScheme } from "react-native";
import { palettesFor, type Colors } from "@/lib/palette";
import { colorOf, settings } from "@/lib/settings";
import { useStore } from "@/lib/store";

export type { Colors };

/** Set inside a sheet. Dark has no shadow, so a sheet needs a lighter ground than its page. */
export const Raised = createContext(false);

/** SkySend green, or the color of the chosen instance. */
export function useColors(): Colors {
  const palettes = palettesFor(colorOf(useStore(settings)));
  const raised = use(Raised);
  if (useColorScheme() !== "dark") return palettes.light;
  const { dark } = palettes;
  return raised ? { ...dark, page: dark.card, card: dark.fill } : dark;
}

export const isIOS = Platform.OS === "ios";

/** Space at the sides of every screen. */
export const GUTTER = 16;

/** The font for code and keys. */
export const MONO = isIOS ? "Menlo" : "monospace";
