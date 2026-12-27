import { getLocales, type Locale } from "expo-localization";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import de from "./de.json";
import en from "./en.json";
import es from "./es.json";
import fi from "./fi.json";
import fr from "./fr.json";
import it from "./it.json";
import ja from "./ja.json";
import nb from "./nb.json";
import nl from "./nl.json";
import pl from "./pl.json";
import { PluralRules } from "./plurals";
import ptBR from "./pt-BR.json";
import ru from "./ru.json";
import sv from "./sv.json";
import uk from "./uk.json";
import zhTW from "./zh-TW.json";
import zh from "./zh.json";

/** The languages of the web app. A new one also belongs into LANGUAGES of app.config.ts. */
export const translations = {
  en,
  de,
  es,
  fi,
  fr,
  it,
  ja,
  nb,
  nl,
  pl,
  "pt-BR": ptBR,
  ru,
  sv,
  uk,
  zh,
  "zh-TW": zhTW,
};

export type Language = keyof typeof translations;

type SystemLocale = Pick<Locale, "languageCode" | "languageScriptCode" | "regionCode">;

function languageFor(locale: SystemLocale): Language | null {
  const { languageCode: code, languageScriptCode: script, regionCode: region } = locale;
  switch (code) {
    case "pt":
      return "pt-BR";
    case "no":
    case "nn":
      return "nb";
    case "zh": {
      const traditional = script ? script === "Hant" : ["TW", "HK", "MO"].includes(region ?? "");
      return traditional ? "zh-TW" : "zh";
    }
    default:
      return code && Object.hasOwn(translations, code) ? (code as Language) : null;
  }
}

/** The first language of the system settings that the app speaks. iOS puts the one set for the app first. */
export function pickLanguage(locales: readonly SystemLocale[]): Language {
  for (const locale of locales) {
    const language = languageFor(locale);
    if (language) return language;
  }
  return "en";
}

// Hermes comes without it. i18next then counts every language like English.
if (!("PluralRules" in Intl)) Object.assign(Intl, { PluralRules });

void i18n.use(initReactI18next).init({
  resources: Object.fromEntries(
    Object.entries(translations).map(([language, translation]) => [language, { translation }]),
  ),
  lng: pickLanguage(getLocales()),
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  initAsync: false,
});

export default i18n;
