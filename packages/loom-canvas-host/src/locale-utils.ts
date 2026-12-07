/**
 * Resolve whether a Loom canvas-host locale string represents Simplified Chinese.
 * Defaults to Simplified Chinese when omitted so existing unit tests keep their historical default.
 */
export function isZhLocale(locale?: string | null): boolean {
  if (locale == null || locale === "") return true;
  return locale === "zh-CN" || locale === "zh-TW" || locale.startsWith("zh");
}

/** Normalize an optional host locale into `"zh-CN"` or `"en"`. */
export function resolveHostLocale(locale?: string | null): "zh-CN" | "en" {
  return isZhLocale(locale) ? "zh-CN" : "en";
}

/** Pick localized text between Simplified Chinese and English. */
export function pickLocaleText<T>(locale: string | null | undefined, zh: T, en: T): T {
  return isZhLocale(locale) ? zh : en;
}
