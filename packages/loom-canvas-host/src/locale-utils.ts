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

/**
 * Resolve the active UI locale when a nested canvas-host component does not
 * receive an explicit `locale` prop: reads `<html lang="...">` in browser
 * runtimes and falls back to `"zh-CN"` in headless tests.
 */
export function getRuntimeHostLocale(locale?: string | null): "zh-CN" | "en" {
  if (locale != null && locale !== "") return resolveHostLocale(locale);
  if (typeof document !== "undefined") {
    const htmlLang = document.documentElement?.getAttribute("lang")?.trim();
    if (htmlLang) return resolveHostLocale(htmlLang);
  }
  return "zh-CN";
}

/** Pick localized text using an explicit locale or the active `<html lang>`. */
export function tHost<T>(zh: T, en: T, locale?: string | null): T {
  return isZhLocale(getRuntimeHostLocale(locale)) ? zh : en;
}
