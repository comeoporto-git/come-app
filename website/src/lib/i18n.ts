export const locales = ["en", "pt"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";

export const localeNames: Record<Locale, string> = { en: "English", pt: "Português" };
export const htmlLang: Record<Locale, string> = { en: "en", pt: "pt-PT" };
export const ogLocale: Record<Locale, string> = { en: "en_GB", pt: "pt_PT" };

export function isLocale(value: string): value is Locale {
  return (locales as readonly string[]).includes(value);
}

/** A string in every supported language. */
export type T = Record<Locale, string>;
