export type LoomLocale = "zh-CN" | "en";

/**
 * Resolve a raw locale string (`"en"`, `"en-US"`, `"zh-CN"`, etc.) to `"zh-CN"` or `"en"`.
 * Defaults to `"zh-CN"` when omitted so existing backend/engine callers and tests remain compatible.
 */
export function resolveLoomLocale(raw?: string | null): LoomLocale {
  if (typeof raw !== "string") return "zh-CN";
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "zh-CN";
  if (trimmed.startsWith("zh")) return "zh-CN";
  return "en";
}

/** True when `raw` resolves to Simplified Chinese (`"zh-CN"`). */
export function isLoomZhLocale(raw?: string | null): boolean {
  return resolveLoomLocale(raw) === "zh-CN";
}

/** Pick localized value between Simplified Chinese and English. */
export function pickLoomText<T>(raw: string | null | undefined, zh: T, en: T): T {
  return isLoomZhLocale(raw) ? zh : en;
}

type HeaderLike =
  | { get(name: string): string | null }
  | Record<string, string | string[] | undefined>;

function readHeaderValue(headers: HeaderLike | null | undefined, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as { get?: unknown }).get === "function") {
    return (headers as { get(name: string): string | null }).get(name);
  }
  const record = headers as Record<string, string | string[] | undefined>;
  const direct = record[name] ?? record[name.toLowerCase()];
  if (Array.isArray(direct)) return direct[0] ?? null;
  return typeof direct === "string" ? direct : null;
}

/**
 * Resolve request UI locale from HTTP headers (`x-odb-locale` first, then `accept-language`),
 * defaulting to `"zh-CN"` when neither header specifies a locale.
 */
export function resolveRequestLocale(headers?: HeaderLike | null): LoomLocale {
  const explicit = readHeaderValue(headers, "x-odb-locale");
  if (explicit && explicit.trim()) {
    return resolveLoomLocale(explicit);
  }
  const acceptLang = readHeaderValue(headers, "accept-language");
  if (acceptLang && acceptLang.trim()) {
    const firstTag = acceptLang.split(",")[0]?.split(";")[0]?.trim();
    if (firstTag) {
      return resolveLoomLocale(firstTag);
    }
  }
  return "zh-CN";
}
