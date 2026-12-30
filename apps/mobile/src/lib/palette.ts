/** The colors of the app, derived from the one color an instance sets. */
import { contrast, deriveAccent, parseHex, type AccentShades } from "@skysend/transfer";

/**
 * One set for everything, page or sheet: the ground, a card on it, and a control on either of them.
 * Nothing is the other way round anywhere, so the same thing always looks the same. In the dark
 * cards and controls are see-through, so the color of the ground shows in them. Whatever covers
 * something else needs `solid` or `float`.
 */
const light = {
  page: "#eeeef1",
  card: "#ffffff",
  /** A control on a page or a card. */
  control: "#e2e2e7",
  /** What floats above the rest, so nothing shows through. */
  float: "#e2e2e7",
  /** A button on a picture. */
  onPicture: "#e2e2e7",
  text: "#111113",
  muted: "#55555d",
  line: "#e2e2e7",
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
  card: "rgba(0,0,0,0.42)",
  control: "rgba(255,255,255,0.1)",
  float: "#2c2c30",
  onPicture: "rgba(0,0,0,0.45)",
  text: "#f5f5f7",
  muted: "#a0a0a8",
  line: "rgba(255,255,255,0.09)",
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

/** `part` of `to` over `from`, both without transparency. */
function mix(from: string, to: string, part: number): string {
  const end = parseHex(to);
  const mixed = parseHex(from).map((c, i) => Math.round(c + (end[i]! - c) * part));
  return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/** How much of the color of the instance lies over the page, at its top and at its bottom. */
const TINT = { light: [0.2, 0.06], dark: [0.17, 0.05] } as const;

/** WCAG AA for normal text. */
const READABLE = 4.5;

/** Moves a color toward `end` until it reads on the ground, whatever color the instance has. */
function readable(color: string, ground: string, end: string): string {
  let result = color;
  for (let i = 1; i <= 20 && contrast(parseHex(result), parseHex(ground)) < READABLE; i += 1) {
    result = mix(color, end, i / 20);
  }
  return result;
}

function build(shades: AccentShades, mode: "light" | "dark") {
  const base = { ...(mode === "light" ? light : dark), ...accents(shades, mode) };
  const [top, bottom] = TINT[mode];
  const groundTop = mix(base.page, base.accent, top);
  const groundBottom = mix(base.page, base.accent, bottom);
  // At its top the ground is the hardest to read on.
  const read = (color: string) =>
    readable(color, groundTop, mode === "light" ? "#000000" : "#ffffff");
  return {
    ...base,
    muted: read(base.muted),
    danger: read(base.danger),
    accentText: read(base.accentText),
    /** The ground runs from one to the other over the whole height. */
    groundTop,
    groundBottom,
    /** A card as it looks on the middle of the ground, for where nothing may show through. */
    solid: mode === "light" ? base.card : mix(mix(groundTop, groundBottom, 0.5), "#000000", 0.42),
  };
}

export type Colors = ReturnType<typeof build>;
export type Palettes = Record<"light" | "dark", Colors>;

/** The color of the ground at a part of its height, from 0 at the top to 1 at the bottom. */
export function groundAt({ groundTop, groundBottom }: Colors, part: number): string {
  return mix(groundTop, groundBottom, Math.min(1, Math.max(0, part)));
}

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
      light: build(accent.light, "light"),
      dark: build(accent.dark, "dark"),
    };
    known.set(color, palettes);
  }
  return palettes;
}
