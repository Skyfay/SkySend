/** The colors of the app, derived from the one color an instance sets. */
import { deriveAccent, type AccentShades } from "@skysend/transfer";

/**
 * One set for everything, page or sheet: the ground, a card on it, and a control on either of them.
 * Nothing is the other way round anywhere, so the same thing always has the same gray.
 */
const light = {
  page: "#f3f3f5",
  card: "#ffffff",
  /** A control on a page or a card, and what floats above them. */
  control: "#e6e6ea",
  text: "#111113",
  muted: "#62626b",
  line: "#e6e6ea",
  danger: "#b91c1c",
  warning: "#854d0e",
  warningSoft: "#fdf0d5",
  /** Digits and symbols of a password, so nobody reads a zero as an O. */
  digit: "#1d5fae",
  symbol: "#b4400f",
  /** What tells the kinds of blocks in a note apart, each with the ground its sign lies on. */
  green: "#1b7055",
  greenSoft: "#1b70551f",
  amber: "#8a5a00",
  amberSoft: "#8a5a001f",
  blue: "#17609f",
  blueSoft: "#17609f1f",
  violet: "#6a45bd",
  violetSoft: "#6a45bd1f",
  coral: "#ab3f28",
  coralSoft: "#ab3f281f",
};

const dark: typeof light = {
  page: "#111113",
  card: "#1c1c1f",
  control: "#2c2c30",
  text: "#f5f5f7",
  muted: "#a0a0a8",
  line: "#2f2f34",
  danger: "#ff7b7b",
  warning: "#fbbf24",
  warningSoft: "#332610",
  digit: "#8ab8f5",
  symbol: "#f2a07b",
  green: "#5cc9a3",
  greenSoft: "#5cc9a32b",
  amber: "#f0b95e",
  amberSoft: "#f0b95e2b",
  blue: "#74b6f5",
  blueSoft: "#74b6f52b",
  violet: "#bda2f7",
  violetSoft: "#bda2f72b",
  coral: "#f59a86",
  coralSoft: "#f59a862b",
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
});

export type Colors = typeof light & ReturnType<typeof accents>;
export type Palettes = Record<"light" | "dark", Colors>;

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
      light: { ...light, ...accents(accent.light, "light") },
      dark: { ...dark, ...accents(accent.dark, "dark") },
    };
    known.set(color, palettes);
  }
  return palettes;
}
