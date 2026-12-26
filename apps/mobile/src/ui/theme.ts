import { Platform, useColorScheme } from "react-native";

/** The Aurora theme of the web app, without its transparency. */
const light = {
  page: "#eef0f6",
  card: "#ffffff",
  text: "#0b0d17",
  muted: "#555a6e",
  line: "#e2e4ec",
  accent: "#207f62",
  onAccent: "#ffffff",
  soft: "#dff1eb",
  fill: "#e0e3ec",
  danger: "#b91c1c",
};

const dark: typeof light = {
  page: "#06070c",
  card: "#14151d",
  text: "#f4f5fa",
  muted: "#a3a7b8",
  line: "#262833",
  accent: "#46c89d",
  onAccent: "#000000",
  soft: "#12342a",
  fill: "#23252f",
  danger: "#f87171",
};

export type Colors = typeof light;

export const palettes = { light, dark };

export function useColors(): Colors {
  return useColorScheme() === "dark" ? dark : light;
}

export const isIOS = Platform.OS === "ios";

/** Space at the sides of every screen. */
export const GUTTER = 16;
