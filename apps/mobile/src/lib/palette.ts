/** The colors of the app, derived from the one color an instance sets. */
import { deriveAccent, type AccentShades } from "@web/accent";

/** The Aurora theme of the web app, without its transparency. */
const light = {
  page: "#eef0f6",
  card: "#ffffff",
  text: "#0b0d17",
  muted: "#555a6e",
  line: "#e2e4ec",
  fill: "#e0e3ec",
  danger: "#b91c1c",
  warning: "#854d0e",
  warningSoft: "#fdf0d5",
};

const dark: typeof light = {
  page: "#06070c",
  card: "#14151d",
  text: "#f4f5fa",
  muted: "#a3a7b8",
  line: "#262833",
  fill: "#23252f",
  danger: "#f87171",
  warning: "#fbbf24",
  warningSoft: "#332610",
};

const accents = (shades: AccentShades) => ({
  /** Fills: buttons, switches, bars. The color as the instance set it. */
  accent: shades.base,
  onAccent: shades.foreground,
  /** The same color for text and icons, dark or light enough to read. */
  accentText: shades.text,
  soft: shades.soft,
});

export type Colors = typeof light & ReturnType<typeof accents>;
export type Palettes = { light: Colors; dark: Colors };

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
    palettes = {
      light: { ...light, ...accents(accent.light) },
      dark: { ...dark, ...accents(accent.dark) },
    };
    known.set(color, palettes);
  }
  return palettes;
}
