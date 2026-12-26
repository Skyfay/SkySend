import { getLocales } from "expo-localization";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import de from "./de.json";
import en from "./en.json";

/** The prototype speaks two languages, the other ones of the web app come with a real release. */
const resources = { en: { translation: en }, de: { translation: de } };

const known = getLocales().find(
  (locale) => locale.languageCode && locale.languageCode in resources,
);

void i18n.use(initReactI18next).init({
  resources,
  lng: known?.languageCode ?? "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  initAsync: false,
});

export default i18n;
