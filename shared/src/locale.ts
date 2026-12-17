/** Supported UI languages. Adding one = a translation file plus an entry here. */
export const SUPPORTED_LOCALES = ["he", "en"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

/** Text direction and native display name per language. */
export const LOCALE_META: Record<Locale, { dir: "rtl" | "ltr"; nativeName: string }> = {
  he: { dir: "rtl", nativeName: "עברית" },
  en: { dir: "ltr", nativeName: "English" },
};

/** Legacy language codes mapped to their current equivalents. */
const ALIASES: Record<string, string> = { iw: "he" };

/** Type guard for a supported locale code. */
export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** Returns the first supported language among BCP 47 candidates, else "en". */
export function resolveLocale(candidates: readonly string[]): Locale {
  for (const tag of candidates) {
    const base = tag.toLowerCase().split("-")[0] ?? "";
    const code = ALIASES[base] ?? base;
    if (isLocale(code)) return code;
  }
  return "en";
}
