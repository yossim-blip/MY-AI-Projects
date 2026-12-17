import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import { LOCALE_META, isLocale, resolveLocale, type Locale } from "@shelvx/shared";
import he from "./he.json";
import en from "./en.json";

const STORAGE_KEY = "shelvx.locale";

/** Reads the remembered language, ignoring unsupported values. */
function storedLocale(): Locale | null {
  const v = localStorage.getItem(STORAGE_KEY);
  return isLocale(v) ? v : null;
}

/** Applies language and direction to the document. */
function applyToDocument(locale: Locale): void {
  document.documentElement.lang = locale;
  document.documentElement.dir = LOCALE_META[locale].dir;
}

/** Initializes i18next. Order: stored value, then navigator.languages, else English. */
export async function initI18n(): Promise<void> {
  const locale = storedLocale() ?? resolveLocale(navigator.languages ?? [navigator.language]);
  if (i18next.isInitialized) {
    await i18next.changeLanguage(locale);
  } else {
    await i18next.use(initReactI18next).init({
      lng: locale,
      fallbackLng: "en",
      resources: { he: { translation: he }, en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  }
  applyToDocument(locale);
}

/** Switches language, updates `<html lang dir>` and remembers the choice. */
export async function setLocale(locale: Locale): Promise<void> {
  await i18next.changeLanguage(locale);
  localStorage.setItem(STORAGE_KEY, locale);
  applyToDocument(locale);
}

/** Current language (always a supported one). */
export function getLocale(): Locale {
  return isLocale(i18next.language) ? i18next.language : "en";
}
