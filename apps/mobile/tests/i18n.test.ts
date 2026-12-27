import { describe, expect, it, vi } from "vitest";

vi.mock("expo-localization", () => ({ getLocales: () => [{ languageCode: "de" }] }));

import { pickLanguage, translations } from "@/i18n";
import { pluralCategory, PluralRules } from "@/i18n/plurals";

const PLURAL = /_(one|few|many|other)$/;
const languages = Object.keys(translations);

function flat(value: object, path = ""): Array<[string, string]> {
  return Object.entries(value).flatMap(([key, entry]) =>
    typeof entry === "string"
      ? [[`${path}${key}`, entry] as [string, string]]
      : flat(entry, `${path}${key}.`),
  );
}

/** Every key once, a counted one without the form it has. */
const names = (texts: object) => [
  ...new Set(flat(texts).map(([key]) => key.replace(PLURAL, "_count"))),
];

const placeholders = (text: string) => [...text.matchAll(/{{\w+}}/g)].map(([name]) => name).sort();

const locale = (languageCode: string, regionCode?: string, languageScriptCode?: string) => ({
  languageCode,
  regionCode: regionCode ?? null,
  languageScriptCode: languageScriptCode ?? null,
});

describe.each(Object.entries(translations))("translation %s", (language, texts) => {
  it("has every text", () => {
    expect(names(texts).sort()).toEqual(names(translations.en).sort());
  });

  it("has every form its numbers need", () => {
    const forms = new PluralRules(language).resolvedOptions().pluralCategories;
    const keys = new Set(flat(texts).map(([key]) => key));
    for (const key of keys) {
      if (!PLURAL.test(key)) continue;
      const base = key.replace(PLURAL, "");
      expect([...forms].filter((form) => !keys.has(`${base}_${form}`))).toEqual([]);
    }
  });

  it("fills in the same values", () => {
    const english = new Map(flat(translations.en));
    for (const [key, text] of flat(texts)) {
      if (!PLURAL.test(key)) expect(placeholders(text)).toEqual(placeholders(english.get(key)!));
    }
  });

  it("has no semicolon and no dash in place of a comma", () => {
    expect(JSON.stringify(texts)).not.toMatch(/[;–—；]/);
  });
});

describe("pluralCategory", () => {
  it.each(languages)("counts %s like the Intl of other platforms", (language) => {
    const intl = new Intl.PluralRules(language);
    const numbers = [...Array(130).keys(), 1000, 1001, 1002, 1011, 1021];
    for (const n of numbers) expect([n, pluralCategory(language, n)]).toEqual([n, intl.select(n)]);
  });
});

describe("pickLanguage", () => {
  it("takes the first language of the system that the app speaks", () => {
    expect(pickLanguage([locale("fr", "CH")])).toBe("fr");
    expect(pickLanguage([locale("tr", "TR"), locale("pl", "PL")])).toBe("pl");
    expect(pickLanguage([locale("tr", "TR")])).toBe("en");
    expect(pickLanguage([])).toBe("en");
  });

  it("knows the languages that go by several names", () => {
    expect(pickLanguage([locale("pt", "PT")])).toBe("pt-BR");
    expect(pickLanguage([locale("no", "NO")])).toBe("nb");
    expect(pickLanguage([locale("nn", "NO")])).toBe("nb");
    expect(pickLanguage([locale("zh", "CN", "Hans")])).toBe("zh");
    expect(pickLanguage([locale("zh", "HK", "Hant")])).toBe("zh-TW");
    expect(pickLanguage([locale("zh", "TW")])).toBe("zh-TW");
    expect(pickLanguage([locale("zh", "SG")])).toBe("zh");
  });
});
