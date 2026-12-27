/** The colors of the app, derived from the one color an instance sets. */
import { deriveAccent, parseHex, type AccentShades } from "@web/accent";

/** The page is the ground, and what lies on it is tinted. In a sheet it is the other way round. */
const light = {
  page: "#ffffff",
  card: "#f2f3f6",
  /** What floats above the page. */
  raised: "#ffffff",
  text: "#0b0d17",
  muted: "#555a6e",
  line: "#e2e4ec",
  fill: "#e0e3ec",
  danger: "#b91c1c",
  warning: "#854d0e",
  warningSoft: "#fdf0d5",
  /** Digits and symbols of a password, so nobody reads a zero as an O. */
  digit: "#1d5fae",
  symbol: "#b4400f",
};

const dark: typeof light = {
  page: "#0b0c0f",
  card: "#1a1c21",
  raised: "#24272e",
  text: "#f4f5fa",
  muted: "#a3a7b8",
  line: "#262833",
  fill: "#2b2e36",
  danger: "#f87171",
  warning: "#fbbf24",
  warningSoft: "#332610",
  digit: "#8ab8f5",
  symbol: "#f2a07b",
};

/**
 * Fills are the color as it reads on white, so white text reads on them as well. In the dark they
 * are the color as the instance set it.
 */
const accents = (shades: AccentShades, mode: "light" | "dark") => ({
  accent: mode === "light" ? shades.text : shades.base,
  onAccent: mode === "light" ? "#ffffff" : shades.foreground,
  /** The same color for text and icons, dark or light enough to read. */
  accentText: shades.text,
  soft: shades.soft,
});

/** The large tile of the start page, always deep enough for the white text on it. */
function tileOf(fill: string, mode: "light" | "dark"): { tile: string } {
  if (mode === "light") return { tile: fill };
  const channels = parseHex(fill).map((c) => Math.round(c * 0.65));
  return { tile: `#${channels.map((c) => c.toString(16).padStart(2, "0")).join("")}` };
}

export type Colors = typeof light & ReturnType<typeof accents> & ReturnType<typeof tileOf>;
export type Palettes = Record<"light" | "dark" | "lightSheet" | "darkSheet", Colors>;

/** The color of an instance as the app takes it, null for SkySend green. It comes from outside. */
export function instanceColor(color: string | null | undefined): string | null {
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : null;
}

/** One entry per color seen, since every component asks for the colors on every render. */
const known = new Map<string | null, Palettes>();

export function palettesFor(color: string | null): Palettes {
  let palettes = known.get(color);
  if (!palettes) {
    const accent = deriveAccent(color);
    const onPage = {
      ...light,
      ...accents(accent.light, "light"),
      ...tileOf(accent.light.text, "light"),
    };
    const inDark = {
      ...dark,
      ...accents(accent.dark, "dark"),
      ...tileOf(accent.light.text, "dark"),
    };
    palettes = {
      light: onPage,
      dark: inDark,
      lightSheet: { ...onPage, page: light.card, card: light.page },
      darkSheet: { ...inDark, page: dark.card, card: "#262a32", fill: "#363a44" },
    };
    known.set(color, palettes);
  }
  return palettes;
}
