/**
 * Hermes has no Intl.PluralRules, and without it i18next would count every language like English.
 * These are the rules of CLDR for whole numbers, for the languages of the app only.
 */
type Category = "one" | "few" | "many" | "other";

function russian(n: number): Category {
  const [ones, tens] = [n % 10, n % 100];
  if (ones === 1 && tens !== 11) return "one";
  return ones >= 2 && ones <= 4 && (tens < 12 || tens > 14) ? "few" : "many";
}

function polish(n: number): Category {
  if (n === 1) return "one";
  const [ones, tens] = [n % 10, n % 100];
  return ones >= 2 && ones <= 4 && (tens < 12 || tens > 14) ? "few" : "many";
}

/** The form of a word behind a whole number. */
export function pluralCategory(language: string, n: number): Category {
  switch (language.split("-")[0]) {
    case "ja":
    case "zh":
      return "other";
    case "ru":
    case "uk":
      return russian(n);
    case "pl":
      return polish(n);
    case "fr":
    case "pt":
      return n === 0 || n === 1 ? "one" : "other";
    default:
      return n === 1 ? "one" : "other";
  }
}

const CATEGORIES: Record<string, Category[]> = {
  ja: ["other"],
  zh: ["other"],
  ru: ["one", "few", "many", "other"],
  uk: ["one", "few", "many", "other"],
  pl: ["one", "few", "many", "other"],
};

/** The part of Intl.PluralRules that i18next uses. */
export class PluralRules {
  constructor(private readonly language: string) {}
  select(n: number): Category {
    return pluralCategory(this.language, n);
  }
  resolvedOptions() {
    return {
      locale: this.language,
      pluralCategories: CATEGORIES[this.language.split("-")[0]!] ?? ["one", "other"],
    };
  }
}
